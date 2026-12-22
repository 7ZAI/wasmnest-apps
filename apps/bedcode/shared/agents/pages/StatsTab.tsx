/**
 * Agent Hub 使用统计看板，对齐 Tauri 版式：
 * 同步水位 + 时间窗 + 数据清空 → KPI 六卡 → 指标选择 → 趋势主图
 * → 节奏热力图 + CLI 占比环 → 项目 / 模型排行 → 适配器降级。
 *
 * 空数据与失败给出明确空态，不渲染伪造曲线；图表全部用 NSH Plot / Canvas
 * 或语义 token 自绘近似 Tauri 的 echarts 观感，不引入第三方图表库。
 */
import { Canvas, signal, Text, View } from "nsh";
import { Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import type { BedcodeStore } from "../../store";
import { Button, Card, ConfirmDialog, Notice, SectionHeader, Segmented, Tag } from "../../ui";
import { formatDuration, formatTokens } from "../store";
import type { HourCell, MeasureRow, StatsMetric } from "../types";

/** 时间窗（0 = 全部），默认与 store 的 statsDays 一致 */
const WINDOWS = [
  { value: "0", label: "all", testID: "stats-window-0" },
  { value: "7", label: "7d", testID: "stats-window-7" },
  { value: "30", label: "30d", testID: "stats-window-30" },
  { value: "90", label: "90d", testID: "stats-window-90" },
];

/** 全局指标选择（趋势 / 环形 / 排行共用） */
const METRICS: Array<{ value: StatsMetric; labelKey: string }> = [
  { value: "tokens", labelKey: "hub.st.metric.tokens" },
  { value: "sessions", labelKey: "hub.st.metric.sessions" },
  { value: "tokens_in", labelKey: "hub.st.metric.tokens_in" },
  { value: "tokens_out", labelKey: "hub.st.metric.tokens_out" },
  { value: "tokens_cache_read", labelKey: "hub.st.metric.tokens_cache_read" },
  { value: "tokens_cache_write", labelKey: "hub.st.metric.tokens_cache_write" },
  { value: "duration_ms", labelKey: "hub.st.metric.duration_ms" },
  { value: "cost_total", labelKey: "hub.st.metric.cost_total" },
];

/** 环形图色槽（与 theme chart-1.. 对应的十六进制）；Canvas 无法直接读 CSS 变量 */
const DONUT_PALETTE = ["#2563eb", "#22c55e", "#f59e0b", "#ef4444", "#8b5cf6", "#0ea5e9"];

/** 热力图色阶（空格 → 顶格），用 primary 透明度近似单色顺序标度 */
const HEAT_CLASS = ["bg-muted", "bg-primary/15", "bg-primary/35", "bg-primary/60", "bg-primary"];

function metricValue(row: Partial<MeasureRow> | null | undefined, metric: StatsMetric): number {
  if (!row) return 0;
  switch (metric) {
    case "tokens":
      return (
        (row.tokens_in ?? 0) +
        (row.tokens_out ?? 0) +
        (row.tokens_cache_read ?? 0) +
        (row.tokens_cache_write ?? 0)
      );
    case "sessions":
      return row.sessions ?? 0;
    case "tokens_in":
      return row.tokens_in ?? 0;
    case "tokens_out":
      return row.tokens_out ?? 0;
    case "tokens_cache_read":
      return row.tokens_cache_read ?? 0;
    case "tokens_cache_write":
      return row.tokens_cache_write ?? 0;
    case "tokens_reasoning":
      return row.tokens_reasoning ?? 0;
    case "duration_ms":
      return row.duration_ms ?? 0;
    case "cost_total":
      return row.cost_total ?? 0;
    default:
      return 0;
  }
}

function fmtMetric(value: number, metric: StatsMetric): string {
  if (metric === "cost_total") return `$${value.toFixed(2)}`;
  if (metric === "duration_ms") return formatDuration(value);
  if (metric === "sessions") return String(Math.round(value));
  return formatTokens(value);
}

function fmtRange(ts: number | null): string {
  if (!ts) return "";
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString();
}

export function StatsTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const clearOpen = signal(false);
  const clearError = signal<string | null>(null);
  const metric = signal<StatsMetric>("tokens");

  const stats = () => agentsMeta.usageStats();
  const total = () => stats()?.total ?? null;
  const hasData = () => (total()?.sessions ?? 0) > 0;

  const cacheHitRate = () => {
    const t = total();
    if (!t) return 0;
    const denom = t.tokens_cache_read + t.tokens_cache_write + t.tokens_in;
    return denom > 0 ? t.tokens_cache_read / denom : 0;
  };
  const avgTokensPerSession = () => {
    const t = total();
    return t && t.sessions > 0 ? metricValue(t, "tokens") / t.sessions : 0;
  };
  const avgDurationPerSession = () => {
    const t = total();
    return t && t.sessions > 0 ? t.duration_ms / t.sessions : 0;
  };
  const rangeText = () => {
    const t = total();
    if (!t?.first_at || !t?.last_at) return store.t("hub.st.kpi.noRange");
    return store.t("hub.st.kpi.range", { from: fmtRange(t.first_at), to: fmtRange(t.last_at) });
  };

  const dayRows = () =>
    (stats()?.byDay ?? []).map((row) => ({ day: row.day, value: metricValue(row, metric()) }));
  const cliRows = () => (stats()?.byCli ?? []).slice().sort((a, b) => metricValue(b, metric()) - metricValue(a, metric()));
  const projectRows = () =>
    (stats()?.byProject ?? []).slice().sort((a, b) => metricValue(b, metric()) - metricValue(a, metric()));
  const modelRows = () =>
    (stats()?.byModel ?? []).slice().sort((a, b) => metricValue(b, metric()) - metricValue(a, metric()));

  const activeCliCount = () => (stats()?.byCli ?? []).filter((c) => c.sessions > 0).length;

  async function clearData(): Promise<void> {
    clearError.set(null);
    const result = await agentsMeta.clearUsageData();
    if (!result.ok) {
      clearError.set(store.t("hub.stats.clearFailed"));
      return;
    }
    clearOpen.set(false);
  }

  const donutSlices = () =>
    cliRows()
      .filter((row) => metricValue(row, metric()) > 0)
      .map((row, index) => ({
        key: row.adapter,
        label: row.adapter,
        value: metricValue(row, metric()),
        color: DONUT_PALETTE[index % DONUT_PALETTE.length],
      }));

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
        <If when={agentsMeta.statsLoading()}>
          <Text class="text-xs text-muted-foreground">{store.t("hub.stats.loading")}</Text>
        </If>
        <If when={!!clearError()}>
          <Notice tone="danger">{clearError() ?? ""}</Notice>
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
              value={formatTokens(metricValue(total(), "tokens"))}
              sub={store.t("hub.st.kpi.tokensSub", {
                in: formatTokens(total()?.tokens_in ?? 0),
                out: formatTokens(total()?.tokens_out ?? 0),
              })}
            />
            <Metric
              label={store.t("hub.st.kpi.cache")}
              value={`${Math.round(cacheHitRate() * 100)}%`}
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
              value={total()?.cost_total == null ? "—" : `$${(total()?.cost_total ?? 0).toFixed(2)}`}
              sub={
                total()?.cost_total == null
                  ? store.t("hub.st.kpi.costNone")
                  : store.t("hub.st.kpi.costSub", {
                      avg: `$${((total()?.cost_total ?? 0) / Math.max(1, total()?.sessions ?? 1)).toFixed(2)}`,
                    })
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
        <If when={!hasData()}>
          <Text class="text-sm text-muted-foreground" testID="stats-empty">
            {store.t("hub.st.empty")}
          </Text>
        </If>
      </Card>

      <View class="flex-row flex-wrap items-center gap-1" testID="stats-metrics">
        <Each of={METRICS} key={(item) => item.value}>
          {(item) => (
            <Button
              size="sm"
              variant={metric() === item().value ? "primary" : "ghost"}
              selected={metric() === item().value}
              testID={`metric-${item().value}`}
              onPress={() => metric.set(item().value)}
            >
              {store.t(item().labelKey)}
            </Button>
          )}
        </Each>
      </View>

      <Card>
        <SectionHeader title={store.t("hub.st.trend.title")} hint={store.t(`hub.st.metric.${metric()}`)} />
        <If when={dayRows().length === 0}>
          <EmptyLine text={store.t("hub.st.trend.empty")} testID="stats-trend-empty" />
        </If>
        <If when={dayRows().length > 0}>
          <View class="h-56" testID="stats-trend">
            <Plot
              data={dayRows()}
              x="day"
              y="value"
              xScale={{ type: "point" }}
              yScale={{ type: "linear" }}
              accessibilityLabel={store.t("hub.st.trend.title")}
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
            <Bars
              store={store}
              rows={projectRows()
                .slice(0, 8)
                .map((row) => ({
                  key: `p-${row.project ?? "none"}`,
                  label: row.project ?? store.t("hub.st.noProject"),
                  sub: `${store.t("hub.st.metric.sessions")} ${row.sessions}`,
                  value: metricValue(row, metric()),
                  valueText: fmtMetric(metricValue(row, metric()), metric()),
                }))}
              emptyText={store.t("hub.st.bars.empty")}
            />
          </Card>
        </View>
        <View class="min-w-72 flex-1">
          <Card>
            <SectionHeader title={store.t("hub.st.bars.models")} />
            <Bars
              store={store}
              rows={modelRows()
                .slice(0, 8)
                .map((row) => ({
                  key: `m-${row.model}`,
                  label: row.model,
                  sub: store.t("hub.st.modelMessages", { n: row.messages }),
                  value: metricValue(row, metric()),
                  valueText: fmtMetric(metricValue(row, metric()), metric()),
                }))}
              emptyText={store.t("hub.st.bars.empty")}
            />
          </Card>
        </View>
      </View>

      <If when={(agentsMeta.usage()?.adapters && Object.keys(agentsMeta.usage()?.adapters ?? {}).length > 0) as boolean}>
        <Card>
          <SectionHeader title={store.t("hub.stats.adapters")} />
          <Each of={Object.entries(agentsMeta.usage()?.adapters ?? {})} key={(entry) => entry[0]}>
            {(entry) => (
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-xs text-foreground">{entry()[0]}</Text>
                <Tag tone={entry()[1].error ? "bad" : "muted"}>
                  {entry()[1].error
                    ? store.t(`hub.st.degraded.${entry()[1].error}`)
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

function EmptyLine(props: { text: string; testID?: string }) {
  return (
    <View class="items-center rounded-(--radius) border border-dashed border-border bg-background p-5" testID={props.testID}>
      <Text class="text-center text-xs text-muted-foreground">{props.text}</Text>
    </View>
  );
}

function Metric(props: { label: string; value: string; sub?: string; foot?: string }) {
  return (
    <View class="min-w-32 flex-1 gap-0.5 rounded-(--radius) border border-border bg-background px-3 py-2">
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

  const peakLabel = (): string => {
    const p = peak();
    if (!p) return store.t("hub.st.heat.noPeak");
    return `${store.t("hub.st.heat.peakShort", {
      day: store.t(`hub.st.heat.dow.${p.dow}`),
      hour: String(p.hour).padStart(2, "0"),
    })} · ${formatTokens(totalAll())}`;
  };

  return (
    <View class="gap-2" testID="stats-heatmap">
      <If when={props.cells.length === 0}>
        <Text class="text-xs text-muted-foreground">{store.t("hub.st.heat.empty")}</Text>
      </If>
      <If when={props.cells.length > 0}>
        <View class="gap-0.5">
          <Each of={grid()} key={(row) => String(row[0].dow)}>
            {(row) => (
              <View class="flex-row items-center gap-0.5">
                <Text class="w-8 text-xs text-muted-foreground">
                  {store.t(`hub.st.heat.dow.${row()[0].dow}`)}
                </Text>
                <Each of={row()} key={(cell) => `${cell.dow}-${cell.hour}`}>
                  {(cell) => (
                    <View
                      testID={`heat-${cell().dow}-${cell().hour}`}
                      class={`h-2.5 flex-1 rounded-sm ${HEAT_CLASS[cell().level] ?? "bg-muted"}`}
                    />
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground" testID="stats-heat-peak">
            {peakLabel()}
          </Text>
          <View class="flex-row items-center gap-0.5">
            <Text class="text-xs text-muted-foreground">{store.t("hub.st.heat.legendLow")}</Text>
            <Each of={[0, 1, 2, 3, 4]} key={(level) => String(level)}>
              {(level) => <View class={`h-2.5 w-2.5 rounded-sm ${HEAT_CLASS[level()] ?? "bg-muted"}`} />}
            </Each>
            <Text class="text-xs tabular-nums text-muted-foreground">{formatTokens(maxTokens())}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}

/** CLI 占比环：Canvas 描边圆弧 + 图例（名称 + 百分比） */
function Donut(props: {
  store: BedcodeStore;
  slices: Array<{ key: string; label: string; value: number; color: string }>;
  centerValue: string;
  centerLabel: string;
}) {
  const store = props.store;
  const total = () => props.slices.reduce((sum, slice) => sum + slice.value, 0);
  const empty = () => props.slices.length === 0 || total() <= 0;
  const pctText = (value: number) => `${Math.round((value / Math.max(1, total())) * 100)}%`;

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
                const slices = props.slices;
                const sum = slices.reduce((acc, slice) => acc + slice.value, 0);
                if (sum <= 0) return;
                let start = -Math.PI / 2;
                for (const slice of slices) {
                  const angle = (slice.value / sum) * Math.PI * 2;
                  const gapAngle = Math.min(0.05, angle / 3);
                  cx.beginPath();
                  cx.lineWidth = stroke;
                  cx.strokeStyle = slice.color;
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
                  <View class="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: slice().color }} />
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