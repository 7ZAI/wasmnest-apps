/**
 * Agent Hub 使用统计：时间窗汇总、按日趋势（NSH Plot）与按 CLI / 模型 / 项目排行。
 * 空数据与拉取失败给出明确空态，不渲染伪造曲线。
 */
import { Text, View } from "nsh";
import { Plot, Line, PlotAxis, Grid } from "nsh/base/plot";
import type { BedcodeStore } from "../../store";
import { Button, Card, ConfirmDialog, EmptyState, Notice, SectionHeader, Segmented, Tag } from "../../ui";
import { formatDuration, formatTokens, usageSummary } from "../store";
import { signal } from "nsh";

const WINDOWS = [
  { value: "0", label: "all", testID: "stats-window-0" },
  { value: "7", label: "7d", testID: "stats-window-7" },
  { value: "30", label: "30d", testID: "stats-window-30" },
  { value: "90", label: "90d", testID: "stats-window-90" },
];

export function StatsTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const clearOpen = signal(false);
  const clearError = signal<string | null>(null);

  const stats = () => agentsMeta.usageStats();
  const summary = () => usageSummary(stats());
  const dayRows = () =>
    (stats()?.byDay ?? []).map((row) => ({ day: row.day, value: row.tokens_in + row.tokens_out }));
  const cliRows = () =>
    (stats()?.byCli ?? []).slice().sort((a, b) => b.tokens_in + b.tokens_out - (a.tokens_in + a.tokens_out));
  const modelRows = () =>
    (stats()?.byModel ?? []).slice().sort((a, b) => b.tokens_in + b.tokens_out - (a.tokens_in + a.tokens_out));
  const projectRows = () =>
    (stats()?.byProject ?? []).slice().sort((a, b) => b.tokens_in + b.tokens_out - (a.tokens_in + a.tokens_out));

  async function clearData(): Promise<void> {
    clearError.set(null);
    const result = await agentsMeta.clearUsageData();
    if (!result.ok) {
      clearError.set(store.t("hub.stats.clearFailed"));
      return;
    }
    clearOpen.set(false);
  }

  function maxOf(rows: Array<{ tokens_in: number; tokens_out: number }>): number {
    return Math.max(1, ...rows.map((row) => row.tokens_in + row.tokens_out));
  }

  return (
    <View testID="panel-stats" class="gap-3">
      <Card>
        <SectionHeader
          title={store.t("hub.stats.title")}
          aside={
            <View class="flex-row flex-wrap items-center gap-2">
              <Segmented
                value={String(agentsMeta.statsDays())}
                items={WINDOWS}
                onChange={(value) => void agentsMeta.setStatsDays(Number(value) as 0 | 7 | 30 | 90)}
                accessibilityLabel={store.t("hub.stats.window")}
              />
              <Button size="sm" variant="danger" testID="stats-clear" onPress={() => clearOpen.set(true)}>
                {store.t("hub.stats.clear")}
              </Button>
            </View>
          }
        />
        <View class="flex-row flex-wrap gap-2">
          <Metric label={store.t("hub.stats.sessions")} value={String(summary().sessions)} />
          <Metric label={store.t("hub.stats.tokens")} value={formatTokens(summary().tokens)} />
          <Metric label={store.t("hub.stats.duration")} value={formatDuration(summary().durationMs)} />
          <Metric
            label={store.t("hub.stats.cost")}
            value={summary().cost === null ? "—" : `$${(summary().cost ?? 0).toFixed(2)}`}
          />
        </View>
        <If when={agentsMeta.statsLoading()}>
          <Text class="text-xs text-muted-foreground">{store.t("hub.stats.loading")}</Text>
        </If>
        <If when={!!clearError()}>
          <Notice tone="danger">{clearError() ?? ""}</Notice>
        </If>
      </Card>

      <Card>
        <SectionHeader title={store.t("hub.stats.trend")} hint={store.t("hub.stats.trendHint")} />
        <If when={dayRows().length === 0}>
          <EmptyState title={store.t("hub.stats.empty")} hint={store.t("hub.stats.emptyHint")} />
        </If>
        <If when={dayRows().length > 0}>
          <View class="h-56" testID="stats-trend">
            <Plot
              data={dayRows()}
              x="day"
              y="value"
              xScale={{ type: "point" }}
              yScale={{ type: "linear" }}
              accessibilityLabel={store.t("hub.stats.trend")}
              motion={{ appear: { duration: 240 } }}
            >
              <Grid class="stroke-border" />
              <Line class="stroke-primary stroke-2" curve="natural" dot={false} />
              <PlotAxis placement="bottom" labelClass="text-muted-foreground" />
              <PlotAxis placement="left" labelClass="text-muted-foreground" />
            </Plot>
          </View>
        </If>
      </Card>

      <Card>
        <SectionHeader title={store.t("hub.stats.byCli")} />
        <If when={cliRows().length === 0}>
          <Text class="text-xs text-muted-foreground">{store.t("hub.stats.empty")}</Text>
        </If>
        <Each of={cliRows()} key={(row) => row.adapter}>
          {(row) => (
            <View class="gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-xs text-foreground">{row().adapter}</Text>
                <Text class="text-xs text-muted-foreground">
                  {formatTokens(row().tokens_in + row().tokens_out)} ·{" "}
                  {store.t("hub.stats.sessionCount", { count: row().sessions })}
                </Text>
              </View>
              <View class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <View
                  class="h-full rounded-full bg-primary"
                  style={{ width: `${Math.min(100, Math.round(((row().tokens_in + row().tokens_out) / maxOf(cliRows())) * 100))}%` }}
                />
              </View>
            </View>
          )}
        </Each>
      </Card>

      <Card>
        <SectionHeader title={store.t("hub.stats.byModel")} />
        <Each of={modelRows().slice(0, 10)} key={(row) => row.model}>
          {(row) => (
            <View class="flex-row items-center justify-between gap-2 border-b border-border py-1 last:border-b-0">
              <Text class="text-xs text-foreground">{row().model}</Text>
              <Text class="text-xs text-muted-foreground">
                {formatTokens(row().tokens_in + row().tokens_out)}
              </Text>
            </View>
          )}
        </Each>
        <If when={modelRows().length === 0}>
          <Text class="text-xs text-muted-foreground">{store.t("hub.stats.empty")}</Text>
        </If>
      </Card>

      <Card>
        <SectionHeader title={store.t("hub.stats.byProject")} />
        <Each of={projectRows().slice(0, 10)} key={(row) => row.project ?? "(unknown)"}>
          {(row) => (
            <View class="flex-row items-center justify-between gap-2 border-b border-border py-1 last:border-b-0">
              <Text class="text-xs text-foreground">{row().project ?? store.t("hub.stats.unknownProject")}</Text>
              <Text class="text-xs text-muted-foreground">
                {formatTokens(row().tokens_in + row().tokens_out)}
              </Text>
            </View>
          )}
        </Each>
        <If when={projectRows().length === 0}>
          <Text class="text-xs text-muted-foreground">{store.t("hub.stats.empty")}</Text>
        </If>
      </Card>

      <If when={(agentsMeta.usage()?.adapters && Object.keys(agentsMeta.usage()?.adapters ?? {}).length > 0) as boolean}>
        <Card>
          <SectionHeader title={store.t("hub.stats.adapters")} />
          <Each of={Object.entries(agentsMeta.usage()?.adapters ?? {})} key={(entry) => entry[0]}>
            {(entry) => (
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-xs text-foreground">{entry()[0]}</Text>
                <Tag tone={entry()[1].error ? "bad" : "muted"}>
                  {entry()[1].error
                    ? store.t(`hub.stats.adapter.${entry()[1].error}`)
                    : store.t("hub.stats.adapterOk", { sessions: entry()[1].sessions })}
                </Tag>
              </View>
            )}
          </Each>
        </Card>
      </If>

      <If when={clearOpen()}>
        <ConfirmDialog
          title={store.t("hub.stats.clear")}
          body={store.t("hub.stats.clearBody")}
          cancelLabel={store.t("hub.boot.cancel")}
          confirmLabel={store.t("hub.stats.clear")}
          busy={agentsMeta.usageClearing()}
          onClose={() => clearOpen.set(false)}
          onConfirm={() => void clearData()}
          testID="stats-clear-confirm"
        />
      </If>
    </View>
  );
}

function Metric(props: { label: string; value: string }) {
  return (
    <View class="min-w-32 flex-1 gap-0.5 rounded-(--radius) border border-border bg-background px-3 py-2">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text class="text-lg font-semibold tabular-nums text-foreground">{props.value}</Text>
    </View>
  );
}