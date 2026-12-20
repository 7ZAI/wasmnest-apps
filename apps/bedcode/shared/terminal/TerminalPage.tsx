/**
 * 终端面板：PTY 输出轮询（正确性真源）+ `session:output-available` 事件加速、
 * 键盘输入、resize 同步与 UTF-8 边界解码。
 *
 * 独立窗口受平台多窗口缺口约束（A2）：当前作为主面内页面提供，入口从项目
 * 工作台的运行卡片进入；窗口能力就绪后再接 `nsh/desktop`。
 */
import { cleanup, signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import { Terminal, type TerminalRef } from "nsh/base";
import type { BedcodeStore } from "../store";
import { Button, Card, Hint, Notice, SectionHeader, Tag, TextField } from "../ui";
import {
  ACK_BYTES_THRESHOLD,
  ACK_MAX_IDLE_MS,
  OUTPUT_FETCH_BATCH_BYTES,
  OUTPUT_PULL_MAX_BATCHES,
  OUTPUT_PULL_MAX_FAILURES,
  OUTPUT_PULL_INTERVAL_MS,
  OUTPUT_THROTTLE_BACKOFF_MS,
  TERMINAL_SCROLLBACK,
  createUtf8StreamDecoder,
  decidePollIntervalMs,
  isLiveSessionStatus,
  nextIdleStreak,
} from "./pull";

interface SessionView {
  id: string;
  name: string;
  status: string;
  configId?: string;
  createdAt?: string;
}

interface PullReply {
  data?: number[];
  nextOffset?: number;
  truncated?: boolean;
  throttled?: boolean;
  unacked?: number;
}

export function TerminalPage(props: { store: BedcodeStore; sessionId: string }) {
  const store = props.store;
  const bridge = store.bridge;
  const commands = store.commands;
  const isMobile = store.isMobile;
  const session = signal<SessionView | null>(null);
  const loadError = signal<string | null>(null);
  const terminalRef = signal<TerminalRef | null>(null);
  const outputError = signal<string | null>(null);
  const resizeConfirm = signal<{ cols: number; rows: number } | null>(null);
  const title = signal("");
  const bell = signal(0);
  const fontSize = signal(13);
  const pullWarning = signal(false);
  const mobilePhase = signal<string>("idle");
  const mobileDetail = signal<string>("");
  const mobileInput = signal("");

  const FONT_SIZE_KEY = "terminal.fontSize";
  const decoder = createUtf8StreamDecoder();
  let cursor = 0;
  let delivered = 0;
  let acked = 0;
  let pendingAckBytes = 0;
  let lastAckAt = 0;
  let idleStreak = 0;
  let parked = false;
  let throttleUntil = 0;
  let failures = 0;
  let disposed = false;
  let active = true;
  let pullTimer: number | null = null;
  let ackTimer: number | null = null;
  let resizeTimer: number | null = null;
  let inFlight = false;

  function schedule(ms: number): void {
    if (pullTimer !== null) clearTimeout(pullTimer);
    pullTimer = setTimeout(() => void tick(), ms) as unknown as number;
  }

  function stopPull(): void {
    if (pullTimer !== null) clearTimeout(pullTimer);
    if (ackTimer !== null) clearTimeout(ackTimer);
    pullTimer = null;
    ackTimer = null;
  }

  function sendAck(): void {
    const offset = delivered;
    acked = offset;
    pendingAckBytes = 0;
    lastAckAt = Date.now();
    void commands.invoke("session.output.ack", { sessionId: props.sessionId, offset }).catch((e) => {
      console.warn("[BedCode] output ack failed", e);
    });
  }

  function maybeSendAck(): void {
    if (delivered === acked) return;
    const now = Date.now();
    const belowThreshold = pendingAckBytes < ACK_BYTES_THRESHOLD;
    const withinIdle = lastAckAt !== 0 && now - lastAckAt < ACK_MAX_IDLE_MS;
    if (belowThreshold && withinIdle) {
      if (ackTimer === null) {
        ackTimer = setTimeout(() => {
          ackTimer = null;
          maybeSendAck();
        }, ACK_MAX_IDLE_MS) as unknown as number;
      }
      return;
    }
    if (ackTimer !== null) clearTimeout(ackTimer);
    ackTimer = null;
    sendAck();
  }

  async function pullOnce(): Promise<boolean> {
    if (inFlight || !terminalRef()) return false;
    inFlight = true;
    try {
      for (let batch = 0; batch < OUTPUT_PULL_MAX_BATCHES; batch += 1) {
        const reply = await commands.invoke<PullReply | null>("session.output.pull", {
          sessionId: props.sessionId,
          fromOffset: cursor,
          maxBytes: OUTPUT_FETCH_BATCH_BYTES,
        });
        if (disposed) return false;
        if (reply === null || reply === undefined) return false;
        if (reply.throttled === true) {
          parked = true;
          throttleUntil = Date.now() + OUTPUT_THROTTLE_BACKOFF_MS;
          return false;
        }
        parked = false;
        const next = typeof reply.nextOffset === "number" ? reply.nextOffset : cursor;
        const bytes = Array.isArray(reply.data) ? reply.data.length : 0;
        if (reply.truncated === true) {
          decoder.flush();
          terminalRef()?.reset();
          const minOffset = next - bytes;
          delivered = minOffset;
          acked = minOffset;
          pendingAckBytes = 0;
        }
        cursor = next;
        if (bytes > 0) {
          const text = decoder.push(reply.data as number[]);
          if (text) terminalRef()?.write(text);
          delivered = next;
          pendingAckBytes += bytes;
          maybeSendAck();
        }
        if (bytes === 0) return false;
      }
      return true;
    } catch (e) {
      failures += 1;
      pullWarning.set(true);
      console.warn("[BedCode] terminal output pull failed", e);
      if (failures >= OUTPUT_PULL_MAX_FAILURES) {
        stopPull();
        outputError.set(store.t("terminal.outputFailed"));
      }
      return false;
    } finally {
      inFlight = false;
    }
  }

  async function tick(): Promise<void> {
    if (disposed || !active) return;
    if (Date.now() < throttleUntil) {
      schedule(OUTPUT_PULL_INTERVAL_MS);
      return;
    }
    const hasMore = await pullOnce();
    if (disposed) return;
    idleStreak = nextIdleStreak(idleStreak, hasMore);
    schedule(decidePollIntervalMs({ idleStreak, hasMore, parked }));
  }

  function kick(): void {
    throttleUntil = 0;
    if (!disposed && active) schedule(0);
  }

  async function loadSession(): Promise<void> {
    try {
      const raw = await commands.invoke<SessionView | null>("session.get", {
        sessionId: props.sessionId,
      });
      session.set(raw ?? null);
      if (!raw) {
        loadError.set(store.t("terminal.sessionMissing"));
        return;
      }
      if (isLiveSessionStatus(raw.status)) {
        if (isMobile) void startMobileSubscription();
        else startPull();
      }
    } catch (e) {
      console.error("[BedCode] session.get failed", e);
      loadError.set(store.t("terminal.sessionMissing"));
    }
  }

  function startPull(): void {
    stopPull();
    cursor = 0;
    delivered = 0;
    acked = 0;
    pendingAckBytes = 0;
    lastAckAt = 0;
    idleStreak = 0;
    parked = false;
    throttleUntil = 0;
    failures = 0;
    outputError.set(null);
    schedule(0);
  }

  async function startMobileSubscription(): Promise<void> {
    try {
      await commands.invoke("session.subscribe", { sessionId: props.sessionId });
      mobilePhase.set("connecting");
    } catch (e) {
      console.error("[BedCode] terminal subscribe failed", e);
      outputError.set(store.t("terminal.outputFailed"));
    }
  }

  function sendSpecial(specialKey: string): void {
    void commands
      .invoke("session.input", { sessionId: props.sessionId, data: "", specialKey })
      .catch((e: unknown) => console.warn("[BedCode] special key failed", e));
  }

  function sendText(): void {
    const text = mobileInput();
    if (!text) return;
    mobileInput.set("");
    void commands
      .invoke("session.input", { sessionId: props.sessionId, data: text })
      .catch((e: unknown) => console.warn("[BedCode] terminal input failed", e));
  }

  function onInput(data: string): void {
    void commands
      .invoke("session.input", { sessionId: props.sessionId, data })
      .catch((e: unknown) => console.warn("[BedCode] session.input failed", e));
    kick();
  }

  async function sendResize(cols: number, rows: number, force = false): Promise<void> {
    if (!commands.supports("session.action.resize")) return;
    try {
      const result = await commands.invoke<{ status?: string }>("session.action.resize", {
        sessionId: props.sessionId,
        cols,
        rows,
        force,
        requester: { kind: "desktop" },
      });
      if (result?.status === "needsConfirmation") {
        resizeConfirm.set({ cols, rows });
      } else {
        resizeConfirm.set(null);
      }
    } catch (e) {
      console.warn("[BedCode] session.action.resize failed", e);
    }
  }

  function onResize(size: { cols: number; rows: number }): void {
    if (resizeTimer !== null) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      void sendResize(size.cols, size.rows);
    }, 120) as unknown as number;
  }

  async function stopSession(): Promise<void> {
    try {
      await commands.invoke("session.close", { sessionId: props.sessionId });
      stopPull();
      if (isMobile) {
        await commands
          .invoke("session.unsubscribe", { sessionId: props.sessionId })
          .catch(() => undefined);
        mobilePhase.set("idle");
      }
      session.set(session() ? { ...session()!, status: "stopped" } : null);
    } catch (e) {
      console.error("[BedCode] session.close failed", e);
      outputError.set(store.t("terminal.stopFailed"));
    }
  }

  const offOutput = commands.on("session:output-available", (payload) => {
    const sessionId = (payload as { sessionId?: string } | null)?.sessionId;
    if (sessionId === props.sessionId) kick();
  });
  const offActive = bridge.onActiveChange((next) => {
    active = next;
    if (next) {
      if (isMobile) void startMobileSubscription();
      else kick();
    } else if (isMobile) {
      void commands
        .invoke("session.unsubscribe", { sessionId: props.sessionId })
        .catch(() => undefined);
    } else {
      stopPull();
    }
  });
  const offMobileState = isMobile
    ? commands.on("plugin:bedcode:terminal-state", (payload) => {
        const data = payload as {
          session_id?: string;
          sessionId?: string;
          phase?: string;
          detail?: string;
        } | null;
        if ((data?.session_id ?? data?.sessionId) !== props.sessionId) return;
        mobilePhase.set(data?.phase ?? "idle");
        mobileDetail.set(data?.detail ?? "");
      })
    : () => undefined;
  const offMobileResync = isMobile
    ? commands.on("plugin:bedcode:terminal-resync", (payload) => {
        const data = payload as { session_id?: string; sessionId?: string } | null;
        if ((data?.session_id ?? data?.sessionId) !== props.sessionId) return;
        terminalRef()?.reset();
      })
    : () => undefined;

  cleanup(() => {
    disposed = true;
    stopPull();
    if (resizeTimer !== null) clearTimeout(resizeTimer);
    offOutput();
    offActive();
    offMobileState();
    offMobileResync();
    if (isMobile) {
      void commands
        .invoke("session.unsubscribe", { sessionId: props.sessionId })
        .catch(() => undefined);
    }
  });

  queueMicrotask(async () => {
    try {
      const saved = await bridge.storageGet<number>(FONT_SIZE_KEY);
      if (typeof saved === "number" && saved >= 10 && saved <= 24) fontSize.set(saved);
    } catch (e) {
      console.warn("[BedCode] terminal font size load failed", e);
    }
    void loadSession();
  });

  async function changeFontSize(delta: number): Promise<void> {
    const next = Math.min(24, Math.max(10, fontSize() + delta));
    fontSize.set(next);
    try {
      await bridge.storageSet(FONT_SIZE_KEY, next);
    } catch (e) {
      console.warn("[BedCode] terminal font size save failed", e);
    }
  }

  async function copyOutput(): Promise<void> {
    try {
      const text = (await terminalRef()?.text()) ?? "";
      await bridge.clipboardWrite(text);
      store.showToast(store.t("terminal.copied"), "success");
    } catch (e) {
      console.error("[BedCode] terminal copy failed", e);
      store.showToast(store.t("terminal.copyFailed"), "error");
    }
  }

  return (
    <View testID="bedcode-terminal" class="gap-3">
      <Card>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="min-w-0 flex-1 gap-0.5">
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="text-base font-semibold text-foreground">
                {session()?.name ?? store.t("terminal.title")}
              </Text>
              <Tag tone={session()?.status === "running" ? "ok" : "muted"}>
                {session()?.status ?? "—"}
              </Tag>
              <If when={!!title()}>
                <Text class="text-xs text-muted-foreground">{title()}</Text>
              </If>
              <If when={bell() > 0}>
                <Tag tone="warn">{store.t("terminal.bell")}</Tag>
              </If>
            </View>
            <Text class="text-xs text-muted-foreground">{store.t("terminal.scope")}</Text>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onPress={() => store.navigate("/projects")}>
              {store.t("project.workbench.back")}
            </Button>
            <Button size="sm" variant="ghost" testID="terminal-font-dec" onPress={() => void changeFontSize(-1)}>
              A-
            </Button>
            <Button size="sm" variant="ghost" testID="terminal-font-inc" onPress={() => void changeFontSize(1)}>
              A+
            </Button>
            <Button size="sm" variant="ghost" testID="terminal-copy" onPress={() => void copyOutput()}>
              {store.t("terminal.copy")}
            </Button>
            <Button size="sm" variant="ghost" testID="terminal-open-tasks" onPress={() => store.navigate("/tasks")}>
              {store.t("terminal.tasks")}
            </Button>
            <Button
              size="sm"
              variant="danger"
              testID="terminal-stop"
              disabled={!session() || !isLiveSessionStatus(session()?.status ?? "")}
              onPress={() => void stopSession()}
            >
              {store.t("project.run.stop")}
            </Button>
          </View>
        </View>
        <Hint>{store.t("terminal.capabilityHint")}</Hint>
        <Hint>{store.t("terminal.voiceUnavailable")}</Hint>
        <Hint>{store.t("terminal.pasteUnavailable")}</Hint>
        <If when={pullWarning()}>
          <Notice tone="warning" testID="terminal-pull-warning">
            {store.t("terminal.pullWarning")}
          </Notice>
        </If>
      </Card>

      <If when={!!loadError()}>
        <Notice tone="danger" testID="terminal-error">{loadError() ?? ""}</Notice>
      </If>
      <If when={!!outputError()}>
        <Notice tone="danger" testID="terminal-output-error">{outputError() ?? ""}</Notice>
      </If>
      <If when={!!resizeConfirm()}>
        <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-warning/40 bg-warning-light px-3 py-2">
          <Text class="text-xs text-warning-ink">{store.t("terminal.resizeConfirm")}</Text>
          <Button
            size="sm"
            variant="danger"
            testID="terminal-resize-force"
            onPress={() => {
              const pending = resizeConfirm();
              resizeConfirm.set(null);
              if (pending) void sendResize(pending.cols, pending.rows, true);
            }}
          >
            {store.t("terminal.resizeForce")}
          </Button>
        </View>
      </If>

      <If when={isMobile}>
        <Card testID="mobile-terminal-status">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-sm text-foreground">
              {store.t("terminal.mobilePhase", { phase: mobilePhase() })}
            </Text>
            <If when={mobileDetail() !== ""}>
              <Text class="text-xs text-muted-foreground">{mobileDetail()}</Text>
            </If>
          </View>
          <Hint>{store.t("terminal.mobileStreamHint")}</Hint>
          <View class="flex-row flex-wrap items-end gap-2">
            <TextField
              label={store.t("terminal.inputLabel")}
              value={mobileInput()}
              onChange={mobileInput.set}
              onSubmit={sendText}
              testID="mobile-terminal-input"
              class="min-w-48 flex-1"
            />
            <Button size="sm" variant="primary" testID="mobile-terminal-send" onPress={sendText}>
              {store.t("terminal.send")}
            </Button>
          </View>
          <View class="flex-row flex-wrap gap-1.5">
            <Button size="sm" variant="secondary" testID="mobile-terminal-ctrl-c" onPress={() => sendSpecial("ctrl_c")}>
              Ctrl+C
            </Button>
            <Button size="sm" variant="secondary" testID="mobile-terminal-tab" onPress={() => sendSpecial("tab")}>
              Tab
            </Button>
            <Button size="sm" variant="secondary" testID="mobile-terminal-esc" onPress={() => sendSpecial("escape")}>
              Esc
            </Button>
            <Button size="sm" variant="secondary" testID="mobile-terminal-up" onPress={() => sendSpecial("up")}>
              ↑
            </Button>
            <Button size="sm" variant="secondary" testID="mobile-terminal-down" onPress={() => sendSpecial("down")}>
              ↓
            </Button>
            <Button size="sm" variant="secondary" testID="mobile-terminal-left" onPress={() => sendSpecial("left")}>
              ←
            </Button>
            <Button size="sm" variant="secondary" testID="mobile-terminal-right" onPress={() => sendSpecial("right")}>
              →
            </Button>
          </View>
        </Card>
      </If>

      <Card class="min-h-96 p-0">
        <View class="h-[32rem] overflow-hidden rounded-(--radius)" testID="terminal-surface">
          <Terminal
            ref={(node) => terminalRef.set(node)}
            fontSize={fontSize()}
            scrollback={TERMINAL_SCROLLBACK}
            accessibilityLabel={session()?.name ?? store.t("terminal.title")}
            onData={(event) => onInput(event.data)}
            onResize={(event) => onResize({ cols: event.cols, rows: event.rows })}
            onTitleChange={(event) => title.set(event.title)}
            onBell={() => bell.set(bell() + 1)}
            class="h-full w-full bg-background p-2"
          />
        </View>
      </Card>
    </View>
  );
}