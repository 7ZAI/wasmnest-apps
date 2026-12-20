/**
 * Agent Hub 会话日志：按页会话列表、归一事件详情、日志来源管理与一键恢复。
 *
 * 列表按页替换（不是追加）；查询条件变化回第一页。详情只读，恢复动作走
 * 后端注册表生成的命令，不在前端拼接 CLI 参数。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import { TextView } from "nsh/base";
import type { BedcodeStore } from "../../store";
import { Button, Card, EmptyState, Hint, Modal, Notice, SectionHeader, SelectField, Tag, TextField } from "../../ui";
import { formatDuration, formatTime } from "../store";
import type { NormalizedEventView, UsageSessionDetail, UsageSessionRow } from "../types";

function roleLabel(role: NormalizedEventView["role"]): string {
  switch (role) {
    case "user":
      return "user";
    case "assistant":
      return "assistant";
    case "thinking":
      return "thinking";
    case "tool":
      return "tool";
    case "system":
      return "system";
    default:
      return role;
  }
}

function renderEvent(event: NormalizedEventView): string {
  const header = `**${roleLabel(event.role)}**${event.model ? ` · ${event.model}` : ""}`;
  return `${header}\n\n${event.text}`;
}

export function LogsTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const detail = signal<UsageSessionDetail | null>(null);
  const detailError = signal<string | null>(null);
  const addOpen = signal(false);
  const addName = signal("");
  const addPath = signal("");
  const addError = signal<string | null>(null);
  const resumeOpen = signal(false);
  const resumeSession = signal<UsageSessionRow | null>(null);
  const resumeCommand = signal("");
  const resumeEnv = signal("linux");
  const resumeDir = signal("");
  const resumeError = signal<string | null>(null);
  const resumeLoading = signal(false);
  const resumeSubmitting = signal(false);

  const state = () => agentsMeta.usage();
  const sessions = () => agentsMeta.logSessionsRows();
  const sources = () => agentsMeta.usageSources();
  const detailText = () => {
    const current = detail();
    if (!current) return "";
    return current.events.map(renderEvent).join("\n\n---\n\n");
  };

  async function openDetail(row: UsageSessionRow): Promise<void> {
    detailError.set(null);
    const id = row.id;
    await agentsMeta.openSession(id);
    if (!agentsMeta.openedSession()) {
      detailError.set(store.t("hub.lg.detail.failed"));
      return;
    }
    detail.set(agentsMeta.openedSession());
  }

  async function pickSource(): Promise<void> {
    addError.set(null);
    const picked = await agentsMeta.pickUsageSourceDir();
    if (!picked.ok) {
      addError.set(store.t("hub.lg.sources.pickFailed"));
      return;
    }
    if (picked.picked && picked.path) addPath.set(picked.path);
  }

  async function addSource(): Promise<void> {
    const name = addName().trim();
    const path = addPath().trim();
    if (!name || !path) {
      addError.set(store.t("hub.lg.sources.required"));
      return;
    }
    addError.set(null);
    const result = await agentsMeta.addUsageSource(name, path);
    if (!result.ok) {
      addError.set(result.error ?? store.t("hub.lg.sources.addFailed"));
      return;
    }
    addOpen.set(false);
    addName.set("");
    addPath.set("");
  }

  async function removeSource(name: string): Promise<void> {
    const result = await agentsMeta.removeUsageSource(name);
    if (!result.ok) store.showToast(result.error ?? store.t("hub.lg.sources.removeFailed"), "error");
  }

  async function openResume(row: UsageSessionRow): Promise<void> {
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

  return (
    <View testID="panel-logs" class="gap-3">
      <Card>
        <SectionHeader
          title={store.t("hub.lg.title")}
          aside={
            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                testID="logs-scan"
                busy={agentsMeta.usageScanning()}
                onPress={() => void agentsMeta.scanUsage()}
              >
                {agentsMeta.usageScanning() ? store.t("hub.lg.scanning") : store.t("hub.lg.scan")}
              </Button>
              <Button size="sm" variant="ghost" testID="logs-sources-open" onPress={() => addOpen.set(true)}>
                {store.t("hub.lg.sources.title")}
              </Button>
            </View>
          }
        />
        <If when={state()?.status === "auth-required"}>
          <Notice tone="warning">
            {store.t("hub.lg.authRequired")}
          </Notice>
          <Button size="sm" testID="logs-auth" onPress={() => void agentsMeta.scanUsage()}>
            {store.t("hub.auth.action")}
          </Button>
        </If>
        <If when={!!state()?.error}>
          <Notice tone="danger">{state()?.error ?? ""}</Notice>
        </If>
        <View class="flex-row flex-wrap items-end gap-2">
          <SelectField
            label={store.t("hub.lg.filter")}
            value={agentsMeta.listFilter()}
            options={[
              { value: "", label: store.t("hub.lg.filterAll") },
              ...agentsMeta.agents().map((agent) => ({ value: agent.id, label: agent.displayName })),
            ]}
            onChange={(value) => {
              agentsMeta.setListFilter(value);
              void agentsMeta.reloadSessions();
            }}
            testID="logs-filter"
          />
          <TextField
            label={store.t("hub.lg.search")}
            value={agentsMeta.searchText()}
            onChange={(value) => agentsMeta.setSearchText(value)}
            onSubmit={() => void agentsMeta.reloadSessions()}
            testID="logs-search"
            class="min-w-56 flex-1"
          />
          <Button size="sm" variant="ghost" testID="logs-reset" onPress={() => void agentsMeta.resetQuery()}>
            {store.t("hub.lg.reset")}
          </Button>
        </View>
      </Card>

      <Card>
        <If when={sessions().length === 0}>
          <EmptyState
            title={store.t("hub.lg.empty")}
            hint={state()?.status === "idle" ? store.t("hub.lg.emptyHint") : undefined}
          />
        </If>
        <Each of={sessions()} key={(row) => String(row.id)}>
          {(row) => (
            <View
              testID={`log-row-${row().id}`}
              class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-b-0"
            >
              <View class="min-w-0 flex-1 gap-0.5">
                <View class="flex-row flex-wrap items-center gap-2">
                  <Text class="text-sm text-foreground">{row().title || store.t("hub.lg.untitled")}</Text>
                  <Tag tone="muted">{row().adapter}</Tag>
                  <If when={row().active === true}>
                    <Tag tone="ok">{store.t("hub.lg.active")}</Tag>
                  </If>
                </View>
                <Text class="text-xs text-muted-foreground">
                  {row().project ?? store.t("hub.lg.unknownProject")} · {formatTime(row().started_at)} ·{" "}
                  {formatDuration(row().duration_ms ?? 0)}
                </Text>
              </View>
              <View class="flex-row flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" testID={`log-open-${row().id}`} onPress={() => void openDetail(row())}>
                  {store.t("hub.lg.open")}
                </Button>
                <Button size="sm" variant="ghost" testID={`log-resume-${row().id}`} onPress={() => void openResume(row())}>
                  {store.t("hub.lg.resume.action")}
                </Button>
              </View>
            </View>
          )}
        </Each>
        <If when={agentsMeta.logTotal() > 0}>
          <View class="flex-row flex-wrap items-center justify-between gap-2 pt-2">
            <Text class="text-xs text-muted-foreground">
              {store.t("hub.lg.page", {
                page: agentsMeta.logPage(),
                total: agentsMeta.logTotalPages(),
                count: agentsMeta.logTotal(),
              })}
            </Text>
            <View class="flex-row gap-2">
              <Button
                size="sm"
                variant="ghost"
                testID="logs-prev"
                disabled={agentsMeta.logPage() <= 1 || agentsMeta.logLoading()}
                onPress={() => void agentsMeta.goPage(agentsMeta.logPage() - 1)}
              >
                {store.t("hub.lg.prev")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                testID="logs-next"
                disabled={agentsMeta.logPage() >= agentsMeta.logTotalPages() || agentsMeta.logLoading()}
                onPress={() => void agentsMeta.goPage(agentsMeta.logPage() + 1)}
              >
                {store.t("hub.lg.next")}
              </Button>
            </View>
          </View>
        </If>
        <If when={!!detailError()}>
          <Notice tone="danger">{detailError() ?? ""}</Notice>
        </If>
      </Card>

      <If when={!!detail()}>
        <Modal
          title={store.t("hub.lg.detail.title", { name: detail()?.session.title ?? "" })}
          onClose={() => {
            detail.set(null);
            agentsMeta.closeSession();
          }}
          testID="log-detail"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => {
                detail.set(null);
                agentsMeta.closeSession();
              }}>
                {store.t("hub.boot.close")}
              </Button>
            </View>
          }
        >
          <View class="gap-2">
            <Hint>
              {store.t("hub.lg.detail.meta", {
                adapter: detail()?.session.adapter ?? "",
                model: detail()?.session.model ?? "—",
                tokens:
                  (detail()?.session.tokens_in ?? 0) + (detail()?.session.tokens_out ?? 0),
              })}
            </Hint>
            <If when={detail()?.eventsTruncated === true || detail()?.rawTruncated === true}>
              <Notice tone="warning">{store.t("hub.lg.detail.truncatedSimple")}</Notice>
            </If>
            <Scroll class="max-h-96">
              <TextView markdown={detailText()} selectable class="text-sm" />
            </Scroll>
          </View>
        </Modal>
      </If>

      <If when={addOpen()}>
        <Modal
          title={store.t("hub.lg.sources.title")}
          onClose={() => addOpen.set(false)}
          testID="log-sources"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => addOpen.set(false)}>
                {store.t("hub.boot.close")}
              </Button>
              <Button size="sm" variant="primary" testID="log-sources-add-run" onPress={() => void addSource()}>
                {store.t("hub.lg.sources.add")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={!!addError()}>
              <Notice tone="danger">{addError() ?? ""}</Notice>
            </If>
            <Each of={sources()} key={(source) => source.name}>
              {(source) => (
                <View class="gap-0.5 border-b border-border pb-1.5">
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-sm text-foreground">{source().name}</Text>
                    <View class="flex-row items-center gap-2">
                      <Tag tone="muted">
                        {source().kind === "sqlite"
                          ? store.t("hub.lg.sources.sqlite")
                          : store.t("hub.lg.sources.jsonl")}
                      </Tag>
                      <If when={!source().builtin}>
                        <Button size="sm" variant="ghost" onPress={() => void removeSource(source().name)}>
                          {store.t("hub.lg.sources.remove")}
                        </Button>
                      </If>
                    </View>
                  </View>
                  <Each of={source().paths} key={(path) => path.path}>
                    {(path) => (
                      <Text class="text-xs text-muted-foreground">{path().path}</Text>
                    )}
                  </Each>
                </View>
              )}
            </Each>
            <TextField
              label={store.t("hub.lg.sources.name")}
              value={addName()}
              onChange={(value) => addName.set(value)}
              testID="log-source-name"
            />
            <View class="flex-row flex-wrap items-end gap-2">
              <TextField
                label={store.t("hub.lg.sources.path")}
                value={addPath()}
                onChange={(value) => addPath.set(value)}
                testID="log-source-path"
                class="min-w-56 flex-1"
              />
              <Button size="sm" variant="ghost" testID="log-source-pick" onPress={() => void pickSource()}>
                {store.t("hub.lg.sources.pick")}
              </Button>
            </View>
          </View>
        </Modal>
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