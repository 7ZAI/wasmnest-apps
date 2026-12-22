/**
 * 移动任务页 · 定时任务分区。
 *
 * 对齐 Tauri `task/components/ScheduledJobsTab`：创建表单（名称 / 项目 / Agent /
 * 触发时间 / 指令列表）与定时任务清单（状态徽章 / 目标 / 触发与执行时间 / 指令
 * 芯片 / 错误 / 重置 / 删除）。触发时间以本地时间文本录入，提交前转 UTC ISO。
 * 后端 `task.scheduled-create / delete / reset` 移动端均有命令，全部真实交互。
 */
import { signal } from "nsh"
import { Text, View } from "nsh"
import type { BedcodeStore } from "../../store"
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Notice,
  SectionHeader,
  SelectField,
  Tag,
  TextField,
} from "../../ui"
import type { ScheduledJob } from "../../tasks/store"
import { formatLocalTrigger, parseLocalTrigger } from "./logic"

const STATUS_TONE: Record<string, "ok" | "warn" | "bad" | "muted"> = {
  pending: "ok",
  creating: "warn",
  executed: "muted",
  failed: "bad",
  missed: "bad",
}

export function MobileScheduledJobsTab(props: { store: BedcodeStore }) {
  const store = props.store
  const domain = store.tasks
  const t = store.t

  const formOpen = signal(false)
  const formName = signal("")
  const formProject = signal("")
  const formAgent = signal("")
  const formTrigger = signal("")
  const formPrompts = signal("")
  const error = signal<string | null>(null)
  const deleteTarget = signal<ScheduledJob | null>(null)

  const projects = () => store.projects.projects()
  const agents = () => store.projects.agents()

  function resetForm(): void {
    formName.set("")
    formProject.set("")
    formAgent.set("")
    formTrigger.set("")
    formPrompts.set("")
    error.set(null)
  }

  async function submit(): Promise<void> {
    error.set(null)
    const prompts = formPrompts()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
    if (!formProject() || !formAgent()) {
      error.set(t("scheduled.create.targetRequired"))
      return
    }
    if (!formTrigger().trim()) {
      error.set(t("scheduled.create.timeRequired"))
      return
    }
    const triggerAt = parseLocalTrigger(formTrigger())
    if (!triggerAt) {
      error.set(t("scheduled.create.invalidTime"))
      return
    }
    if (prompts.length === 0) {
      error.set(t("scheduled.create.promptRequired"))
      return
    }
    const result = await domain.createScheduled({
      name: formName().trim(),
      projectId: formProject(),
      agentId: formAgent(),
      triggerAt,
      prompts,
    })
    if (!result.ok) {
      error.set(result.error ?? t("scheduled.create.error"))
      return
    }
    resetForm()
    formOpen.set(false)
    store.showToast(t("scheduled.create.success"), "success")
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget()
    if (!target) return
    deleteTarget.set(null)
    const result = await domain.deleteScheduled(target.id)
    if (!result.ok) store.showToast(result.error ?? t("task.deleteFailed"), "error")
  }

  async function resetJob(job: ScheduledJob): Promise<void> {
    const result = await domain.resetScheduled(job.id)
    if (!result.ok) store.showToast(result.error ?? t("task.deleteFailed"), "error")
  }

  return (
    <Card testID="mobile-scheduled-jobs">
      <SectionHeader
        title={t("tasks.tabs.scheduled")}
        hint={t("scheduled.create.triggerFormat")}
        aside={
          <Button
            size="sm"
            variant="primary"
            testID="scheduled-create-open"
            onPress={() => {
              resetForm()
              formOpen.set(!formOpen())
            }}
          >
            {t("scheduled.create.title")}
          </Button>
        }
      />

      <If when={formOpen()}>
        <View class="gap-2 rounded-(--radius) border border-border bg-background p-3">
          <If when={!!error()}>
            <Notice tone="danger" testID="scheduled-create-error">
              {error() ?? ""}
            </Notice>
          </If>
          <TextField
            label={t("scheduled.create.name")}
            value={formName()}
            onChange={(value) => formName.set(value)}
            placeholder={t("scheduled.create.namePlaceholder")}
            testID="scheduled-name"
          />
          <SelectField
            label={t("scheduled.create.project")}
            value={formProject()}
            options={[
              { value: "", label: t("scheduled.create.projectPlaceholder") },
              ...projects().map((project) => ({ value: project.id, label: project.name })),
            ]}
            onChange={(value) => {
              formProject.set(value)
              formAgent.set("")
            }}
            testID="scheduled-project"
          />
          <SelectField
            label={t("scheduled.create.agent")}
            value={formAgent()}
            disabled={!formProject()}
            options={[
              { value: "", label: t("scheduled.create.agentPlaceholder") },
              ...agents().map((agent) => ({ value: agent.id, label: agent.displayName })),
            ]}
            onChange={(value) => formAgent.set(value)}
            testID="scheduled-agent"
          />
          <TextField
            label={t("scheduled.create.triggerAt")}
            value={formTrigger()}
            onChange={(value) => formTrigger.set(value)}
            placeholder={t("scheduled.create.triggerAtPlaceholder")}
            hint={t("scheduled.create.triggerFormat")}
            testID="scheduled-trigger"
          />
          <TextField
            label={t("scheduled.create.prompts")}
            value={formPrompts()}
            onChange={(value) => formPrompts.set(value)}
            placeholder={t("scheduled.create.promptPlaceholder")}
            hint={t("scheduled.create.addPrompt")}
            multiline
            testID="scheduled-prompts"
          />
          <View class="flex-row items-center justify-end gap-2">
            <Button
              size="md"
              variant="secondary"
              testID="scheduled-create-cancel"
              onPress={() => {
                resetForm()
                formOpen.set(false)
              }}
            >
              {t("scheduled.create.cancel")}
            </Button>
            <Button
              size="md"
              variant="primary"
              testID="scheduled-create-submit"
              onPress={() => void submit()}
            >
              {t("scheduled.create.submit")}
            </Button>
          </View>
        </View>
      </If>

      <If when={domain.scheduled().length === 0}>
        <EmptyState title={t("scheduled.empty")} testID="scheduled-empty" />
      </If>

      <Each of={domain.scheduled()} key={(job) => job.id}>
        {(job) => (
          <View
            testID={`scheduled-row-${job().id}`}
            class="gap-1 border-b border-border py-3 last:border-b-0"
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="min-w-0 flex-1 text-sm text-foreground">
                {job().name || t("scheduled.defaultName")}
              </Text>
              <Tag tone={STATUS_TONE[job().status] ?? "muted"}>
                {t(`scheduled.status.${job().status}`)}
              </Tag>
            </View>
            <Text class="text-xs text-muted-foreground">
              {t("scheduled.field.target")}: {job().project_id} / {job().agent_id}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("scheduled.field.triggerAt")}: {formatLocalTrigger(job().trigger_at)}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("scheduled.field.prompts")}: {domain.taskPrompts(job().prompts).length}
            </Text>
            <If when={!!job().error}>
              <Notice tone="danger">{job().error ?? ""}</Notice>
            </If>
            <View class="flex-row flex-wrap items-center justify-end gap-2">
              <If when={job().status === "missed" || job().status === "failed"}>
                <Button
                  size="sm"
                  variant="ghost"
                  testID={`scheduled-reset-${job().id}`}
                  onPress={() => void resetJob(job())}
                >
                  {t("scheduled.reset")}
                </Button>
              </If>
              <Button
                size="sm"
                variant="danger"
                testID={`scheduled-delete-${job().id}`}
                onPress={() => deleteTarget.set(job())}
              >
                {t("scheduled.delete")}
              </Button>
            </View>
          </View>
        )}
      </Each>

      <If when={!!deleteTarget()}>
        <ConfirmDialog
          title={t("scheduled.deleteTitle")}
          body={t("scheduled.deleteConfirm", { name: deleteTarget()?.name ?? "" })}
          cancelLabel={t("scheduled.create.cancel")}
          confirmLabel={t("scheduled.delete")}
          onClose={() => deleteTarget.set(null)}
          onConfirm={() => void confirmDelete()}
          testID="scheduled-delete-confirm"
        />
      </If>
    </Card>
  )
}