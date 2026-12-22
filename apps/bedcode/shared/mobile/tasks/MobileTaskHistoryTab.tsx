/**
 * 移动任务页 · 任务记录分区。
 *
 * 对齐 Tauri `task/components/TaskHistoryTab`：状态筛选 + 任务行清单（描述 / 状态
 * 徽章 / 工作目录 / 时间·Agent·来源·token 元信息）+ 分页加载。数据来自
 * `task.history-list`（移动经 `bedcode.task-history-list`），命令返回即真源。
 */
import { signal } from "nsh"
import { Text, View } from "nsh"
import type { BedcodeStore } from "../../store"
import { Button, Card, EmptyState, SectionHeader, SelectField, Tag } from "../../ui"
import { formatTime, formatTokens } from "../../agents/store"

const STATUS_TONE: Record<string, "ok" | "warn" | "bad" | "muted" | "info"> = {
  completed: "ok",
  interrupted: "bad",
  failed: "bad",
  in_progress: "warn",
  retrying: "warn",
  pending: "muted",
}

export function MobileTaskHistoryTab(props: { store: BedcodeStore }) {
  const store = props.store
  const domain = store.tasks
  const t = store.t

  const statusFilter = signal("all")

  const filtered = () => {
    const filter = statusFilter()
    const items = domain.history()
    if (filter === "all") return items
    return items.filter((item) => item.status === filter)
  }

  const hasMore = () => domain.historyTotal() > domain.history().length

  return (
    <Card testID="mobile-task-history">
      <SectionHeader
        title={t("tasks.tabs.history")}
        aside={
          <SelectField
            value={statusFilter()}
            options={[
              { value: "all", label: t("history.statusFilter.all") },
              { value: "in_progress", label: t("history.statusFilter.in_progress") },
              { value: "retrying", label: t("history.statusFilter.retrying") },
              { value: "completed", label: t("history.statusFilter.completed") },
              { value: "interrupted", label: t("history.statusFilter.interrupted") },
              { value: "failed", label: t("history.statusFilter.failed") },
            ]}
            onChange={(value) => statusFilter.set(value)}
            size="sm"
            testID="history-status-filter"
          />
        }
      />

      <If when={filtered().length === 0}>
        <EmptyState title={t("history.empty")} testID="history-empty" />
      </If>

      <Each of={filtered()} key={(record) => record.id}>
        {(record) => (
          <View
            testID={`history-row-${record().id}`}
            class="gap-1 border-b border-border py-3 last:border-b-0"
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="min-w-0 flex-1 text-sm text-foreground">
                {record().description || t("history.noDescription")}
              </Text>
              <Tag tone={STATUS_TONE[record().status] ?? "muted"}>{record().status}</Tag>
            </View>
            <If when={!!record().working_dir}>
              <Text class="truncate text-xs text-muted-foreground">{record().working_dir ?? ""}</Text>
            </If>
            <Text class="text-xs text-muted-foreground">
              {formatTime(Date.parse(record().created_at))}
              {record().agent ? ` · ${record().agent}` : ""}
              {record().input_tokens || record().output_tokens
                ? ` · ${t("hub.stats.tokens")} ${formatTokens(
                    (record().input_tokens ?? 0) + (record().output_tokens ?? 0),
                  )}`
                : ""}
            </Text>
          </View>
        )}
      </Each>

      <If when={hasMore()}>
        <Button
          size="md"
          variant="secondary"
          testID="history-load-more"
          onPress={() => void domain.loadHistory(domain.sessionId(), domain.history().length)}
        >
          {t("history.loadMore")}
        </Button>
      </If>
    </Card>
  )
}