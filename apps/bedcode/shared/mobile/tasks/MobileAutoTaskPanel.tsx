/**
 * 移动任务页 · 自动任务面板（队列分区）。
 *
 * 对齐 Tauri `task/components/AutoTaskPanelHost`：当前任务状态、自动执行 / 自动应答
 * 开关、手动添加、从预设添加、队列上移 / 下移 / 编辑 / 删除与清空。全部经共享
 * `store.tasks` 域调用移动端已声明的 `bedcode.task-*` 命令，命令返回即状态真源。
 */
import { cleanup, signal } from "nsh"
import { Text, View } from "nsh"
import type { BedcodeStore } from "../../store"
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Hint,
  IconButton,
  Notice,
  SectionHeader,
  SelectField,
  StatusDot,
  Switch,
  TextField,
  ChevronGlyph,
  OutlineGlyph,
  TrashGlyph,
} from "../../ui"
import type { QueueItem } from "../../tasks/store"

const STATUS_LABEL_KEY: Record<string, string> = {
  idle: "task.idle",
  in_progress: "task.inProgress",
  asking: "task.asking",
  retrying: "task.retrying",
  completed: "task.completed",
  interrupted: "task.interrupted",
  pending: "task.pending",
}

function statusTone(status: string): "ok" | "warn" | "bad" | "idle" {
  if (status === "completed") return "ok"
  if (status === "interrupted" || status === "failed") return "bad"
  if (status === "in_progress" || status === "asking" || status === "retrying") return "warn"
  return "idle"
}

