/**
 * Agent Hub 会话日志二级页：读取单会话的归一事件流与原始行，按 Tauri 版
 * 还原为只读对话记录（倒序气泡 / 工具卡 / 折叠 / token 明细 / 截断提示）
 * 与原始 JSONL 行视图；头卡提供返回、页签与一键恢复会话。
 *
 * 恢复命令由后端按 (adapter, cli_session_id) 生成，不在前端拼接 CLI 参数；
 * 读取失败显性提示，不渲染空白页。
 */
import { cleanup, Scroll, signal, Text, View } from "nsh";
import type { ScrollRef } from "nsh";
import type { BedcodeStore } from "../store";
import {
  Button,
  Card,
  EmptyState,
  Hint,
  MarkdownText,
  Modal,
  Notice,
  Segmented,
  SelectField,
  Tag,
  TextField,
} from "../ui";
import { formatTokens } from "./store";
import {
  buildChatRows,
  buildRawRows,
  formatEventTime,
  tokenMeta,
  type ChatRow,
} from "./transcript";
import type { NormalizedEventView, UsageSessionRow } from "./types";

function roleLabel(store: BedcodeStore, role: NormalizedEventView["role"]): string {
  switch (role) {
    case "user":
      return store.t("hub.lg.role.user");
    case "assistant":
      return store.t("hub.lg.role.assistant");
    case "thinking":
      return store.t("hub.lg.role.thinking");
    case "tool":
      return store.t("hub.lg.role.tool");
    case "system":
      return store.t("hub.lg.role.system");
    default:
      return role;
  }
}

