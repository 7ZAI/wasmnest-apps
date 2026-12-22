/**
 * 移动任务页 · 预设任务工具箱分区。
 *
 * 对齐 Tauri `task/components/PresetTasksTab` + `PresetTaskCard`：顶部为预设任务
 * 编辑卡（内容草稿 + 项目×Agent 目标 + 从文件引用），下方为预设任务卡片列表
 * （图标 / 正文 / 日期 / 目标 / 状态 + 执行 / 编辑 / 删除）。
 *
 * 命令边界：移动端只有 `task.preset-list` 与 `task.preset-enqueue`，没有新建 /
 * 编辑 / 删除命令，故这些动作显式提示「请在桌面端操作」，执行（入队）为真实交互。
 */
import { cleanup, signal } from "nsh"
import { Text, View } from "nsh"
import type { BedcodeStore } from "../../store"
import {
  Button,
  Card,
  EmptyState,
  FileGlyph,
  Hint,
  IconButton,
  Notice,
  OutlineGlyph,
  SectionHeader,
  SelectField,
  Tag,
  TextField,
  TrashGlyph,
} from "../../ui"
import type { TaskPreset } from "../../tasks/store"
import { MobileFileExplorer } from "../files/MobileFileExplorer"

function presetDate(iso: string): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return "--"
  const d = new Date(time)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function MobilePresetTasksTab(props: { store: BedcodeStore; sessionId: string }) {
  const store = props.store
  const domain = store.tasks
  const t = store.t

  const draft = signal("")
  const selectedProject = signal("")
  const selectedAgent = signal("")
  const notice = signal<string | null>(null)
  const fileOpen = signal(false)

  const offPreset = store.commands.on("task:preset-changed", () => void domain.loadPresets())
  cleanup(() => {
    offPreset()
  })

  const projects = () => store.projects.projects()
  const agents = () => store.projects.agents()

  function unavailable(key: string): void {
    notice.set(t(key))
    store.showToast(t(key), "info")
  }

  async function executePreset(preset: TaskPreset): Promise<void> {
    if (!props.sessionId) {
      notice.set(t("task.noSession"))
      return
    }
    await domain.enqueuePreset(preset.id)
    notice.set(t("preset.sentToTerminal"))
    store.showToast(t("preset.sentToTerminal"), "success")
  }

  return (
    <View class="gap-3">
      <Card testID="mobile-preset-toolbox">
        <SectionHeader title={t("preset.toolboxTitle")} hint={t("preset.emptyHint")} />

        <TextField
          label={t("preset.contentLabel")}
          value={draft()}
          onChange={(value) => draft.set(value)}
          placeholder={t("preset.contentPlaceholder")}
          multiline
          testID="preset-draft"
        />

        <View class="gap-2">
          <SelectField
            label={t("preset.project")}
            value={selectedProject()}
            options={[
              { value: "", label: t("preset.projectPlaceholder") },
              ...projects().map((project) => ({ value: project.id, label: project.name })),
            ]}
            onChange={(value) => {
              selectedProject.set(value)
              selectedAgent.set("")
            }}
            testID="preset-pick-project"
          />
          <SelectField
            label={t("preset.agent")}
            value={selectedAgent()}
            disabled={!selectedProject()}
            options={[
              { value: "", label: t("preset.agentPlaceholder") },
              ...agents().map((agent) => ({ value: agent.id, label: agent.displayName })),
            ]}
            onChange={(value) => selectedAgent.set(value)}
            testID="preset-pick-agent"
          />
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            size="md"
            variant="secondary"
            testID="preset-from-file"
            onPress={() => fileOpen.set(true)}
          >
            {t("preset.fromFile")}
          </Button>
          <Button size="md" variant="primary" testID="preset-add" onPress={() => unavailable("preset.addUnavailable")}>
            {t("preset.add")}
          </Button>
        </View>

        <If when={!!notice()}>
          <Notice tone="warning" testID="preset-unavailable">
            {notice() ?? ""}
          </Notice>
        </If>
        <Hint testID="preset-add-hint">{t("preset.addUnavailable")}</Hint>
      </Card>

      <If when={domain.presets().length === 0}>
        <EmptyState title={t("preset.noTasks")} hint={t("preset.emptyHint")} testID="preset-empty" />
      </If>

      <Card testID="preset-list">
        <Each of={domain.presets()} key={(preset) => preset.id}>
          {(preset) => (
            <View
              testID={`preset-card-${preset().id}`}
              class="flex-row items-center gap-2 border-b border-border py-3 last:border-b-0"
            >
              <View class="h-9 w-9 shrink-0 items-center justify-center rounded-(--radius) border border-border bg-secondary">
                <FileGlyph />
              </View>
              <View class="min-w-0 flex-1 gap-1">
                <Text class="text-sm text-foreground">{preset().prompt}</Text>
                <View class="flex-row flex-wrap items-center gap-2">
                  <Text class="text-xs text-muted-foreground">{presetDate(preset().created_at)}</Text>
                  <Text class="truncate text-xs text-muted-foreground">
                    {t("preset.targetUnbound")}
                  </Text>
                  <Tag tone="muted">{t("preset.status.unused")}</Tag>
                </View>
              </View>
              <Button
                size="sm"
                variant="primary"
                testID={`preset-execute-${preset().id}`}
                accessibilityLabel={t("preset.execute")}
                onPress={() => void executePreset(preset())}
              >
                {t("preset.execute")}
              </Button>
              <IconButton
                size="sm"
                variant="ghost"
                testID={`preset-edit-${preset().id}`}
                accessibilityLabel={t("preset.edit")}
                onPress={() => unavailable("preset.editUnavailable")}
              >
                <OutlineGlyph />
              </IconButton>
              <IconButton
                size="sm"
                variant="danger"
                testID={`preset-delete-${preset().id}`}
                accessibilityLabel={t("preset.delete")}
                onPress={() => unavailable("preset.deleteUnavailable")}
              >
                <TrashGlyph />
              </IconButton>
            </View>
          )}
        </Each>
      </Card>

      <If when={fileOpen()}>
        <MobileFileExplorer
          store={store}
          sessionId={props.sessionId}
          onClose={() => fileOpen.set(false)}
        />
      </If>
    </View>
  )
}