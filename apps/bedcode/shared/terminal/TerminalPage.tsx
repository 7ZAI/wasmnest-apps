/**
 * 终端面板（主面内）：PTY 输出轮询（正确性真源）+ `session:output-available`
 * 事件加速、键盘输入、resize 同步与 UTF-8 边界解码。
 *
 * 版式对齐 Tauri `TerminalWindowView`：会话标题栏（状态圆点 / 名称 / 状态文案）、
 * 工具栏（任务队列 / 停止 / 设置 / 清屏 / 复制 / 字号）、终端输出区、状态条
 * （连接状态 / 运行时长）。独立多窗口受平台缺口 A2 约束，入口显式禁用说明，
 * 主面内终端保持可用。
 */
import { cleanup, signal } from "nsh";
import { Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { MobileTerminal } from "../mobile/terminal/MobileTerminal";
import { TaskQueueModal } from "../tasks/TaskQueueModal";
import {
  Button,
  Hint,
  IconButton,
  MinusGlyph,
  Notice,
  PlusGlyph,
  SettingsGlyph,
  StatusDot,
  TerminalView,
  TrashGlyph,
  type TerminalRef,
} from "../ui";
import { TerminalSettingsPanel } from "./TerminalSettingsPanel";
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
import {
  DEFAULT_TERMINAL_SETTINGS,
  clampFontSize,
  computeLineHeight,
  cursorClassForShape,
  normalizeCursorShape,
  normalizeFontFamily,
  normalizeLineHeightRatio,
  normalizeFontSize,
  type TerminalCursorShape,
  type TerminalSettingsValues,
} from "./settings";

interface SessionView {
  id: string;
  name: string;
  status: string;
  configId?: string;
  createdAt?: string;
  startedAt?: string;
}

interface PullReply {
  data?: number[];
  nextOffset?: number;
  truncated?: boolean;
  throttled?: boolean;
  unacked?: number;
}

function formatUptime(startedAt: string | null | undefined, nowMs: number, live: boolean): string {
  if (!startedAt || !live) return "--:--:--";
  const diff = Math.floor((nowMs - new Date(startedAt).getTime()) / 1000);
  if (!Number.isFinite(diff) || diff < 0) return "--:--:--";
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

export function TerminalPage(props: { store: BedcodeStore; sessionId: string }) {
  const store = props.store;
  const bridge = store.bridge;
  const commands = store.commands;
  const isMobile = store.isMobile;
  const toolSize = isMobile ? "md" : "sm";
  const session = signal<SessionView | null>(null);
  const loadError = signal<string | null>(null);
  const terminalRef = signal<TerminalRef | null>(null);
  const outputError = signal<string | null>(null);
  const resizeConfirm = signal<{ cols: number; rows: number } | null>(null);
  const title = signal("");
  const bell = signal(0);
  const pullWarning = signal(false);
  const mobilePhase = signal<string>("idle");
  const mobileDetail = signal<string>("");

  const settingsOpen = signal(false);
  const taskModalOpen = signal(false);
  const nowMs = signal(Date.now());
  const connectionRevision = signal(0);

  const fontFamily = signal(DEFAULT_TERMINAL_SETTINGS.fontFamily);
  const fontSize = signal(DEFAULT_TERMINAL_SETTINGS.fontSize);
  const lineHeightRatio = signal(DEFAULT_TERMINAL_SETTINGS.lineHeightRatio);
  const cursorShape = signal<TerminalCursorShape>(DEFAULT_TERMINAL_SETTINGS.cursorShape);

  const FONT_SIZE_KEY = "terminal.fontSize";
  const FONT_FAMILY_KEY = "terminal.fontFamily";
  const LINE_HEIGHT_KEY = "terminal.lineHeightRatio";
  const CURSOR_KEY = "terminal.cursorShape";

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
  let uptimeTimer: number | null = null;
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
      connectionRevision.set(connectionRevision() + 1);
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
    pullWarning.set(false);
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
    terminalRef()?.clearInput();
    kick();
  }

  /** 移动端「发送」：把文本写入终端输入行，不回车。 */
  function sendRaw(text: string): void {
    if (!text) return;
    void commands
      .invoke("session.input", { sessionId: props.sessionId, data: text })
      .catch((e: unknown) => console.warn("[BedCode] terminal input failed", e));
    terminalRef()?.clearInput();
    kick();
  }

  /** 移动端「执行」：文本 + 回车（后端 `specialKey: "enter"` 在文本后追加裸回车）。 */
  function executeRaw(text: string): void {
    if (!text) return;
    void commands
      .invoke("session.input", { sessionId: props.sessionId, data: text, specialKey: "enter" })
      .catch((e: unknown) => console.warn("[BedCode] terminal execute failed", e));
    terminalRef()?.clearInput();
    kick();
  }

  /** 刷新：重新拉取输出（移动端重新订阅、桌面端立即拉取一轮）。 */
  function refreshOutput(): void {
    if (isMobile) void startMobileSubscription();
    else kick();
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
      const current = session();
      session.set(current ? { ...current, status: "stopped" } : null);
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
    if (uptimeTimer !== null) clearInterval(uptimeTimer);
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
      const savedSize = await bridge.storageGet<number>(FONT_SIZE_KEY);
      if (savedSize !== undefined && savedSize !== null) fontSize.set(normalizeFontSize(savedSize));
      const savedFamily = await bridge.storageGet<string>(FONT_FAMILY_KEY);
      if (savedFamily !== undefined) fontFamily.set(normalizeFontFamily(savedFamily));
      const savedLine = await bridge.storageGet<number>(LINE_HEIGHT_KEY);
      if (savedLine !== undefined && savedLine !== null) {
        lineHeightRatio.set(normalizeLineHeightRatio(savedLine));
      }
      const savedCursor = await bridge.storageGet<string>(CURSOR_KEY);
      if (savedCursor !== undefined) cursorShape.set(normalizeCursorShape(savedCursor));
    } catch (e) {
      console.warn("[BedCode] terminal settings load failed", e);
    }
    void loadSession();
  });

  uptimeTimer = setInterval(() => nowMs.set(Date.now()), 1000) as unknown as number;

  async function persistSetting(key: string, value: unknown): Promise<void> {
    try {
      await bridge.storageSet(key, value);
    } catch (e) {
      console.warn("[BedCode] terminal setting save failed", e);
    }
  }

  function applySettings(patch: Partial<TerminalSettingsValues>): void {
    if (patch.fontFamily !== undefined) {
      const value = normalizeFontFamily(patch.fontFamily);
      fontFamily.set(value);
      void persistSetting(FONT_FAMILY_KEY, value);
    }
    if (patch.fontSize !== undefined) {
      const value = clampFontSize(patch.fontSize);
      fontSize.set(value);
      void persistSetting(FONT_SIZE_KEY, value);
    }
    if (patch.lineHeightRatio !== undefined) {
      const value = normalizeLineHeightRatio(patch.lineHeightRatio);
      lineHeightRatio.set(value);
      void persistSetting(LINE_HEIGHT_KEY, value);
    }
    if (patch.cursorShape !== undefined) {
      const value = normalizeCursorShape(patch.cursorShape);
      cursorShape.set(value);
      void persistSetting(CURSOR_KEY, value);
    }
  }

  function changeFontSize(delta: number): void {
    applySettings({ fontSize: clampFontSize(fontSize() + delta) });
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

  function clearScreen(): void {
    terminalRef()?.reset();
  }

  const live = () => isLiveSessionStatus(session()?.status ?? "");

  function statusTone(): "ok" | "warn" | "bad" | "idle" {
    const status = session()?.status ?? "";
    if (status === "running") return "ok";
    if (status === "starting" || status === "waitingInput" || status === "asking") return "warn";
    if (status === "error") return "bad";
    return "idle";
  }

  function statusLabel(): string {
    const status = session()?.status ?? "";
    if (status === "running") return store.t("session.status.running");
    if (status === "starting") return store.t("session.status.starting");
    if (status === "waitingInput" || status === "asking") return store.t("session.status.asking");
    if (status === "error") return store.t("session.status.error");
    if (status === "stopped") return store.t("session.status.stopped");
    return store.t("session.status.unknown");
  }

  function connectionTone(): "ok" | "warn" | "bad" | "idle" {
    if (!live()) return "idle";
    if (outputError()) return "bad";
    if (pullWarning()) return "warn";
    return "ok";
  }

  function connectionLabel(): string {
    if (!live()) return store.t("session.status.stopped");
    if (outputError()) return store.t("session.terminal.connectionLost");
    if (pullWarning()) return store.t("session.terminal.reconnecting");
    return store.t("session.terminal.connected");
  }

  return (
    <View testID="bedcode-terminal" class={isMobile ? "min-h-0 flex-1 flex-col" : "gap-3"}>
      <If when={isMobile}>
        <MobileTerminal
          store={store}
          sessionName={session()?.name || store.t("session.terminal.defaultName")}
          statusLabel={statusLabel()}
          statusTone={statusTone()}
          live={live()}
          phase={mobilePhase()}
          phaseDetail={mobileDetail()}
          terminal={
            <TerminalView
              terminalRef={(node) => terminalRef.set(node)}
              fontSize={fontSize()}
              fontFamily={fontFamily() || null}
              lineHeight={computeLineHeight(fontSize(), lineHeightRatio())}
              cursorClass={cursorClassForShape(cursorShape())}
              scrollback={TERMINAL_SCROLLBACK}
              accessibilityLabel={session()?.name ?? store.t("terminal.title")}
              onData={(event) => onInput(event.data)}
              onResize={(event) => onResize({ cols: event.cols, rows: event.rows })}
              onTitleChange={(event) => title.set(event.title)}
              onBell={() => bell.set(bell() + 1)}
              class="h-full w-full bg-background p-2"
            />
          }
          loadError={loadError()}
          outputError={outputError()}
          pullWarning={pullWarning()}
          bell={bell()}
          title={title()}
          connectionLabel={connectionLabel()}
          connectionTone={connectionTone()}
          uptimeLabel={formatUptime(session()?.startedAt, nowMs(), live())}
          settings={{
            fontFamily: fontFamily(),
            fontSize: fontSize(),
            lineHeightRatio: lineHeightRatio(),
            cursorShape: cursorShape(),
          }}
          onBack={() => store.navigate("/projects")}
          onSend={sendRaw}
          onExecute={executeRaw}
          onSpecialKey={sendSpecial}
          onStop={() => void stopSession()}
          onCopy={() => void copyOutput()}
          onClear={clearScreen}
          onRefresh={refreshOutput}
          onOpenTaskQueue={() => taskModalOpen.set(true)}
          onSettingsChange={applySettings}
        />
      </If>

      <If when={!isMobile}>
        <View class="overflow-hidden rounded-(--radius) border border-border bg-card">
          <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
            <View class="flex-row flex-wrap items-center gap-2">
              <StatusDot tone={statusTone()} />
              <Text class="min-w-0 truncate font-mono text-sm font-semibold text-foreground">
                {session()?.name || store.t("session.terminal.defaultName")}
              </Text>
              <Text class="text-xs font-medium text-muted-foreground" testID="terminal-status-label">
                {statusLabel()}
              </Text>
              <If when={!!title()}>
                <Text class="text-xs text-muted-foreground">{title()}</Text>
              </If>
              <If when={bell() > 0}>
                <Text class="text-xs font-medium text-warning-ink" testID="terminal-bell">
                  {store.t("terminal.bell")}
                </Text>
              </If>
            </View>
            <View class="flex-row flex-wrap items-center gap-1">
              <Button
                size={toolSize}
                variant="ghost"
                testID="terminal-font-dec"
                accessibilityLabel={store.t("session.terminal.fontSize")}
                onPress={() => changeFontSize(-1)}
              >
                <MinusGlyph />
              </Button>
              <Button
                size={toolSize}
                variant="ghost"
                testID="terminal-font-inc"
                accessibilityLabel={store.t("session.terminal.fontSize")}
                onPress={() => changeFontSize(1)}
              >
                <PlusGlyph />
              </Button>
              <Button
                size={toolSize}
                variant="ghost"
                testID="terminal-copy"
                onPress={() => void copyOutput()}
              >
                {store.t("terminal.copy")}
              </Button>
              <Button
                size={toolSize}
                variant="ghost"
                testID="terminal-open-tasks"
                onPress={() => taskModalOpen.set(true)}
              >
                {store.t("terminal.tasks")}
              </Button>
              <IconButton
                size="sm"
                variant="ghost"
                testID="terminal-clear"
                accessibilityLabel={store.t("session.terminal.clearScreen")}
                onPress={clearScreen}
              >
                <TrashGlyph />
              </IconButton>
              <IconButton
                size="sm"
                variant="ghost"
                testID="terminal-settings-open"
                accessibilityLabel={store.t("session.terminal.settings")}
                selected={settingsOpen()}
                onPress={() => settingsOpen.set(!settingsOpen())}
              >
                <SettingsGlyph />
              </IconButton>
              <Button
                size={toolSize}
                variant="danger"
                testID="terminal-stop"
                disabled={!live()}
                onPress={() => void stopSession()}
              >
                {store.t("project.run.stop")}
              </Button>
              <Button
                size={toolSize}
                variant="ghost"
                testID="terminal-open-window"
                disabled
                accessibilityLabel={store.t("session.terminal.windowTitle")}
              >
                {store.t("session.terminal.windowTitle")}
              </Button>
            </View>
          </View>

          <View class="gap-1 border-b border-border px-3 py-2">
            <Hint testID="terminal-window-unavailable">{store.t("terminal.unavailable")}</Hint>
            <Hint>{store.t("terminal.capabilityHint")}</Hint>
            <If when={pullWarning()}>
              <Notice tone="warning" testID="terminal-pull-warning">
                {store.t("terminal.pullWarning")}
              </Notice>
            </If>
          </View>

          <View class="h-[32rem] overflow-hidden" testID="terminal-surface">
            <TerminalView
              terminalRef={(node) => terminalRef.set(node)}
              fontSize={fontSize()}
              fontFamily={fontFamily() || null}
              lineHeight={computeLineHeight(fontSize(), lineHeightRatio())}
              cursorClass={cursorClassForShape(cursorShape())}
              scrollback={TERMINAL_SCROLLBACK}
              accessibilityLabel={session()?.name ?? store.t("terminal.title")}
              onData={(event) => onInput(event.data)}
              onResize={(event) => onResize({ cols: event.cols, rows: event.rows })}
              onTitleChange={(event) => title.set(event.title)}
              onBell={() => bell.set(bell() + 1)}
              class="h-full w-full bg-background p-2"
            />
          </View>

          <View class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-1.5">
            <View class="flex-row items-center gap-1.5">
              <StatusDot tone={connectionTone()} />
              <Text class="text-xs text-muted-foreground" testID="terminal-connection-state">
                {connectionLabel()}
              </Text>
            </View>
            <View class="flex-row items-center gap-2">
              <Text class="text-xs uppercase tracking-wide text-muted-foreground">
                {store.t("session.terminal.uptime")}
              </Text>
              <Text class="font-mono text-xs tabular-nums text-foreground" testID="terminal-uptime">
                {formatUptime(session()?.startedAt, nowMs(), live())}
              </Text>
            </View>
          </View>
        </View>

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

        <If when={settingsOpen()}>
          <TerminalSettingsPanel
            t={store.t}
            isMobile={isMobile}
            settings={{
              fontFamily: fontFamily(),
              fontSize: fontSize(),
              lineHeightRatio: lineHeightRatio(),
              cursorShape: cursorShape(),
            }}
            onChange={applySettings}
            onClose={() => settingsOpen.set(false)}
          />
        </If>
      </If>

      <If when={taskModalOpen()}>
        <TaskQueueModal
          store={store}
          sessionId={props.sessionId}
          onClose={() => taskModalOpen.set(false)}
          onOpenTasksPage={() => {
            taskModalOpen.set(false);
            store.navigate("/tasks");
          }}
        />
      </If>
    </View>
  );
}