/**
 * 移动任务页（`/tasks` 路由，移动形态）。
 *
 * 对齐 Tauri `task/components/AutoTaskToolboxView` 的页签容器，并按任务域四分区
 * 组织：自动任务（队列）/ 预设任务工具箱 / 定时任务 / 任务记录。首屏自动选中
 * 最早一个活跃运行并把 `store.tasks` 会话切过去（与旧移动任务页一致）。
 */
import { cleanup, signal } from "nsh"
import { View } from "nsh"
import type { BedcodeStore } from "../../store"
import { Tabs } from "../../ui"
import { MobileAutoTaskPanel } from "./MobileAutoTaskPanel"
import { MobilePresetTasksTab } from "./MobilePresetTasksTab"
import { MobileScheduledJobsTab } from "./MobileScheduledJobsTab"
import { MobileTaskHistoryTab } from "./MobileTaskHistoryTab"

type TaskTab = "auto" | "preset" | "scheduled" | "history"

export function MobileTasksPage(props: { store: BedcodeStore }) {
  const store = props.store
  const domain = store.tasks
  const t = store.t

  const tab = signal<TaskTab>("auto")
  const selectedSession = signal("")

  const offHistory = store.commands.on("task:history-changed", () => void domain.loadHistory())
  const offScheduled = store.commands.on("task:scheduled-changed", () => void domain.loadScheduled())
  cleanup(() => {
    offHistory()
    offScheduled()
  })

  queueMicrotask(async () => {
    await store.projects.loadRuns()
    await Promise.all([
      store.projects.loadProjects(),
      store.projects.loadAgents(),
      domain.loadPresets(),
      domain.loadScheduled(),
    ])
    const first = store.projects.runs().find((run) => run.active)
    if (first) {
      selectedSession.set(first.id)
      await domain.loadAll(first.id)
    } else {
      await domain.loadHistory("")
    }
  })

  async function selectSession(id: string): Promise<void> {
    selectedSession.set(id)
    await domain.loadAll(id)
  }

  return (
    <View testID="bedcode-tasks" class="gap-3">
      <Tabs
        value={tab()}
        items={[
          { value: "auto", label: t("task.tabsCurrent"), testID: "tasks-tab-auto" },
          { value: "preset", label: t("tasks.tabs.preset"), testID: "tasks-tab-preset" },
          { value: "scheduled", label: t("tasks.tabs.scheduled"), testID: "tasks-tab-scheduled" },
          { value: "history", label: t("tasks.tabs.history"), testID: "tasks-tab-history" },
        ]}
        onChange={(value) => tab.set(value as TaskTab)}
        accessibilityLabel={t("task.title")}
      />

      <If when={tab() === "auto"}>
        <MobileAutoTaskPanel
          store={store}
          sessionId={selectedSession()}
          onSelectSession={(id) => void selectSession(id)}
        />
      </If>
      <If when={tab() === "preset"}>
        <MobilePresetTasksTab store={store} sessionId={selectedSession()} />
      </If>
      <If when={tab() === "scheduled"}>
        <MobileScheduledJobsTab store={store} />
      </If>
      <If when={tab() === "history"}>
        <MobileTaskHistoryTab store={store} />
      </If>
    </View>
  )
}