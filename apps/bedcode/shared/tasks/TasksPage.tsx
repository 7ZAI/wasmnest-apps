/**
 * Agent 任务：队列 / 历史 / 定时任务三分区。
 *
 * 队列按当前运行（会话）维度操作；`task:*` 事件只触发刷新，命令返回仍是
 * 状态真源。定时任务创建要求项目 + Agent + 触发时间与至少一条提示词。
 */
import { cleanup, signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { Button, Card, ConfirmDialog, EmptyState, Hint, Modal, Notice, SectionHeader, SelectField, Switch, Tabs, Tag, TextField } from "../ui";
import { formatTime, formatTokens } from "../agents/store";
import type { QueueItem, ScheduledJob } from "./store";

export function TasksPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const domain = store.tasks;
  const tab = signal<"queue" | "history" | "scheduled">("queue");
  const selectedSession = signal("");
  const prompt = signal("");
  const actionError = signal<string | null>(null);
  const editTarget = signal<QueueItem | null>(null);
  const editText = signal("");
  const clearOpen = signal(false);
  const deleteJob = signal<ScheduledJob | null>(null);
  const createOpen = signal(false);
  const createName = signal("");
  const createProject = signal("");
  const createAgent = signal("");
  const createTrigger = signal("");
  const createPrompts = signal("");
  const createError = signal<string | null>(null);

  const liveRuns = () => store.projects.runs().filter((run) => run.active);

  queueMicrotask(async () => {
    await store.projects.loadRuns();
    await Promise.all([store.projects.loadProjects(), domain.loadPresets(), domain.loadScheduled()]);
    const first = liveRuns()[0];
    if (first) {
      selectedSession.set(first.id);
      await domain.loadAll(first.id);
    }
  });

  const refresh = () => {
    if (!selectedSession()) return;
    void domain.loadQueue(selectedSession());
    void domain.loadHistory(selectedSession());
    void domain.loadScheduled();
  };
  const offQueue = store.commands.on("task:queue-changed", refresh);
  const offHistory = store.commands.on("task:history-changed", refresh);
  const offScheduled = store.commands.on("task:scheduled-changed", refresh);
  cleanup(() => {
    offQueue();
    offHistory();
    offScheduled();
  });

  async function selectSession(value: string): Promise<void> {
    selectedSession.set(value);
    await domain.loadAll(value);
  }

  async function submitAdd(): Promise<void> {
    actionError.set(null);
    const result = await domain.addTask(prompt());
    if (!result.ok) {
      actionError.set(result.error ?? store.t("task.addFailed"));
      return;
    }
    prompt.set("");
  }

  async function submitEdit(): Promise<void> {
    const target = editTarget();
    if (!target) return;
    actionError.set(null);
    const result = await domain.updateTask(target.id, editText());
    if (!result.ok) {
      actionError.set(result.error ?? store.t("task.updateFailed"));
      return;
    }
    editTarget.set(null);
  }

  async function confirmClear(): Promise<void> {
    actionError.set(null);
    const result = await domain.clearQueue();
    clearOpen.set(false);
    if (!result.ok) actionError.set(result.error ?? store.t("task.clearFailed"));
  }

  async function confirmDeleteJob(): Promise<void> {
    const target = deleteJob();
    if (!target) return;
    deleteJob.set(null);
    const result = await domain.deleteScheduled(target.id);
    if (!result.ok) actionError.set(result.error ?? store.t("task.deleteFailed"));
  }

  async function submitCreate(): Promise<void> {
    createError.set(null);
    const prompts = createPrompts()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (!createProject() || !createAgent() || !createTrigger().trim() || prompts.length === 0) {
      createError.set(store.t("task.scheduled.required"));
      return;
    }
    const result = await domain.createScheduled({
      name: createName().trim(),
      projectId: createProject(),
      agentId: createAgent(),
      triggerAt: createTrigger().trim(),
      prompts,
    });
    if (!result.ok) {
      createError.set(result.error ?? store.t("task.scheduled.createFailed"));
      return;
    }
    createOpen.set(false);
    store.showToast(store.t("task.scheduled.created"), "success");
  }

  const queue = () => domain.queue();
  const history = () => domain.history();
  const scheduled = () => domain.scheduled();

  return (
    <View testID="bedcode-tasks" class="gap-3">
      <Card>
        <SectionHeader
          title={store.t("task.historyTitle")}
          hint={store.t("task.queueHint")}
          aside={
            <View class="flex-row flex-wrap items-end gap-2">
              <SelectField
                value={selectedSession()}
                options={[
                  { value: "", label: store.t("task.pickSession") },
                  ...liveRuns().map((run) => ({
                    value: run.id,
                    label: `${run.name} · ${run.agentId ?? store.t("project.run.terminalOnly")}`,
                  })),
                ]}
                onChange={(value) => void selectSession(value)}
                size="sm"
                testID="task-session-select"
              />
              <Button size="sm" variant="ghost" testID="tasks-refresh" onPress={refresh}>
                {store.t("project.button.refresh")}
              </Button>
            </View>
          }
        />
        <Tabs
          value={tab()}
          items={[
            { value: "queue", label: store.t("task.tab.queue"), count: queue().length, testID: "tasks-tab-queue" },
            { value: "history", label: store.t("task.tab.history"), testID: "tasks-tab-history" },
            { value: "scheduled", label: store.t("task.tab.scheduled"), testID: "tasks-tab-scheduled" },
          ]}
          onChange={(value) => tab.set(value as "queue" | "history" | "scheduled")}
          accessibilityLabel={store.t("task.historyTitle")}
        />
        <If when={!selectedSession()}>
          <Hint>{store.t("task.noSession")}</Hint>
        </If>
        <If when={!!actionError()}>
          <Notice tone="danger" testID="task-error">{actionError() ?? ""}</Notice>
        </If>
        <Hint>{store.t("task.notifyUnavailable")}</Hint>
      </Card>

      <If when={tab() === "queue"}>
        <Card>
          <SectionHeader
            title={store.t("task.queueTitle")}
            aside={
              <View class="flex-row flex-wrap items-center gap-2">
                <Switch
                  checked={domain.autoExecute()}
                  onChange={(value) => void domain.setAuto("execute", value)}
                  testID="task-auto-execute"
                >
                  {store.t("task.autoExecute")}
                </Switch>
                <Switch
                  checked={domain.autoAnswer()}
                  onChange={(value) => void domain.setAuto("answer", value)}
                  testID="task-auto-answer"
                >
                  {store.t("task.autoAnswer")}
                </Switch>
              </View>
            }
          />
          <If when={!!domain.activeTask()}>
            <Notice tone="info" testID="task-active">
              {store.t("task.active", { prompt: domain.activeTask()?.prompt ?? "" })}
            </Notice>
          </If>
          <View class="flex-row flex-wrap items-end gap-2">
            <TextField
              value={prompt()}
              onChange={(value) => prompt.set(value)}
              placeholder={store.t("task.promptPlaceholder")}
              multiline
              testID="task-prompt"
              class="min-w-64 flex-1"
            />
            <Button size="sm" variant="primary" testID="task-add" disabled={!selectedSession()} onPress={() => void submitAdd()}>
              {store.t("task.add")}
            </Button>
            <Button size="sm" variant="danger" testID="task-clear" disabled={queue().length === 0} onPress={() => clearOpen.set(true)}>
              {store.t("task.clear")}
            </Button>
          </View>
          <If when={domain.presets().length > 0}>
            <Text class="text-xs text-muted-foreground">{store.t("task.presets")}</Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={domain.presets()} key={(preset) => preset.id}>
                {(preset) => (
                  <Button size="sm" variant="ghost" onPress={() => void domain.enqueuePreset(preset().id)}>
                    {preset().prompt}
                  </Button>
                )}
              </Each>
            </View>
          </If>
          <If when={queue().length === 0}>
            <EmptyState title={store.t("task.queueEmpty")} hint={store.t("task.queueEmptyHint")} />
          </If>
          <Each of={queue()} key={(item) => item.id}>
            {(item) => (
              <View testID={`task-row-${item().id}`} class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-b-0">
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text class="text-sm text-foreground">
                    {item().position}. {item().prompt}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {item().status} · {formatTime(Date.parse(item().created_at))}
                  </Text>
                </View>
                <View class="flex-row flex-wrap items-center gap-1">
                  <Button size="sm" variant="ghost" testID={`task-up-${item().id}`} onPress={() => void domain.moveTask(item().id, -1)}>
                    ↑
                  </Button>
                  <Button size="sm" variant="ghost" testID={`task-down-${item().id}`} onPress={() => void domain.moveTask(item().id, 1)}>
                    ↓
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    testID={`task-edit-${item().id}`}
                    onPress={() => {
                      editTarget.set(item());
                      editText.set(item().prompt);
                    }}
                  >
                    {store.t("project.button.save")}
                  </Button>
                  <Button size="sm" variant="danger" testID={`task-remove-${item().id}`} onPress={() => void domain.removeTask(item().id)}>
                    {store.t("task.remove")}
                  </Button>
                </View>
              </View>
            )}
          </Each>
        </Card>
      </If>

      <If when={tab() === "history"}>
        <Card>
          <SectionHeader title={store.t("task.historyTitle")} hint={store.t("task.historyHint")} />
          <If when={history().length === 0}>
            <EmptyState title={store.t("task.historyEmpty")} />
          </If>
          <Scroll class="max-h-96">
            <Each of={history()} key={(record) => record.id}>
              {(record) => (
                <View class="gap-0.5 border-b border-border py-2 last:border-b-0">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Text class="text-sm text-foreground">
                      {record().description || record().id}
                    </Text>
                    <Tag tone={record().status === "completed" ? "ok" : record().status === "interrupted" ? "bad" : "muted"}>
                      {record().status}
                    </Tag>
                    <If when={!!record().agent}>
                      <Tag tone="info">{record().agent ?? ""}</Tag>
                    </If>
                  </View>
                  <Text class="text-xs text-muted-foreground">
                    {formatTime(Date.parse(record().created_at))}
                    {record().working_dir ? ` · ${record().working_dir}` : ""}
                    {record().input_tokens || record().output_tokens
                      ? ` · ${store.t("hub.stats.tokens")} ${formatTokens((record().input_tokens ?? 0) + (record().output_tokens ?? 0))}`
                      : ""}
                  </Text>
                </View>
              )}
            </Each>
          </Scroll>
        </Card>
      </If>

      <If when={tab() === "scheduled"}>
        <Card>
          <SectionHeader
            title={store.t("task.scheduled.title")}
            hint={store.t("task.scheduled.hint")}
            aside={
              <Button size="sm" variant="primary" testID="scheduled-create-open" onPress={() => createOpen.set(true)}>
                {store.t("task.scheduled.create")}
              </Button>
            }
          />
          <If when={scheduled().length === 0}>
            <EmptyState title={store.t("task.scheduled.empty")} />
          </If>
          <Each of={scheduled()} key={(job) => job.id}>
            {(job) => (
              <View testID={`scheduled-row-${job().id}`} class="gap-0.5 border-b border-border py-2 last:border-b-0">
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Text class="text-sm text-foreground">{job().name || job().id}</Text>
                    <Tag tone={job().status === "pending" ? "ok" : job().status === "failed" ? "bad" : "muted"}>
                      {job().status}
                    </Tag>
                  </View>
                  <View class="flex-row flex-wrap items-center gap-1">
                    <If when={job().status === "missed" || job().status === "failed"}>
                      <Button size="sm" variant="ghost" testID={`scheduled-reset-${job().id}`} onPress={() => void domain.resetScheduled(job().id)}>
                        {store.t("task.scheduled.reset")}
                      </Button>
                    </If>
                    <Button size="sm" variant="danger" testID={`scheduled-delete-${job().id}`} onPress={() => deleteJob.set(job())}>
                      {store.t("project.button.remove")}
                    </Button>
                  </View>
                </View>
                <Text class="text-xs text-muted-foreground">
                  {store.t("task.scheduled.triggerAt")}: {job().trigger_at} · {job().project_id} / {job().agent_id}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {store.t("task.scheduled.promptCount", { count: domain.taskPrompts(job().prompts).length })}
                </Text>
                <If when={!!job().error}>
                  <Notice tone="danger">{job().error ?? ""}</Notice>
                </If>
              </View>
            )}
          </Each>
        </Card>
      </If>

      <If when={!!editTarget()}>
        <Modal
          title={store.t("task.editTitle")}
          onClose={() => editTarget.set(null)}
          testID="task-edit"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => editTarget.set(null)}>
                {store.t("project.button.cancel")}
              </Button>
              <Button size="sm" variant="primary" testID="task-edit-save" onPress={() => void submitEdit()}>
                {store.t("project.button.save")}
              </Button>
            </View>
          }
        >
          <TextField
            value={editText()}
            onChange={(value) => editText.set(value)}
            multiline
            testID="task-edit-prompt"
          />
        </Modal>
      </If>

      <If when={clearOpen()}>
        <ConfirmDialog
          title={store.t("task.clear")}
          body={store.t("task.clearBody")}
          cancelLabel={store.t("project.button.cancel")}
          confirmLabel={store.t("task.clear")}
          onClose={() => clearOpen.set(false)}
          onConfirm={() => void confirmClear()}
          testID="task-clear-confirm"
        />
      </If>

      <If when={!!deleteJob()}>
        <ConfirmDialog
          title={store.t("task.scheduled.delete")}
          body={store.t("task.scheduled.deleteBody", { name: deleteJob()?.name ?? "" })}
          cancelLabel={store.t("project.button.cancel")}
          confirmLabel={store.t("project.button.remove")}
          onClose={() => deleteJob.set(null)}
          onConfirm={() => void confirmDeleteJob()}
          testID="scheduled-delete-confirm"
        />
      </If>

      <If when={createOpen()}>
        <Modal
          title={store.t("task.scheduled.create")}
          onClose={() => createOpen.set(false)}
          testID="scheduled-create"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => createOpen.set(false)}>
                {store.t("project.button.cancel")}
              </Button>
              <Button size="sm" variant="primary" testID="scheduled-create-submit" onPress={() => void submitCreate()}>
                {store.t("project.button.create")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={!!createError()}>
              <Notice tone="danger">{createError() ?? ""}</Notice>
            </If>
            <TextField
              label={store.t("task.scheduled.name")}
              value={createName()}
              onChange={(value) => createName.set(value)}
              testID="scheduled-name"
            />
            <SelectField
              label={store.t("task.scheduled.project")}
              value={createProject()}
              options={[
                { value: "", label: store.t("task.scheduled.pick") },
                ...store.projects.projects().map((project) => ({ value: project.id, label: project.name })),
              ]}
              onChange={(value) => createProject.set(value)}
              testID="scheduled-project"
            />
            <SelectField
              label={store.t("task.scheduled.agent")}
              value={createAgent()}
              options={[
                { value: "", label: store.t("task.scheduled.pick") },
                ...store.agents.agents().map((agent) => ({ value: agent.id, label: agent.displayName })),
              ]}
              onChange={(value) => createAgent.set(value)}
              testID="scheduled-agent"
            />
            <TextField
              label={store.t("task.scheduled.triggerAt")}
              value={createTrigger()}
              onChange={(value) => createTrigger.set(value)}
              placeholder="2026-12-21T09:00:00Z"
              testID="scheduled-trigger"
            />
            <TextField
              label={store.t("task.scheduled.prompts")}
              value={createPrompts()}
              onChange={(value) => createPrompts.set(value)}
              multiline
              hint={store.t("task.scheduled.promptsHint")}
              testID="scheduled-prompts"
            />
          </View>
        </Modal>
      </If>
    </View>
  );
}