export function MobileAutoTaskPanel(props: {
  store: BedcodeStore
  sessionId: string
  onSelectSession: (id: string) => void
}) {
  const store = props.store
  const domain = store.tasks
  const t = store.t

  const prompt = signal("")
  const actionError = signal<string | null>(null)
  const clearOpen = signal(false)
  const editingId = signal<string | null>(null)
  const editingText = signal("")

  const offQueue = store.commands.on("task:queue-changed", () => void domain.loadQueue())
  const offPreset = store.commands.on("task:preset-changed", () => void domain.loadPresets())
  cleanup(() => {
    offQueue()
    offPreset()
  })

  const liveRuns = () => store.projects.runs().filter((run) => run.active)
  const active = () => domain.activeTask()

  async function submitAdd(): Promise<void> {
    actionError.set(null)
    const result = await domain.addTask(prompt())
    if (!result.ok) {
      actionError.set(result.error ?? t("task.addFailed"))
      return
    }
    prompt.set("")
  }

  async function submitEdit(): Promise<void> {
    const id = editingId()
    if (!id) return
    const result = await domain.updateTask(id, editingText())
    if (!result.ok) {
      actionError.set(result.error ?? t("task.updateFailed"))
      return
    }
    editingId.set(null)
  }

  async function confirmClear(): Promise<void> {
    clearOpen.set(false)
    const result = await domain.clearQueue()
    if (!result.ok) actionError.set(result.error ?? t("task.clearFailed"))
  }

  async function removeItem(item: QueueItem): Promise<void> {
    const result = await domain.removeTask(item.id)
    if (!result.ok) actionError.set(result.error ?? t("task.removeFailed"))
  }

  return (
    <Card testID="task-auto-panel">
      <SectionHeader
        title={t("task.title")}
        hint={t("task.emptyHint")}
        aside={
          <SelectField
            value={props.sessionId}
            options={[
              { value: "", label: t("task.noSession") },
              ...liveRuns().map((run) => ({
                value: run.id,
                label: `${run.name} · ${run.agentId ?? t("project.run.terminalOnly")}`,
              })),
            ]}
            onChange={(value) => props.onSelectSession(value)}
            size="sm"
            testID="task-session-select"
          />
        }
      />

      <If when={!props.sessionId}>
        <Hint testID="task-no-session">{t("task.noSession")}</Hint>
      </If>
      <If when={!!actionError()}>
        <Notice tone="danger" testID="task-error">
          {actionError() ?? ""}
        </Notice>
      </If>

      <View
        testID="task-current"
        class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border bg-background px-3 py-2"
      >
        <StatusDot tone={active() ? statusTone(active()?.status ?? "") : "idle"} />
        <Text class="text-sm font-medium text-foreground">
          {active() ? t(STATUS_LABEL_KEY[active()?.status ?? ""] ?? "task.idle") : t("task.idle")}
        </Text>
        <If when={!!active()}>
          <Text class="min-w-0 flex-1 text-xs text-muted-foreground">{active()?.prompt ?? ""}</Text>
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
          testID="task-auto-execute"
          accessibilityLabel={t("task.autoExecute")}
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
          testID="task-auto-answer"
          accessibilityLabel={t("task.autoAnswer")}
        />
      </View>

      <View class="gap-2">
        <TextField
          value={prompt()}
          onChange={(value) => prompt.set(value)}
          onSubmit={() => void submitAdd()}
          placeholder={t("task.inputPlaceholder")}
          multiline
          testID="task-prompt"
        />
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            size="md"
            variant="primary"
            testID="task-add"
            disabled={!props.sessionId || !prompt().trim()}
            onPress={() => void submitAdd()}
          >
            {t("task.add")}
          </Button>
          <Button
            size="md"
            variant="danger"
            testID="task-clear"
            disabled={domain.queue().length === 0}
            onPress={() => clearOpen.set(true)}
          >
            {t("task.clearQueue")}
          </Button>
        </View>
      </View>

      <If when={domain.presets().length > 0}>
        <Text class="text-xs font-medium text-muted-foreground">{t("addFromPreset")}</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={domain.presets()} key={(preset) => preset.id}>
            {(preset) => (
              <Button
                size="sm"
                variant="ghost"
                testID={`task-preset-${preset().id}`}
                disabled={!props.sessionId}
                onPress={() => void domain.enqueuePreset(preset().id)}
              >
                {preset().prompt}
              </Button>
            )}
          </Each>
        </View>
      </If>

      <If when={!!active()}>
        <Notice tone="info" testID="task-active">
          {t("task.activeTask")}: {active()?.prompt ?? ""}
        </Notice>
      </If>

      <If when={domain.queue().length === 0}>
        <EmptyState title={t("task.emptyQueue")} hint={t("task.emptyHint")} testID="task-empty" />
      </If>

      <Each of={domain.queue()} key={(item) => item.id}>
        {(item) => (
          <View
            testID={`task-row-${item().id}`}
            class="flex-row items-center gap-2 border-b border-border py-2 last:border-b-0"
          >
            <Text class="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">
              {String(item().position)}
            </Text>
            <If when={editingId() === item().id}>
              <TextField
                value={editingText()}
                onChange={(value) => editingText.set(value)}
                onSubmit={() => void submitEdit()}
                testID={`task-edit-input-${item().id}`}
                class="min-w-0 flex-1"
              />
              <Button
                size="sm"
                variant="primary"
                testID={`task-edit-save-${item().id}`}
                onPress={() => void submitEdit()}
              >
                {t("task.save")}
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
                testID={`task-up-${item().id}`}
                accessibilityLabel={t("task.moveUp")}
                onPress={() => void domain.moveTask(item().id, -1)}
              >
                <ChevronGlyph direction="up" />
              </IconButton>
              <IconButton
                size="sm"
                variant="ghost"
                testID={`task-down-${item().id}`}
                accessibilityLabel={t("task.moveDown")}
                onPress={() => void domain.moveTask(item().id, 1)}
              >
                <ChevronGlyph direction="down" />
              </IconButton>
              <IconButton
                size="sm"
                variant="ghost"
                testID={`task-edit-${item().id}`}
                accessibilityLabel={t("task.edit")}
                onPress={() => {
                  editingId.set(item().id)
                  editingText.set(item().prompt)
                }}
              >
                <OutlineGlyph />
              </IconButton>
              <IconButton
                size="sm"
                variant="danger"
                testID={`task-remove-${item().id}`}
                accessibilityLabel={t("task.delete")}
                onPress={() => void removeItem(item())}
              >
                <TrashGlyph />
              </IconButton>
            </If>
          </View>
        )}
      </Each>

      <If when={clearOpen()}>
        <ConfirmDialog
          title={t("task.clearQueue")}
          body={t("task.clearConfirm")}
          cancelLabel={t("task.cancel")}
          confirmLabel={t("task.confirm")}
          onClose={() => clearOpen.set(false)}
          onConfirm={() => void confirmClear()}
          testID="task-clear-confirm"
        />
      </If>
    </Card>
  )
}