/**
 * Agent Hub 使用统计看板，对齐 Tauri 版式：
 * 同步水位 + 时间窗 + 立即扫描 → 授权 / 降级提示 → KPI 六卡 → 指标选择
 * → 趋势主图（单指标 / 构成堆叠 / 数据表）→ 节奏热力图 + CLI 占比环
 * → 项目 / 模型排行 → 数据清空。
 *
 * 空数据与失败给出明确空态，不渲染伪造曲线；图表用 NSH Plot / Canvas
 * 或语义 token 自绘，不引入第三方图表库。
 */
import { Canvas, signal, Text, token, View } from "nsh";
import { Area, Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import type { BedcodeStore } from "../../store";
import { Button, Card, ConfirmDialog, Notice, SectionHeader, Segmented, Tag } from "../../ui";
import { formatDuration, formatTokens } from "../store";
import type { CliStatRow, DayStatRow, HourCell, MeasureRow, StatsMetric } from "../types";

/** 时间窗（0 = 全部），顺序对齐 Tauri 的分段：7d → 30d → 90d → 全部 */
const WINDOWS = [7, 30, 90, 0] as const;

/** 全局指标选择（趋势 / 环形 / 排行共用） */
const METRICS: Array<{ value: StatsMetric; labelKey: string }> = [
  { value: "tokens", labelKey: "hub.st.metric.tokens" },
  { value: "sessions", labelKey: "hub.st.metric.sessions" },
  { value: "tokens_in", labelKey: "hub.st.metric.tokens_in" },
  { value: "tokens_out", labelKey: "hub.st.metric.tokens_out" },
  { value: "tokens_cache_read", labelKey: "hub.st.metric.tokens_cache_read" },
  { value: "tokens_cache_write", labelKey: "hub.st.metric.tokens_cache_write" },
  { value: "tokens_reasoning", labelKey: "hub.st.metric.tokens_reasoning" },
  { value: "duration_ms", labelKey: "hub.st.metric.duration_ms" },
  { value: "cost_total", labelKey: "hub.st.metric.cost_total" },
];

/** 在册 CLI（顺序即身份色槽位顺序；未采集的按 0 参与占比与图例） */
const CLI_IDS = ["claude", "codex", "opencode", "pi"] as const;
type ChartToken = "chart-1" | "chart-2" | "chart-3" | "chart-4";
const CLI_COLOR: Record<(typeof CLI_IDS)[number], ChartToken> = {
  claude: "chart-1",
  codex: "chart-2",
  opencode: "chart-3",
  pi: "chart-4",
};

/** 构成堆叠的固定语义序（自下而上） */
const STACK_SERIES: Array<{ key: "tokens_in" | "tokens_out" | "tokens_cache_read" | "tokens_cache_write"; color: ChartToken }> = [
  { key: "tokens_in", color: "chart-1" },
  { key: "tokens_out", color: "chart-2" },
  { key: "tokens_cache_read", color: "chart-3" },
  { key: "tokens_cache_write", color: "chart-4" },
];

const BAR_LIMIT = 8;

/** 热力图色阶（空格 → 顶格），用 primary 透明度近似单色顺序标度 */
const HEAT_CLASS = ["bg-muted", "bg-chart-2/20", "bg-chart-2/40", "bg-chart-2/65", "bg-chart-2"];
const HOUR_TICKS = new Set([0, 6, 12, 18, 23]);

function nonNegative(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

function totalTokens(row: Partial<MeasureRow> | null | undefined): number {
  if (!row) return 0;
  return (
    nonNegative(row.tokens_in) +
    nonNegative(row.tokens_out) +
    nonNegative(row.tokens_cache_read) +
    nonNegative(row.tokens_cache_write)
  );
}

function metricValue(row: Partial<MeasureRow> | null | undefined, metric: StatsMetric): number {
  if (!row) return 0;
  switch (metric) {
    case "tokens":
      return totalTokens(row);
    case "sessions":
      return nonNegative(row.sessions);
    case "tokens_in":
      return nonNegative(row.tokens_in);
    case "tokens_out":
      return nonNegative(row.tokens_out);
    case "tokens_cache_read":
      return nonNegative(row.tokens_cache_read);
    case "tokens_cache_write":
      return nonNegative(row.tokens_cache_write);
    case "tokens_reasoning":
      return nonNegative(row.tokens_reasoning);
    case "duration_ms":
      return nonNegative(row.duration_ms);
    case "cost_total":
      return row.cost_total ?? 0;
    default:
      return 0;
  }
}

function formatCost(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `$${value.toFixed(2)}`;
}

function formatPercent(ratio: number | null | undefined): string {
  if (ratio == null || !Number.isFinite(ratio)) return "—";
  return `${Math.round(ratio * 100)}%`;
}

function fmtMetric(value: number, metric: StatsMetric): string {
  if (metric === "cost_total") return formatCost(value);
  if (metric === "duration_ms") return formatDuration(value);
  if (metric === "sessions") return String(Math.round(value));
  return formatTokens(value);
}

function formatAxisTick(value: number): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  if (value !== Math.round(value)) return String(value).replace(/\.0(?=$)/, "");
  return formatTokens(value).replace(/\.0(?=[kMGT]|$)/, "");
}

function axisLabel(value: number, metric: StatsMetric): string {
  if (metric === "cost_total") return formatCost(value);
  if (metric === "duration_ms") return formatDuration(value);
  if (metric === "sessions") return String(Math.round(value));
  return formatAxisTick(value);
}

/** 坐标轴整齐上界（档距吸附到 1 / 2 / 2.5 / 5 / 10 梯队），保证非负且留呼吸空间 */
const NICE_MANTISSAS = [1, 2, 2.5, 5, 10];
function axisTop(max: number, count = 3): number {
  if (!Number.isFinite(max) || max <= 0) return 1;
  const exp = Math.floor(Math.log10(max));
  const base = 10 ** exp;
  let niceTop = 10 * base;
  for (const m of NICE_MANTISSAS) {
    const cand = m * base;
    if (cand >= max - 1e-9) {
      niceTop = cand;
      break;
    }
  }
  const rough = niceTop / count;
  const stepExp = Math.floor(Math.log10(rough));
  const stepBase = 10 ** stepExp;
  let step = 10 * stepBase;
  for (const m of NICE_MANTISSAS) {
    const cand = m * stepBase;
    if (cand >= rough - 1e-9) {
      step = cand;
      break;
    }
  }
  return step * count;
}

function cacheHitRate(row: Partial<MeasureRow> | null | undefined): number | null {
  if (!row) return null;
  const denom =
    nonNegative(row.tokens_in) + nonNegative(row.tokens_cache_read) + nonNegative(row.tokens_cache_write);
  if (denom <= 0) return null;
  return nonNegative(row.tokens_cache_read) / denom;
}

function abbreviateProject(project: string | null | undefined, home: string): string {
  if (!project) return "—";
  if (home && (project === home || project.startsWith(`${home}/`))) {
    return `~${project.slice(home.length)}`;
  }
  return project;
}

function fmtRange(ts: number | null): string {
  if (!ts) return "";
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function emptyCliRow(adapter: string): CliStatRow {
  return {
    adapter,
    sessions: 0,
    tokens_in: 0,
    tokens_out: 0,
    tokens_cache_read: 0,
    tokens_cache_write: 0,
    tokens_reasoning: 0,
    duration_ms: 0,
    cost_total: null,
    last_at: null,
  };
}

const SCAN_ERROR_KEYS: Record<string, string> = {
  "scan-timeout": "hub.lg.sources.scanTimeout",
  "scan-output-unreadable": "hub.lg.sources.scanUnreadable",
  "scan-interrupted": "hub.lg.sources.scanInterrupted",
  "scan-failed": "hub.lg.sources.scanFailed",
};

export function StatsTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const clearOpen = signal(false);
  const clearError = signal<string | null>(null);
  const metric = signal<StatsMetric>("tokens");
  const trendMode = signal<"total" | "stack">("total");
  const tableMode = signal(false);
  const hoverIndex = signal<number | null>(null);

  const stats = () => agentsMeta.usageStats();
  const state = () => agentsMeta.usage();
  const total = () => stats()?.total ?? null;
  const hasData = () => (total()?.sessions ?? 0) > 0;
  const days = () => agentsMeta.statsDays();
  const syncing = () => state()?.status === "syncing" || agentsMeta.usageScanning();
  const authRequired = () => state()?.status === "auth-required";
  const emptyWindow = () => !!stats() && !hasData() && days() > 0;

  const parsedTotal = () =>
    Object.values(state()?.adapters ?? {}).reduce((sum, adapter) => sum + (adapter?.parsed ?? 0), 0);

  const degradedRows = () =>
    Object.entries(state()?.adapters ?? {}).filter(([, adapter]) => !!adapter?.error);

  const scanError = () => {
    const current = state();
    if (!current || current.status !== "error" || !current.error) return "";
    return store.t(SCAN_ERROR_KEYS[current.error] ?? "hub.lg.sources.scanFailed");
  };

  const avgTokensPerSession = () => {
    const t = total();
    return t && t.sessions > 0 ? totalTokens(t) / t.sessions : 0;
  };
  const avgDurationPerSession = () => {
    const t = total();
    return t && t.sessions > 0 ? t.duration_ms / t.sessions : 0;
  };
  const avgCostPerSession = () => {
    const t = total();
    return t && t.sessions > 0 && t.cost_total != null ? t.cost_total / t.sessions : null;
  };
  const rangeText = () => {
    const t = total();
    if (!t?.first_at || !t?.last_at) return store.t("hub.st.kpi.noRange");
    return store.t("hub.st.kpi.range", { from: fmtRange(t.first_at), to: fmtRange(t.last_at) });
  };

  const cliRows = (): CliStatRow[] => {
    const rows = stats()?.byCli ?? [];
    return CLI_IDS.map((id) => rows.find((row) => row.adapter === id) ?? emptyCliRow(id));
  };
  const activeCliCount = () => cliRows().filter((row) => row.sessions > 0).length;

  const dayRows = () => stats()?.byDay ?? [];
  const trendPlotRows = () =>
    dayRows().map((row) => ({ day: row.day, value: metricValue(row, metric()) }));

  const trendValues = (): number[] => {
    const rows = dayRows();
    if (trendMode() === "stack") return rows.map((row) => totalTokens(row));
    return rows.map((row) => metricValue(row, metric()));
  };
  const trendEmpty = () => {
    const values = trendValues();
    return values.length === 0 || values.every((value) => value === 0);
  };
  const trendMax = () => Math.max(0, ...trendValues());
  const trendTop = () => axisTop(trendMax(), 3);

  const stackRows = () => {
    return dayRows().map((row) => {
      const base: Record<string, number | string> = { day: row.day, total: totalTokens(row) };
      let low = 0;
      for (const series of STACK_SERIES) {
        const value = row[series.key] ?? 0;
        base[`${series.key}_low`] = low;
        base[`${series.key}_high`] = low + value;
        low += value;
      }
      return base;
    });
  };

  const hoveredRow = (): DayStatRow | null => {
    const index = hoverIndex();
    if (index == null) return null;
    return dayRows()[index] ?? null;
  };
  const hoveredValue = (): number => {
    const index = hoverIndex();
    if (index == null) return 0;
    return trendValues()[index] ?? 0;
  };

  const donutSlices = () =>
    cliRows().map((row) => ({
      key: row.adapter,
      label: row.adapter,
      value: metricValue(row, metric()),
      color: CLI_COLOR[row.adapter as (typeof CLI_IDS)[number]] ?? "chart-1",
    }));

  const cliTotal = () => donutSlices().reduce((sum, slice) => sum + slice.value, 0);

  const projectRows = () =>
    (stats()?.byProject ?? []).slice(0, BAR_LIMIT).map((row, index) => ({
      key: `p-${index}-${row.project ?? "none"}`,
      label: row.project ? abbreviateProject(row.project, state()?.home ?? "") : store.t("hub.st.noProject"),
      sub: `${store.t("hub.st.metric.sessions")} ${row.sessions}`,
      value: metricValue(row, metric()),
      valueText: fmtMetric(metricValue(row, metric()), metric()),
    }));
  const projectRest = () => Math.max(0, (stats()?.byProject ?? []).length - BAR_LIMIT);

  const modelRows = () =>
    (stats()?.byModel ?? []).slice(0, BAR_LIMIT).map((row, index) => ({
      key: `m-${index}-${row.model}`,
      label: row.model,
      sub: store.t("hub.st.modelMessages", { n: row.messages }),
      value: metricValue(row, metric()),
      valueText: fmtMetric(metricValue(row, metric()), metric()),
    }));
  const modelRest = () => Math.max(0, (stats()?.byModel ?? []).length - BAR_LIMIT);

  async function clearData(): Promise<void> {
    clearError.set(null);
    const result = await agentsMeta.clearUsageData();
    if (!result.ok) {
      clearError.set(store.t("hub.st.clearDataFailed"));
      return;
    }
    clearOpen.set(false);
    store.showToast(store.t("hub.st.clearDataDone"), "success");
  }

  return (
    <View testID="panel-stats" class="gap-3">
      <View class="flex-row flex-wrap items-center gap-2" testID="stats-head">
        <Tag tone={syncing() ? "muted" : "ok"} testID="stats-synced-tag">
          {syncing()
            ? store.t("hub.st.syncing")
            : store.t("hub.st.syncedTag", { n: parsedTotal() })}
        </Tag>
        <Segmented
          value={String(days())}
          items={WINDOWS.map((window) => ({
            value: String(window),
            label: store.t(`hub.st.range.${window}`),
            testID: `stats-window-${window}`,
          }))}
          onChange={(value) => void agentsMeta.setStatsDays(Number(value) as 0 | 7 | 30 | 90)}
          accessibilityLabel={store.t("hub.st.range")}
          testID="stats-windows"
        />
        <View class="flex-1" style={{ minWidth: 8 }} />
        <Button
          size="sm"
          variant="ghost"
          testID="stats-scan"
          disabled={syncing() || authRequired()}
          onPress={() => void agentsMeta.scanUsage()}
        >
          {syncing() ? store.t("hub.st.scanning") : store.t("hub.st.scanNow")}
        </Button>
      </View>

      <If when={authRequired()}>
        <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-warning/40 bg-warning-light px-3 py-2" testID="stats-auth-banner">
          <Text class="min-w-0 flex-1 text-xs leading-5 text-warning-ink">
            {store.t("hub.auth.banner")}
          </Text>
          <Button size="sm" variant="ghost" testID="stats-auth" onPress={() => void agentsMeta.scanUsage()}>
            {store.t("hub.auth.action")}
          </Button>
        </View>
      </If>

      <If when={degradedRows().length > 0}>
        <Notice tone="info" testID="usage-degraded">
          {`${store.t("hub.st.degraded")}：${degradedRows()
            .map(([adapter, stat]) => `${adapter} ${store.t(`hub.st.degraded.${stat.error ?? "query-failed"}`)}`)
            .join("；")}`}
        </Notice>
      </If>

      <If when={!!scanError()}>
        <Notice tone="danger" testID="stats-scan-error">{scanError()}</Notice>
      </If>

      <If when={!!clearError()}>
        <Notice tone="danger">{clearError() ?? ""}</Notice>
      </If>

      <If when={agentsMeta.statsLoading()}>
        <Text class="text-xs text-muted-foreground">{store.t("hub.stats.loading")}</Text>
      </If>

      <If when={hasData()}>
        <View class="flex-row flex-wrap gap-2" testID="stats-kpi-row">
          <Metric
            label={store.t("hub.st.kpi.sessions")}
            value={String(total()?.sessions ?? 0)}
            sub={store.t("hub.st.kpi.sessionsSub", {
              days: total()?.active_days ?? 0,
              avg: formatTokens(avgTokensPerSession()),
            })}
          />
          <Metric
            label={store.t("hub.st.kpi.tokens")}
            value={formatTokens(totalTokens(total()))}
            sub={store.t("hub.st.kpi.tokensSub", {
              in: formatTokens(total()?.tokens_in ?? 0),
              out: formatTokens(total()?.tokens_out ?? 0),
            })}
          />
          <Metric
            label={store.t("hub.st.kpi.cache")}
            value={formatPercent(cacheHitRate(total()))}
            sub={store.t("hub.st.kpi.cacheSub", {
              r: formatTokens(total()?.tokens_cache_read ?? 0),
              w: formatTokens(total()?.tokens_cache_write ?? 0),
            })}
          />
          <Metric
            label={store.t("hub.st.kpi.duration")}
            value={formatDuration(total()?.duration_ms ?? 0)}
            sub={store.t("hub.st.kpi.durationSub", { avg: formatDuration(avgDurationPerSession()) })}
          />
          <Metric
            label={store.t("hub.st.kpi.cost")}
            value={formatCost(total()?.cost_total)}
            sub={
              avgCostPerSession() == null
                ? store.t("hub.st.kpi.costNone")
                : store.t("hub.st.kpi.costSub", { avg: formatCost(avgCostPerSession()) })
            }
          />
          <Metric
            label={store.t("hub.st.kpi.coverage")}
            value={store.t("hub.st.kpi.coverageVal", { clis: activeCliCount() })}
            sub={store.t("hub.st.kpi.coverageSub", {
              projects: total()?.projects ?? 0,
              models: total()?.models ?? 0,
            })}
            foot={rangeText()}
          />
        </View>
      </If>

      <If when={emptyWindow()}>
        <View
          class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-border bg-card p-4"
          testID="stats-empty-window"
        >
          <Text class="min-w-0 flex-1 text-sm text-muted-foreground">
            {store.t("hub.st.emptyWindow", { range: store.t(`hub.st.range.${days()}`) })}
          </Text>
          <Button
            size="sm"
            variant="ghost"
            testID="stats-empty-window-all"
            onPress={() => void agentsMeta.setStatsDays(0)}
          >
            {store.t("hub.st.range.0")}
          </Button>
        </View>
      </If>

      <If when={!hasData() && !emptyWindow()}>
        <View class="items-center rounded-(--radius) border border-dashed border-border bg-background p-5" testID="stats-empty">
          <Text class="text-center text-xs text-muted-foreground">{store.t("hub.st.empty")}</Text>
        </View>
      </If>

      <Segmented
        value={metric()}
        items={METRICS.map((item) => ({
          value: item.value,
          label: store.t(item.labelKey),
          testID: `metric-${item.value}`,
        }))}
        onChange={(value) => metric.set(value as StatsMetric)}
        accessibilityLabel={store.t("hub.st.metricLabel")}
        testID="stats-metrics"
      />

      <Card testID="stats-trend-card">
        <SectionHeader
          title={store.t("hub.st.trend.title")}
          aside={
            <View class="flex-row flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant={trendMode() === "total" ? "primary" : "ghost"}
                selected={trendMode() === "total"}
                testID="trend-mode-total"
                onPress={() => trendMode.set("total")}
              >
                {store.t("hub.st.trend.mode.total")}
              </Button>
              <Button
                size="sm"
                variant={trendMode() === "stack" ? "primary" : "ghost"}
                selected={trendMode() === "stack"}
                testID="trend-mode-stack"
                onPress={() => trendMode.set("stack")}
              >
                {store.t("hub.st.trend.mode.stack")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                testID="trend-table-toggle"
                onPress={() => tableMode.set(!tableMode())}
              >
                {tableMode() ? store.t("hub.st.trend.chart") : store.t("hub.st.trend.table")}
              </Button>
            </View>
          }
        />

        <If when={trendEmpty()}>
          <EmptyLine text={store.t("hub.st.trend.empty")} testID="stats-trend-empty" />
        </If>

        <If when={!trendEmpty() && tableMode()}>
          <View class="w-full overflow-hidden rounded-(--radius) border border-border" testID="stats-trend-table">
            <View class="flex-row items-center gap-2 border-b border-border bg-muted px-2 py-1.5">
              <Text class="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
                {store.t("hub.st.trend.col.day")}
              </Text>
              <Text class="w-24 text-right text-xs font-medium text-muted-foreground">
                {store.t(`hub.st.metric.${metric()}`)}
              </Text>
              <Text class="w-16 text-right text-xs font-medium text-muted-foreground">
                {store.t("hub.st.metric.sessions")}
              </Text>
            </View>
            <Each of={dayRows()} key={(row) => row.day}>
              {(row) => (
                <View class="flex-row items-center gap-2 border-b border-border px-2 py-1 last:border-b-0">
                  <Text class="min-w-0 flex-1 text-xs tabular-nums text-foreground">{row().day}</Text>
                  <Text class="w-24 text-right text-xs tabular-nums text-foreground">
                    {fmtMetric(metricValue(row(), metric()), metric())}
                  </Text>
                  <Text class="w-16 text-right text-xs tabular-nums text-foreground">
                    {row().sessions}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </If>

        <If when={!trendEmpty() && !tableMode()}>
          <View class="h-64 w-full pl-14 pr-1 pb-6" testID="stats-trend">
            <If when={trendMode() === "total"}>
              <Plot
                class="h-full w-full"
                testID="stats-trend-plot"
                data={trendPlotRows()}
                x="day"
                y="value"
                xScale={{ type: "point" }}
                yScale={{ type: "linear", domain: [0, trendTop()] }}
                motion={{ appear: { duration: 240 } }}
                crossLineClass="w-px bg-border"
                dotClass="h-2 w-2 rounded-full bg-chart-1"
                accessibilityLabel={store.t("hub.st.trend.title")}
                accessibilityValue={
                  hoveredRow()
                    ? {
                        text: `${hoveredRow()?.day ?? ""} ${store.t(`hub.st.metric.${metric()}`)} ${fmtMetric(
                          hoveredValue(),
                          metric(),
                        )}`,
                      }
                    : null
                }
                onHoverChange={(event) => hoverIndex.set(event.index)}
                tooltipContent={
                  <View
                    testID="stats-trend-tooltip"
                    class={`gap-1 rounded-(--radius) border border-border bg-popover px-2.5 py-1.5 shadow-md ${
                      hoveredRow() ? "" : "hidden"
                    }`}
                  >
                    <Text class="text-xs font-semibold tabular-nums text-popover-foreground">
                      {hoveredRow()?.day ?? ""}
                    </Text>
                    <Text class="text-xs tabular-nums text-popover-foreground">
                      {`${store.t(`hub.st.metric.${metric()}`)} ${fmtMetric(hoveredValue(), metric())}`}
                    </Text>
                    <If when={!!hoveredRow()}>
                      <Text class="text-xs tabular-nums text-muted-foreground">
                        {`${store.t("hub.st.metric.sessions")} ${hoveredRow()?.sessions ?? 0} · ${store.t(
                          "hub.st.metric.duration_ms",
                        )} ${formatDuration(hoveredRow()?.duration_ms ?? 0)}`}
                      </Text>
                    </If>
                  </View>
                }
              >
                <Grid class="stroke-border" />
                <Area class="fill-chart-1/15" curve="linear" hoverDotClass="hidden" />
                <Line class="stroke-chart-1 stroke-2" curve="linear" dot={false} />
                <PlotAxis
                  placement="bottom"
                  ticks={6}
                  format={(value) => dayRows()[Math.round(value)]?.day.slice(5) ?? ""}
                  labelClass="text-muted-foreground"
                />
                <PlotAxis
                  placement="left"
                  ticks={3}
                  format={(value) => axisLabel(value, metric())}
                  labelClass="text-muted-foreground"
                />
              </Plot>
            </If>
            <If when={trendMode() === "stack"}>
              <Plot
                class="h-full w-full"
                testID="stats-trend-plot"
                data={stackRows()}
                x="day"
                y="total"
                xScale={{ type: "point" }}
                yScale={{ type: "linear", domain: [0, trendTop()] }}
                motion={{ appear: { duration: 240 } }}
                crossLineClass="w-px bg-border"
                accessibilityLabel={store.t("hub.st.trend.title")}
                accessibilityValue={
                  hoveredRow()
                    ? {
                        text: `${hoveredRow()?.day ?? ""} ${store.t("hub.st.metric.tokens")} ${formatTokens(
                          hoveredValue(),
                        )}`,
                      }
                    : null
                }
                onHoverChange={(event) => hoverIndex.set(event.index)}
                tooltipContent={
                  <View
                    testID="stats-trend-tooltip"
                    class={`gap-1 rounded-(--radius) border border-border bg-popover px-2.5 py-1.5 shadow-md ${
                      hoveredRow() ? "" : "hidden"
                    }`}
                  >
                    <Text class="text-xs font-semibold tabular-nums text-popover-foreground">
                      {hoveredRow()?.day ?? ""}
                    </Text>
                    <Text class="text-xs tabular-nums text-popover-foreground">
                      {`${store.t("hub.st.metric.tokens")} ${formatTokens(hoveredValue())}`}
                    </Text>
                    <If when={!!hoveredRow()}>
                      <Text class="text-xs tabular-nums text-muted-foreground">
                        {`${store.t("hub.st.metric.sessions")} ${hoveredRow()?.sessions ?? 0} · ${store.t(
                          "hub.st.metric.duration_ms",
                        )} ${formatDuration(hoveredRow()?.duration_ms ?? 0)}`}
                      </Text>
                    </If>
                  </View>
                }
              >
                <Grid class="stroke-border" />
                <Area y1="tokens_in_high" y0="tokens_in_low" curve="linear" class="fill-chart-1" />
                <Area y1="tokens_out_high" y0="tokens_out_low" curve="linear" class="fill-chart-2" />
                <Area
                  y1="tokens_cache_read_high"
                  y0="tokens_cache_read_low"
                  curve="linear"
                  class="fill-chart-3"
                />
                <Area
                  y1="tokens_cache_write_high"
                  y0="tokens_cache_write_low"
                  curve="linear"
                  class="fill-chart-4"
                />
                <PlotAxis
                  placement="bottom"
                  ticks={6}
                  format={(value) => dayRows()[Math.round(value)]?.day.slice(5) ?? ""}
                  labelClass="text-muted-foreground"
                />
                <PlotAxis
                  placement="left"
                  ticks={3}
                  format={(value) => axisLabel(value, "tokens")}
                  labelClass="text-muted-foreground"
                />
              </Plot>
            </If>
          </View>
        </If>

        <If when={!trendEmpty()}>
          <View class="flex-row flex-wrap items-center gap-3">
            <If when={trendMode() === "stack"}>
              <Each of={STACK_SERIES} key={(series) => series.key}>
                {(series) => (
                  <View class="flex-row items-center gap-1.5">
                    <View
                      class="h-2.5 w-2.5 rounded-sm"
                      style={{ backgroundColor: token(series().color) }}
                    />
                    <Text class="text-xs text-muted-foreground">
                      {store.t(`hub.st.metric.${series().key}`)}
                    </Text>
                  </View>
                )}
              </Each>
            </If>
            <If when={trendMode() === "total"}>
              <View class="flex-row items-center gap-1.5">
                <View class="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: token("chart-1") }} />
                <Text class="text-xs text-muted-foreground">
                  {store.t(`hub.st.metric.${metric()}`)}
                </Text>
              </View>
            </If>
          </View>
        </If>
      </Card>

      <View class="flex-row flex-wrap gap-3" testID="stats-heat-donut">
        <View class="min-w-72 flex-1">
          <Card>
            <SectionHeader title={store.t("hub.st.heat.title")} hint={store.t("hub.st.heat.sub")} />
            <Heatmap store={store} cells={stats()?.byHour ?? []} />
          </Card>
        </View>
        <View class="min-w-64 flex-1">
          <Card>
            <SectionHeader
              title={store.t("hub.st.donut.title")}
              hint={store.t("hub.st.donut.sub", { dim: store.t(`hub.st.metric.${metric()}`) })}
            />
            <Donut
              store={store}
              slices={donutSlices()}
              centerValue={fmtMetric(metricValue(total(), metric()), metric())}
              centerLabel={store.t(`hub.st.metric.${metric()}`)}
            />
          </Card>
        </View>
      </View>

      <View class="flex-row flex-wrap gap-3">
        <View class="min-w-72 flex-1">
          <Card>
            <SectionHeader title={store.t("hub.st.bars.projects")} />
            <Bars store={store} rows={projectRows()} emptyText={store.t("hub.st.bars.empty")} />
            <If when={projectRest() > 0}>
              <Text class="text-xs text-muted-foreground">
                {store.t("hub.st.bars.more", { n: projectRest() })}
              </Text>
            </If>
          </Card>
        </View>
        <View class="min-w-72 flex-1">
          <Card>
            <SectionHeader title={store.t("hub.st.bars.models")} />
            <Bars store={store} rows={modelRows()} emptyText={store.t("hub.st.bars.empty")} />
            <If when={modelRest() > 0}>
              <Text class="text-xs text-muted-foreground">
                {store.t("hub.st.bars.more", { n: modelRest() })}
              </Text>
            </If>
          </Card>
        </View>
      </View>

      <Card testID="stats-clear-card">
        <View class="flex-row flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" testID="stats-clear" onPress={() => clearOpen.set(true)}>
            {store.t("hub.st.clearData")}
          </Button>
        </View>
      </Card>

      <If when={clearOpen()}>
        <ConfirmDialog
          title={store.t("hub.st.clearData")}
          body={store.t("hub.st.clearDataAsk")}
          cancelLabel={store.t("hub.st.clearDataCancel")}
          confirmLabel={store.t("hub.st.clearDataConfirm")}
          busy={agentsMeta.usageClearing()}
          onClose={() => clearOpen.set(false)}
          onConfirm={() => void clearData()}
          testID="stats-clear-confirm"
        />
      </If>
    </View>
  );
}

function EmptyLine(props: { text: string; testID?: string }) {
  return (
    <View class="items-center rounded-(--radius) border border-dashed border-border bg-background p-5" testID={props.testID}>
      <Text class="text-center text-xs text-muted-foreground">{props.text}</Text>
    </View>
  );
}

function Metric(props: { label: string; value: string; sub?: string; foot?: string }) {
  return (
    <View class="min-w-32 flex-1 gap-0.5 rounded-(--radius) border border-border bg-card px-3 py-2">
      <Text class="text-lg font-semibold tabular-nums text-foreground">{props.value}</Text>
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      {props.sub ? <Text class="text-xs text-muted-foreground">{props.sub}</Text> : null}
      {props.foot ? <Text class="text-xs text-muted-foreground/80">{props.foot}</Text> : null}
    </View>
  );
}

/** 条形排行：全部同色，名称承载分类，数值右对齐 */
function Bars(props: {
  store: BedcodeStore;
  rows: Array<{ key: string; label: string; sub?: string; value: number; valueText: string }>;
  emptyText: string;
}) {
  const ceiling = () => Math.max(1, ...props.rows.map((row) => row.value));
  const pct = (value: number) =>
    value > 0 ? Math.max(1.5, Math.min(100, (value / ceiling()) * 100)) : 0;
  return (
    <View class="gap-2" testID="stats-bars">
      <If when={props.rows.length === 0}>
        <Text class="text-xs text-muted-foreground">{props.emptyText}</Text>
      </If>
      <Each of={props.rows} key={(row) => row.key}>
        {(row) => (
          <View class="gap-1">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="min-w-0 flex-1 truncate text-xs text-foreground">{row().label}</Text>
              {row().sub ? <Text class="text-xs text-muted-foreground">{row().sub}</Text> : null}
              <Text class="text-xs tabular-nums text-foreground">{row().valueText}</Text>
            </View>
            <View class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <View class="h-full rounded-full bg-primary" style={{ width: `${pct(row().value)}%` }} />
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}

/** 节奏热力图：星期 × 小时（7×24），单色顺序标度，峰值以文字给出 */
function Heatmap(props: { store: BedcodeStore; cells: HourCell[] }) {
  const store = props.store;
  const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0];
  const STEPS = 4;

  const byKey = () => {
    const map = new Map<string, number>();
    for (const cell of props.cells) map.set(`${cell.dow}:${cell.hour}`, cell.tokens);
    return map;
  };
  const distinct = () =>
    [...new Set(props.cells.map((cell) => cell.tokens).filter((v) => v > 0))].sort((a, b) => a - b);
  const levelOf = (tokens: number): number => {
    if (tokens <= 0) return 0;
    const ranks = distinct();
    if (ranks.length === 0) return 0;
    const rank = ranks.indexOf(tokens);
    return Math.min(STEPS, Math.floor((rank / ranks.length) * STEPS) + 1);
  };
  const grid = () => {
    const map = byKey();
    return DOW_ORDER.map((dow) =>
      Array.from({ length: 24 }, (_, hour) => {
        const tokens = map.get(`${dow}:${hour}`) ?? 0;
        return { dow, hour, tokens, level: levelOf(tokens) };
      }),
    );
  };
  const totalAll = () => props.cells.reduce((sum, cell) => sum + cell.tokens, 0);
  const maxTokens = () => Math.max(0, ...props.cells.map((cell) => cell.tokens));
  const peak = () => {
    let best: { dow: number; hour: number; tokens: number } | null = null;
    for (const row of grid()) {
      for (const cell of row) {
        if (cell.tokens <= 0) continue;
        if (!best || cell.tokens > best.tokens) best = cell;
      }
    }
    return best;
  };

  const peakWhen = (): string => {
    const p = peak();
    if (!p) return store.t("hub.st.heat.noPeak");
    return store.t("hub.st.heat.peakShort", {
      day: store.t(`hub.st.heat.dow.${p.dow}`),
      hour: String(p.hour).padStart(2, "0"),
    });
  };
  const showDowLabel = (dow: number): boolean => dow === 1 || dow === 3 || dow === 5 || dow === 0;

  return (
    <View
      class="gap-2"
      testID="stats-heatmap"
      accessibilityLabel={store.t("hub.st.heat.aria", {
        peak: peakWhen(),
        total: formatTokens(totalAll()),
      })}
    >
      <If when={props.cells.length === 0}>
        <Text class="text-xs text-muted-foreground">{store.t("hub.st.heat.empty")}</Text>
      </If>
      <If when={props.cells.length > 0}>
        <View class="gap-1">
          <View class="flex-row items-center gap-2">
            <View class="w-8" />
            <View
              class="grid flex-1 gap-1"
              style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
            >
              <Each of={Array.from({ length: 24 }, (_, hour) => hour)} key={(hour) => `h-${hour}`}>
                {(hour) => (
                  <View class="items-center">
                    <If when={HOUR_TICKS.has(hour())}>
                      <Text class="text-[10px] tabular-nums text-muted-foreground">{hour()}</Text>
                    </If>
                  </View>
                )}
              </Each>
            </View>
          </View>
          <Each of={grid()} key={(row) => String(row[0].dow)}>
            {(row) => (
              <View class="flex-row items-center gap-2">
                <Text class="w-8 text-[10px] text-muted-foreground">
                  {showDowLabel(row()[0].dow)
                    ? store.t(`hub.st.heat.dow.${row()[0].dow}`)
                    : ""}
                </Text>
                <View
                  class="grid flex-1 gap-1"
                  style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
                >
                  <Each of={row()} key={(cell) => `${cell.dow}-${cell.hour}`}>
                    {(cell) => (
                      <View
                        testID={`heat-${cell().dow}-${cell().hour}`}
                        accessibilityLabel={`${store.t(`hub.st.heat.dow.${cell().dow}`)} ${String(
                          cell().hour,
                        ).padStart(2, "0")}:00 · ${formatTokens(cell().tokens)}`}
                        class={`rounded-sm ${HEAT_CLASS[cell().level] ?? "bg-muted"}`}
                        style={{ aspectRatio: 1 }}
                      />
                    )}
                  </Each>
                </View>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-1" testID="stats-heat-peak">
            <If when={!!peak()}>
              <Text class="text-xs font-semibold tabular-nums text-foreground">
                {formatTokens(peak()?.tokens ?? 0)}
              </Text>
              <Text class="text-xs text-muted-foreground">{peakWhen()}</Text>
            </If>
            <If when={!peak()}>
              <Text class="text-xs text-muted-foreground">{store.t("hub.st.heat.noPeak")}</Text>
            </If>
          </View>
          <View class="flex-row items-center gap-1">
            <Text class="text-[10px] text-muted-foreground">{store.t("hub.st.heat.legendLow")}</Text>
            <Each of={[0, 1, 2, 3, 4]} key={(level) => String(level)}>
              {(level) => (
                <View
                  class={`h-2.5 w-2.5 rounded-sm ${HEAT_CLASS[level()] ?? "bg-muted"}`}
                  style={{ aspectRatio: 1 }}
                />
              )}
            </Each>
            <Text class="text-[10px] tabular-nums text-muted-foreground">
              {formatTokens(maxTokens())}
            </Text>
          </View>
        </View>
      </If>
    </View>
  );
}

/** CLI 占比环：Canvas 描边圆弧 + 图例（名称 + 百分比；0 值只进图例） */
function Donut(props: {
  store: BedcodeStore;
  slices: Array<{ key: string; label: string; value: number; color: ChartToken }>;
  centerValue: string;
  centerLabel: string;
}) {
  const store = props.store;
  const positive = () => props.slices.filter((slice) => slice.value > 0);
  const total = () => positive().reduce((sum, slice) => sum + slice.value, 0);
  const empty = () => positive().length === 0;
  const pctText = (value: number) =>
    value > 0 ? `${Math.round((value / Math.max(1, total())) * 100)}%` : "—";

  return (
    <View class="gap-2" testID="stats-donut">
      <If when={empty()}>
        <Text class="text-xs text-muted-foreground">{store.t("hub.st.donut.empty")}</Text>
      </If>
      <If when={!empty()}>
        <View class="flex-row flex-wrap items-center gap-3">
          <View class="relative items-center justify-center" testID="stats-donut-graphic">
            <Canvas
              class="h-36 w-36"
              draw={(cx, size) => {
                const center = size.width / 2;
                const radius = Math.min(size.width, size.height) / 2 - 12;
                const stroke = 16;
                cx.clearRect(0, 0, size.width, size.height);
                const slices = positive();
                const sum = slices.reduce((acc, slice) => acc + slice.value, 0);
                if (sum <= 0) return;
                let start = -Math.PI / 2;
                for (const slice of slices) {
                  const angle = (slice.value / sum) * Math.PI * 2;
                  const gapAngle = Math.min(0.05, angle / 3);
                  cx.beginPath();
                  cx.lineWidth = stroke;
                  cx.strokeStyle = token(slice.color);
                  cx.lineCap = "butt";
                  cx.arc(center, center, radius, start + gapAngle / 2, start + angle - gapAngle / 2);
                  cx.stroke();
                  start += angle;
                }
              }}
            />
            <View class="absolute items-center justify-center">
              <Text class="text-sm font-semibold tabular-nums text-foreground">{props.centerValue}</Text>
              <Text class="text-xs text-muted-foreground">{props.centerLabel}</Text>
            </View>
          </View>
          <View class="min-w-32 flex-1 gap-1">
            <Each of={props.slices} key={(slice) => slice.key}>
              {(slice) => (
                <View class="flex-row items-center gap-2">
                  <View
                    class="h-2.5 w-2.5 rounded-sm"
                    style={{
                      backgroundColor:
                        slice().value > 0 ? token(slice().color) : token("muted"),
                    }}
                  />
                  <Text class="min-w-0 flex-1 truncate text-xs text-foreground">{slice().label}</Text>
                  <Text class="text-xs tabular-nums text-muted-foreground">{pctText(slice().value)}</Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}