function shortPath(path: string | null | undefined, home: string): string {
  if (!path) return "";
  if (home && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`;
  return path;
}

function bubbleClass(row: ChatRow): string {
  const base = "min-w-0 gap-1";
  switch (row.event.role) {
    case "user":
      return `${base} max-w-[78%] rounded-(--radius) rounded-br-sm bg-primary px-3 py-2 text-primary-foreground`;
    case "assistant":
      return `${base} rounded-(--radius) rounded-bl-sm border border-border bg-muted px-3.5 py-2.5 text-foreground`;
    case "thinking":
      return `${base} max-w-[78%] rounded-(--radius) border border-dashed border-border px-2.5 py-1.5 text-muted-foreground italic`;
    case "tool":
      return `${base} rounded-(--radius) border border-border border-l-[3px] border-l-border-strong bg-secondary px-2.5 py-1.5 font-mono text-xs text-muted-foreground`;
    case "system":
      return `${base} border-l-2 border-border pl-2.5 text-xs text-muted-foreground`;
    default:
      return base;
  }
}

export function SessionLogDetailPage(props: { store: BedcodeStore; sessionId: string }) {
  const store = props.store;
  const agentsMeta = store.agents;

  const loading = signal(true);
  const loadError = signal<string | null>(null);
  const tab = signal<"chat" | "raw">("chat");
  const expandedChat = signal<Set<number>>(new Set());
  const expandedRaw = signal<Set<number>>(new Set());
  const chatScroll = signal<ScrollRef | null>(null);
  const canUp = signal(false);
  const canDown = signal(false);

  const resumeOpen = signal(false);
  const resumeSession = signal<UsageSessionRow | null>(null);
  const resumeCommand = signal("");
  const resumeEnv = signal("linux");
  const resumeDir = signal("");
  const resumeError = signal<string | null>(null);
  const resumeLoading = signal(false);
  const resumeSubmitting = signal(false);

  const detail = () => agentsMeta.openedSession();
  const chatRows = () => buildChatRows(detail()?.events ?? [], expandedChat(), store.t);
  const rawRows = () => buildRawRows(detail()?.raw ?? [], expandedRaw());

  function updateScrollState(event: {
    offset: { y: number };
    contentSize: { height: number };
    size: { height: number };
  }): void {
    canUp.set(event.offset.y > 8);
    canDown.set(event.contentSize.height - event.offset.y - event.size.height > 8);
  }

  async function load(): Promise<void> {
    const id = Number(props.sessionId);
    loading.set(true);
    loadError.set(null);
    tab.set("chat");
    expandedChat.set(new Set());
    expandedRaw.set(new Set());
    canUp.set(false);
    canDown.set(false);
    agentsMeta.closeSession();
    if (!Number.isInteger(id) || id <= 0) {
      loadError.set(store.t("hub.lg.detail.failed"));
      loading.set(false);
      return;
    }
    try {
      await agentsMeta.openSession(id);
      if (!agentsMeta.openedSession()) loadError.set(store.t("hub.lg.detail.failed"));
    } catch (e) {
      console.error("[BedCode] read-usage-session failed", id, e);
      loadError.set(store.t("hub.lg.detail.failed"));
    } finally {
      loading.set(false);
    }
  }

  function toggleChat(index: number): void {
    const next = new Set(expandedChat());
    if (next.has(index)) next.delete(index);
    else next.add(index);
    expandedChat.set(next);
  }

  function toggleRaw(index: number): void {
    const next = new Set(expandedRaw());
    if (next.has(index)) next.delete(index);
    else next.add(index);
    expandedRaw.set(next);
  }

  function scrollTo(edge: "top" | "bottom"): void {
    const ref = chatScroll();
    if (!ref) return;
    if (edge === "top") ref.scrollTo({ y: 0, animated: true });
    else ref.scrollTo({ y: Number.MAX_SAFE_INTEGER, animated: true });
  }

  async function openResume(): Promise<void> {
    const current = detail();
    if (!current) return;
    const row = current.session;
    resumeSession.set(row);
    resumeCommand.set("");
    resumeDir.set(row.project ?? "");
    resumeError.set(null);
    resumeLoading.set(true);
    resumeOpen.set(true);
    const defaults = await agentsMeta.loadSessionDefaults();
    resumeEnv.set(defaults.environment);
    const cliSessionId = (row.cli_session_id ?? "").trim();
    if (!cliSessionId) {
      resumeLoading.set(false);
      resumeError.set(store.t("hub.lg.resume.unsupported"));
      return;
    }
    const info = await agentsMeta.getResumeCommand(row.adapter, cliSessionId);
    resumeLoading.set(false);
    if (!info) {
      resumeError.set(store.t("hub.lg.resume.unsupported"));
      return;
    }
    resumeCommand.set(info.command);
  }

  async function submitResume(): Promise<void> {
    const row = resumeSession();
    if (!row) return;
    const dir = resumeDir().trim();
    const command = resumeCommand().trim();
    if (!dir || !command) {
      resumeError.set(store.t("hub.lg.resume.required"));
      return;
    }
    resumeSubmitting.set(true);
    resumeError.set(null);
    try {
      await agentsMeta.startSession({
        environment: resumeEnv(),
        workingDir: dir,
        command,
        name: row.adapter,
      });
      resumeOpen.set(false);
      store.showToast(store.t("hub.lg.resume.started"), "success");
      store.navigate("/projects");
    } catch (e) {
      console.error("[BedCode] resume session failed", e);
      resumeError.set(store.t("hub.lg.resume.failed"));
    } finally {
      resumeSubmitting.set(false);
    }
  }

  queueMicrotask(() => void load());
  cleanup(() => agentsMeta.closeSession());

  const back = () => store.navigate("/agents/logs");
  const current = () => detail();
  const home = () => agentsMeta.usage()?.home ?? "";

  return (
    <View testID="log-detail" class="gap-3 p-5">
      <Card class="gap-2" testID="log-detail-head">
        <View class="flex-row flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" testID="log-detail-back" onPress={back}>
            ← {store.t("hub.lg.detail.back")}
          </Button>
          <Text role="header" class="min-w-0 flex-1 truncate text-base font-semibold text-foreground">
            {current()?.session.title || current()?.session.cli_session_id || store.t("hub.lg.untitled")}
          </Text>
          <If when={!!current()}>
            <Tag tone="muted">{current()?.session.adapter}</Tag>
          </If>
          <Segmented
            value={tab()}
            items={[
              { value: "chat", label: store.t("hub.lg.detail.tabChat"), testID: "log-detail-tab-chat" },
              { value: "raw", label: store.t("hub.lg.detail.tabRaw"), testID: "log-detail-tab-raw" },
            ]}
            onChange={(value) => tab.set(value as "chat" | "raw")}
            accessibilityLabel={store.t("hub.lg.title")}
            testID="log-detail-tabs"
          />
          <Button
            size="sm"
            variant="primary"
            testID="lg-resume"
            disabled={!current() || loading()}
            onPress={() => void openResume()}
          >
            {store.t("hub.lg.resume.open")}
          </Button>
        </View>
        <If when={!!current()}>
          <Text class="truncate font-mono text-xs text-muted-foreground" testID="log-detail-source">
            {shortPath(current()?.session.source_path, home()) || store.t("hub.lg.noSource")}
          </Text>
          <View class="flex-row flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
            <If when={!!current()?.session.model}>
              <Text class="truncate">{current()?.session.model ?? ""}</Text>
            </If>
            <Text class="tabular-nums">
              ↑ {formatTokens(current()?.session.tokens_in ?? 0)} ↓{" "}
              {formatTokens(current()?.session.tokens_out ?? 0)}
            </Text>
            <Text class="tabular-nums">
              ⚡ {formatTokens(current()?.session.tokens_cache_read ?? 0)} +
              {formatTokens(current()?.session.tokens_cache_write ?? 0)}
            </Text>
            <If when={(current()?.session.tokens_reasoning ?? 0) > 0}>
              <Text class="tabular-nums">
                ◈ {formatTokens(current()?.session.tokens_reasoning ?? 0)}
              </Text>
            </If>
            <Text class="truncate">
              {shortPath(current()?.session.project, home()) || store.t("hub.lg.unknownProject")}
            </Text>
          </View>
        </If>
        <If when={current()?.eventsTruncated === true}>
          <Notice tone="warning">{store.t("hub.lg.eventsTruncated")}</Notice>
        </If>
        <If when={current()?.rawTruncated === true}>
          <Notice tone="warning">{store.t("hub.lg.rawTruncated")}</Notice>
        </If>
      </Card>

      <If when={loading()}>
        <Card>
          <Text class="text-sm text-muted-foreground">{store.t("hub.card.detecting")}</Text>
        </Card>
      </If>

      <If when={!loading() && !!loadError()}>
        <View class="gap-2" testID="log-detail-error">
          <Notice tone="danger">{loadError() ?? ""}</Notice>
          <Button size="sm" variant="ghost" testID="log-detail-retry" onPress={() => void load()}>
            {store.t("hub.skill.preview.retry")}
          </Button>
        </View>
      </If>

      <If when={!loading() && !loadError() && !!current()}>
        <If when={tab() === "chat"}>
          <Card class="gap-3" testID="log-detail-chat">
            <If when={chatRows().length === 0}>
              <EmptyState title={store.t("hub.lg.noEvents")} />
            </If>
            <If when={chatRows().length > 0}>
              <Scroll
                class="max-h-[36rem] min-h-64"
                testID="log-detail-chat-scroll"
                ref={(node) => chatScroll.set(node)}
                onScroll={(event) => updateScrollState(event)}
              >
                <View class="gap-3 p-1" testID="log-detail-messages">
                  <Each of={chatRows()} key={(row) => row.index}>
                    {(row) => (
                      <View
                        testID={`log-msg-${row().index}`}
                        class={`flex-col gap-1 ${
                          row().event.role === "user" ? "items-end" : "items-start"
                        } ${row().event.role === "system" || row().event.role === "tool" ? "w-full" : "max-w-[88%]"}`}
                      >
                        <View class="flex-row flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <View class="h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground" />
                          <Text class="font-semibold">{roleLabel(store, row().event.role)}</Text>
                          <If when={row().card !== null && !!row().card?.head}>
                            <Text class="truncate font-mono text-foreground">
                              {row().card?.head ?? ""}
                            </Text>
                          </If>
                          <If when={!!row().event.model}>
                            <Text class="truncate">{row().event.model ?? ""}</Text>
                          </If>
                          <Text class="tabular-nums">{formatEventTime(row().event.ts)}</Text>
                        </View>
                        <View
                          class={bubbleClass(row())}
                          testID={
                            row().event.role === "thinking"
                              ? "lg-msg-thinking"
                              : row().isMd
                                ? "lg-msg-md"
                                : undefined
                          }
                        >
                          <If when={row().hasBody}>
                            <If when={row().isMd && !row().collapsed}>
                              <MarkdownText
                                markdown={row().bodyText}
                                selectable
                                class="min-w-0 text-foreground"
                              />
                            </If>
                            <If when={!row().isMd || row().collapsed}>
                              <Text class={row().collapsed ? "line-clamp-3" : "min-w-0"}>
                                {row().bodyText}
                              </Text>
                            </If>
                          </If>
                          <If when={row().collapsible}>
                            <Button
                              size="sm"
                              variant="ghost"
                              testID={`log-msg-expand-${row().index}`}
                              onPress={() => toggleChat(row().index)}
                            >
                              {row().collapsed
                                ? row().card
                                  ? store.t("hub.lg.detail.expandDetail")
                                  : store.t("hub.lg.detail.expand")
                                : store.t("hub.lg.detail.collapse")}
                            </Button>
                          </If>
                          <If when={row().truncated}>
                            <View class="flex-row flex-wrap items-center gap-1.5 text-xs text-warning-ink">
                              <Text>{store.t("hub.lg.detail.truncated")}</Text>
                              <Button
                                size="sm"
                                variant="ghost"
                                testID="lg-msg-truncated"
                                onPress={() => tab.set("raw")}
                              >
                                {store.t("hub.lg.detail.viewRaw")}
                              </Button>
                            </View>
                          </If>
                          <If when={row().hasTokens}>
                            <Text class="text-xs tabular-nums text-muted-foreground">
                              {tokenMeta(row().event, formatTokens)}
                            </Text>
                          </If>
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              </Scroll>
              <If when={canUp() || canDown()}>
                <View class="flex-row justify-end gap-2">
                  <If when={canUp()}>
                    <Button
                      size="sm"
                      variant="ghost"
                      accessibilityLabel={store.t("hub.lg.detail.toTop")}
                      testID="lg-chat-to-top"
                      onPress={() => scrollTo("top")}
                    >
                      ↑
                    </Button>
                  </If>
                  <If when={canDown()}>
                    <Button
                      size="sm"
                      variant="ghost"
                      accessibilityLabel={store.t("hub.lg.detail.toBottom")}
                      testID="lg-chat-to-bottom"
                      onPress={() => scrollTo("bottom")}
                    >
                      ↓
                    </Button>
                  </If>
                </View>
              </If>
            </If>
          </Card>
        </If>

        <If when={tab() === "raw"}>
          <Card class="gap-2" testID="log-detail-raw">
            <If when={rawRows().length === 0}>
              <EmptyState title={store.t("hub.lg.noRaw")} />
            </If>
            <If when={rawRows().length > 0}>
              <Scroll class="max-h-[36rem] min-h-64" testID="log-detail-raw-scroll">
                <View class="gap-2" testID="log-detail-raw-lines">
                  <Each of={rawRows()} key={(row) => row.index}>
                    {(row) => (
                      <View class="gap-1 border-b border-border pb-2 last:border-b-0">
                        <Text
                          class={`min-w-0 font-mono text-xs text-foreground ${
                            row().collapsed ? "line-clamp-3" : ""
                          }`}
                          testID={`log-raw-line-${row().index}`}
                        >
                          {row().text}
                        </Text>
                        <If when={row().long}>
                          <Button
                            size="sm"
                            variant="ghost"
                            onPress={() => toggleRaw(row().index)}
                          >
                            {row().collapsed
                              ? store.t("hub.lg.detail.expand")
                              : store.t("hub.lg.detail.collapse")}
                          </Button>
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </Scroll>
            </If>
          </Card>
        </If>
      </If>

      <If when={resumeOpen()}>
        <Modal
          title={store.t("hub.lg.resume.title", { name: resumeSession()?.title ?? "" })}
          onClose={() => resumeOpen.set(false)}
          testID="log-resume-dialog"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => resumeOpen.set(false)}>
                {store.t("hub.pv.editor.cancel")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                testID="log-resume-run"
                busy={resumeSubmitting()}
                disabled={resumeLoading()}
                onPress={() => void submitResume()}
              >
                {store.t("hub.lg.resume.action")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={!!resumeError()}>
              <Notice tone="danger">{resumeError() ?? ""}</Notice>
            </If>
            <SelectField
              label={store.t("hub.pv.editor.name")}
              value={resumeEnv()}
              options={[
                { value: "linux", label: "Linux" },
                { value: "wsl2", label: "WSL2" },
                { value: "windows", label: "Windows" },
              ]}
              onChange={(value) => resumeEnv.set(value)}
            />
            <TextField
              label={store.t("hub.lg.resume.dir")}
              value={resumeDir()}
              onChange={(value) => resumeDir.set(value)}
              testID="log-resume-dir"
            />
            <TextField
              label={store.t("hub.lg.resume.command")}
              value={resumeCommand()}
              onChange={(value) => resumeCommand.set(value)}
              testID="log-resume-command"
            />
            <If when={resumeLoading()}>
              <Hint>{store.t("hub.lg.resume.loading")}</Hint>
            </If>
          </View>
        </Modal>
      </If>
    </View>
  );
}
