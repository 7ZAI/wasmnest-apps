/**
 * 任务队列弹窗（终端工具栏入口）。
 *
 * 对齐旧 TaskQueueModal：当前任务状态、自动执行 / 自动应答开关、添加任务、
 * 预设任务、活动任务与队列增删改排序；另附定时任务分区（按后端命令管理）。
 * 全部经 `store.tasks` 域 store 调用现有命令，命令返回是状态真源。
 */
import { cleanup, signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import {
  Button,
  ChevronGlyph,
  EmptyState,
  Hint,
  IconButton,
  Modal,
  Notice,
  StatusDot,
  Switch,
  TextField,
  TrashGlyph,
} from "../ui";
import type { QueueItem } from "./store";

const STATUS_LABEL_KEY: Record<string, string> = {
  idle: "task.idle",
  in_progress: "task.inProgress",
  asking: "task.asking",
  retrying: "task.retrying",
  completed: "task.completed",
  interrupted: "task.interrupted",
  pending: "task.pending",
};

function statusTone(status: string): "ok" | "warn" | "bad" | "idle" {
  if (status === "completed") return "ok";
  if (status === "interrupted" || status === "failed") return "bad";
  if (status === "in_progress" || status === "asking" || status === "retrying") return "warn";
  return "idle";
}

export function TaskQueueModal(props: {
  store: BedcodeStore;
  sessionId: string;
  onClose: () => void;
  onOpenTasksPage: () => void;
}) {
  const store = props.store;
  const domain = store.tasks;
  const t = store.t;
  const size = () => (store.isMobile ? "md" : "sm");

  const prompt = signal("");
  const editingId = signal<string | null>(null);
  const editingText = signal("");
  const actionError = signal<string | null>(null);
  const confirmingClear = signal(false);
  const loading = signal(false);

  queueMicrotask(async () => {
    loading.set(true);
    try {
      await domain.loadAll(props.sessionId);
    } finally {
      loading.set(false);
    }
  });

  const offQueue = store.commands.on("task:queue-changed", () => void domain.loadQueue());
  const offHistory = store.commands.on("task:history-changed", () => void domain.loadHistory());
  const offScheduled = store.commands.on("task:scheduled-changed", () => void domain.loadScheduled());
  const offPreset = store.commands.on("task:preset-changed", () => void domain.loadPresets());
  cleanup(() => {
    offQueue();
    offHistory();
    offScheduled();
    offPreset();
  });

  const currentTask = () => domain.history()[0] ?? null;
  const displayTask = () => {
    const task = currentTask();
    if (task && ["in_progress", "asking", "retrying"].includes(task.status)) return task;
    return null;
  };

  async function submitAdd(): Promise<void> {
    actionError.set(null);
    const result = await domain.addTask(prompt());
    if (!result.ok) {
      actionError.set(result.error ?? t("task.addFailed"));
      return;
    }
    prompt.set("");
  }

  async function submitEdit(): Promise<void> {
    const id = editingId();
    if (!id) return;
    actionError.set(null);
    const result = await domain.updateTask(id, editingText());
    if (!result.ok) {
      actionError.set(result.error ?? t("task.updateFailed"));
      return;
    }
    editingId.set(null);
  }

  async function confirmClear(): Promise<void> {
    actionError.set(null);
    const result = await domain.clearQueue();
    confirmingClear.set(false);
    if (!result.ok) actionError.set(result.error ?? t("task.clearFailed"));
  }

  async function removeItem(item: QueueItem): Promise<void> {
    actionError.set(null);
    const result = await domain.removeTask(item.id);
    if (!result.ok) actionError.set(result.error ?? t("task.removeFailed"));
  }

  async function cancelActive(item: QueueItem): Promise<void> {
    actionError.set(null);
    const result = await domain.cancelTask(item.id);
    if (!result.ok) actionError.set(result.error ?? t("task.cancelTaskFailed"));
  }

  async function enqueuePreset(presetId: string): Promise<void> {
    actionError.set(null);
    await domain.enqueuePreset(presetId);
    await domain.loadPresets();
  }

  async function deleteJob(jobId: string): Promise<void> {
    actionError.set(null);
    const result = await domain.deleteScheduled(jobId);
    if (!result.ok) actionError.set(result.error ?? t("task.deleteFailed"));
  }

  async function resetJob(jobId: string): Promise<void> {
    actionError.set(null);
    const result = await domain.resetScheduled(jobId);
    if (!result.ok) actionError.set(result.error ?? t("task.deleteFailed"));
  }

  return (
    <Modal
      title={t("task.title")}
      onClose={props.onClose}
      testID="task-queue-modal"
      footer={
        <View class="flex-1 flex-row items-center justify-between gap-2">
          <Button size={size()} variant="ghost" testID="task-modal-open-page" onPress={props.onOpenTasksPage}>
            {t("task.historyTitle")}
          </Button>
          <Button size={size()} variant="secondary" testID="task-modal-close" onPress={props.onClose}>
            {t("task.close")}
          </Button>
        </View>
      }
    >
      <View class="gap-3">
        <If when={!!actionError()}>
          <Notice tone="danger" testID="task-modal-error">
            {actionError() ?? ""}
          </Notice>
        </If>
        <If when={confirmingClear()}>
          <Notice tone="warning" testID="task-modal-clear-confirm">
            {t("task.clearConfirm")}
            <View class="mt-2 flex-row gap-2">
              <Button size={size()} variant="danger" testID="task-modal-clear-ok" onPress={() => void confirmClear()}>
                {t("task.confirm")}
              </Button>
              <Button size={size()} variant="secondary" testID="task-modal-clear-cancel" onPress={() => confirmingClear.set(false)}>
                {t("task.cancel")}
              </Button>
            </View>
          </Notice>
        </If>

        <If when={!props.sessionId}>
          <EmptyState title={t("task.noSession")} testID="task-modal-no-session" />
        </If>

        <If when={!!props.sessionId}>
          <View testID="task-modal-current" class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border bg-background px-3 py-2">
            <StatusDot tone={displayTask() ? statusTone(displayTask()?.status ?? "") : "idle"} />
            <Text class="text-sm font-medium text-foreground">
              {displayTask()
                ? t(STATUS_LABEL_KEY[displayTask()?.status ?? ""] ?? "task.idle")
                : t("task.idle")}
            </Text>
            <If when={!!displayTask()}>
              <Text class="min-w-0 flex-1 text-xs text-muted-foreground">
                {displayTask()?.description || "—"}
              </Text>
            </If>
          </View>

          <View class="flex-row items-center justify-between gap-2">
            <View class="min-w-0 flex-1 gap-0.5">
              <Text class="text-sm text-foreground">{t("task.autoExecute")}</Text>
              <Hint>{t("task.autoExecuteHint")}</Hint>
            </View>
            <Switch
              checked={domain.autoExecute()}
              onChange={(value) => void domain.setAuto("execute", value)}
              accessibilityLabel={t("task.autoExecute")}
              testID="task-modal-auto-execute"
            />
          </View>

          <View class="flex-row items-center justify-between gap-2">
            <View class="min-w-0 flex-1 gap-0.5">
              <Text class="text-sm text-foreground">{t("task.autoAnswer")}</Text>
              <Hint>{t("task.autoAnswerHint")}</Hint>
            </View>
            <Switch
              checked={domain.autoAnswer()}
              onChange={(value) => void domain.setAuto("answer", value)}
              accessibilityLabel={t("task.autoAnswer")}
              testID="task-modal-auto-answer"
            />
          </View>

          <View class="flex-row flex-wrap items-end gap-2">
            <TextField
              value={prompt()}
              onChange={(value) => prompt.set(value)}
              onSubmit={() => void submitAdd()}
              placeholder={t("task.inputPlaceholder")}
              multiline
              testID="task-modal-prompt"
              class="min-w-48 flex-1"
            />
            <Button
              size={size()}
              variant="primary"
              testID="task-modal-add"
              disabled={!prompt().trim()}
              onPress={() => void submitAdd()}
            >
              {t("task.add")}
            </Button>
          </View>

          <If when={domain.presets().length > 0}>
            <View class="gap-1">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("task.presetTitle")} ({domain.presets().length})
              </Text>
              <Each of={domain.presets()} key={(preset) => preset.id}>
                {(preset) => (
                  <View class="flex-row items-center justify-between gap-2 border-b border-border py-1.5 last:border-b-0">
                    <Text class="min-w-0 flex-1 text-sm text-foreground">{preset().prompt}</Text>
                    <Button
                      size={size()}
                      variant="ghost"
                      testID={`task-modal-preset-${preset().id}`}
                      accessibilityLabel={t("task.addToQueue")}
                      onPress={() => void enqueuePreset(preset().id)}
                    >
                      {t("task.addToQueue")}
                    </Button>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <If when={!!domain.activeTask()}>
            <View testID="task-modal-active" class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-muted px-3 py-2">
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="text-xs text-muted-foreground">{t("task.activeTask")}</Text>
                <Text class="text-sm text-foreground">{domain.activeTask()?.prompt ?? ""}</Text>
              </View>
              <If when={["waiting", "executing"].includes(domain.activeTask()?.status ?? "")}>
                <IconButton
                  size="sm"
                  variant="danger"
                  accessibilityLabel={t("task.cancelTask")}
                  testID="task-modal-active-cancel"
                  onPress={() => {
                    const item = domain.activeTask();
                    if (item) void cancelActive(item);
                  }}
                >
                  <TrashGlyph />
                </IconButton>
              </If>
            </View>
          </If>

          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-xs font-medium text-muted-foreground">
              {t("task.queueTitle", { count: domain.queue().length })}
            </Text>
            <If when={domain.queue().length > 0}>
              <Button
                size={size()}
                variant="danger"
                testID="task-modal-clear"
                onPress={() => confirmingClear.set(true)}
              >
                {t("task.clearQueue")}
              </Button>
            </If>
          </View>

          <If when={loading() && domain.queue().length === 0}>
            <Hint>{t("task.loading")}</Hint>
          </If>
          <If when={!loading() && domain.queue().length === 0}>
            <EmptyState title={t("task.emptyQueue")} hint={t("task.emptyHint")} testID="task-modal-empty" />
          </If>
          <Scroll class="max-h-72">
            <Each of={domain.queue()} key={(item) => item.id}>
              {(item) => (
                <View testID={`task-modal-row-${item().id}`} class="flex-row items-center gap-2 border-b border-border py-2 last:border-b-0">
                  <Text class="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">
                    {String(domain.queue().indexOf(item()) + 1)}
                  </Text>
                  <If when={editingId() === item().id}>
                    <TextField
                      value={editingText()}
                      onChange={(value) => editingText.set(value)}
                      onSubmit={() => void submitEdit()}
                      testID={`task-modal-edit-input-${item().id}`}
                      class="min-w-32 flex-1"
                    />
                    <Button size={size()} variant="primary" testID={`task-modal-edit-save-${item().id}`} onPress={() => void submitEdit()}>
                      {t("task.save")}
                    </Button>
                    <Button size={size()} variant="ghost" testID={`task-modal-edit-cancel-${item().id}`} onPress={() => editingId.set(null)}>
                      {t("task.cancel")}
                    </Button>
                  </If>
                  <If when={editingId() !== item().id}>
                    <View class="min-w-0 flex-1 gap-0.5">
                      <Text class="text-sm text-foreground">{item().prompt}</Text>
                      <Text class="text-xs text-muted-foreground">{item().status}</Text>
                    </View>
                    <IconButton
                      size="sm"
                      variant="ghost"
                      accessibilityLabel={t("task.moveUp")}
                      testID={`task-modal-up-${item().id}`}
                      onPress={() => void domain.moveTask(item().id, -1)}
                    >
                      <ChevronGlyph direction="up" />
                    </IconButton>
                    <IconButton
                      size="sm"
                      variant="ghost"
                      accessibilityLabel={t("task.moveDown")}
                      testID={`task-modal-down-${item().id}`}
                      onPress={() => void domain.moveTask(item().id, 1)}
                    >
                      <ChevronGlyph direction="down" />
                    </IconButton>
                    <Button
                      size={size()}
                      variant="ghost"
                      testID={`task-modal-edit-${item().id}`}
                      onPress={() => {
                        editingId.set(item().id);
                        editingText.set(item().prompt);
                      }}
                    >
                      {t("task.edit")}
                    </Button>
                    <IconButton
                      size="sm"
                      variant="danger"
                      accessibilityLabel={t("task.delete")}
                      testID={`task-modal-remove-${item().id}`}
                      onPress={() => void removeItem(item())}
                    >
                      <TrashGlyph />
                    </IconButton>
                  </If>
                </View>
              )}
            </Each>
          </Scroll>

          <View class="gap-1">
            <Text class="text-xs font-medium text-muted-foreground">{t("task.scheduled.title")}</Text>
            <If when={domain.scheduled().length === 0}>
              <Hint testID="task-modal-scheduled-empty">{t("task.scheduled.empty")}</Hint>
            </If>
            <Each of={domain.scheduled()} key={(job) => job.id}>
              {(job) => (
                <View testID={`task-modal-scheduled-row-${job().id}`} class="flex-row items-center justify-between gap-2 border-b border-border py-1.5 last:border-b-0">
                  <View class="min-w-0 flex-1 gap-0.5">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Text class="text-sm text-foreground">{job().name || job().id}</Text>
                      <StatusDot
                        tone={job().status === "pending" ? "ok" : job().status === "failed" || job().status === "missed" ? "bad" : "idle"}
                      />
                    </View>
                    <Text class="text-xs text-muted-foreground">
                      {job().trigger_at} · {t("task.scheduled.promptCount", { count: domain.taskPrompts(job().prompts).length })}
                    </Text>
                  </View>
                  <If when={job().status === "missed" || job().status === "failed"}>
                    <Button size={size()} variant="ghost" testID={`task-modal-scheduled-reset-${job().id}`} onPress={() => void resetJob(job().id)}>
                      {t("task.scheduled.reset")}
                    </Button>
                  </If>
                  <IconButton
                    size="sm"
                    variant="danger"
                    accessibilityLabel={t("task.scheduled.delete")}
                    testID={`task-modal-scheduled-delete-${job().id}`}
                    onPress={() => void deleteJob(job().id)}
                  >
                    <TrashGlyph />
                  </IconButton>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </Modal>
  );
}