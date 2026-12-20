import type { Accessor } from "nsh";
import { computed, Text, View } from "nsh";
import {
  averageUs,
  formatBytes,
  formatDurationUs,
  formatNumber,
  formatRatio,
  formatUnixTime,
  latestLifecycle,
  nonZeroEntries,
  usageRatio,
} from "../format";
import type { MonitorStore } from "../store";
import type { PluginRow } from "../types";
import {
  Badge,
  Card,
  Disclosure,
  Hint,
  Meter,
  SectionHeader,
  StatusPill,
} from "../ui";
import { memoryToneOfRatio, roleText, stateTone, trapTotalOf } from "../view";

const LIFECYCLE_KEYS = [
  "instantiate",
  "activate_ok",
  "activate_fail",
  "deactivate",
  "trap",
  "degraded",
] as const;
const TRAP_KEYS = [
  "fuel_exhausted",
  "stack_overflow",
  "memory_out_of_bounds",
  "unreachable",
  "host_error",
  "other",
] as const;
const BUCKET_KEYS = ["le1ms", "le10ms", "le100ms", "le1s", "le10s", "gt10s"] as const;
const BUCKET_TONES = [
  "bg-success-ink",
  "bg-success-ink",
  "bg-info-ink",
  "bg-warning-ink",
  "bg-danger-ink",
  "bg-danger-ink",
] as const;
const QUOTA_SPECS = [
  { key: "fuel_per_call", label: "monitor.metric.quotaFuel", unit: "number" },
  { key: "memory_bytes", label: "monitor.metric.quotaMemory", unit: "bytes" },
  { key: "table_entries", label: "monitor.metric.quotaTable", unit: "number" },
  { key: "instances", label: "monitor.metric.quotaInstances", unit: "number" },
  { key: "memories", label: "monitor.metric.quotaMemories", unit: "number" },
  { key: "tables", label: "monitor.metric.quotaTables", unit: "number" },
] as const;

/** Selected plugin inspector; reads the selected row through an accessor so it follows polls. */
export function PluginInspector(props: { store: MonitorStore; row: Accessor<PluginRow | null> }) {
  return (
    <If when={props.row()}>{(row) => <InspectorContent store={props.store} row={row} />}</If>
  );
}

function InspectorContent(props: { store: MonitorStore; row: Accessor<PluginRow> }) {
  const store = props.store;
  const t = store.t;
  const row = () => props.row();
  const metrics = () => row().metrics;

  const localeTag = () => (store.locale() === "en" ? "en-US" : "zh-CN");
  const isSelf = () => row().id === store.bridge.params.appId;
  const role = () => roleText(row().kind, t);
  const memoryQuota = computed(() => {
    const raw = metrics().quota?.memory_bytes;
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  });
  const memoryRatio = computed(() =>
    usageRatio(metrics().memory_current_bytes, memoryQuota()),
  );
  const memoryPercent = computed(() =>
    memoryRatio() === null ? 0 : Math.min(100, Math.max(0, (memoryRatio() ?? 0) * 100)),
  );
  const memoryTone = computed(() => memoryToneOfRatio(memoryRatio()));
  const callsInFlight = computed(() => metrics().calls_in_flight ?? 0);
  const avgCallUs = computed(() =>
    averageUs(metrics().call_duration_us_total, metrics().calls_total),
  );
  const trapEntries = computed(() => nonZeroEntries(metrics().trap_reasons, TRAP_KEYS));
  const trapTotal = computed(() => trapTotalOf(row()));
  const latest = computed(() => latestLifecycle(metrics().lifecycle_last_unix));
  const authz = computed(() => metrics().authz ?? {});
  const bus = computed(() => metrics().bus ?? {});
  const buckets = computed(() =>
    BUCKET_KEYS.map((key, index) => ({
      key,
      count: metrics().call_duration_buckets?.[index] ?? 0,
      tone: BUCKET_TONES[index],
    })),
  );
  const bucketTotal = computed(() => buckets().reduce((sum, bucket) => sum + bucket.count, 0));
  const bucketSegments = computed(() =>
    buckets()
      .filter((bucket) => bucket.count > 0)
      .map((bucket) => ({
        ...bucket,
        percent: bucketTotal() > 0 ? (bucket.count / bucketTotal()) * 100 : 0,
      })),
  );
  const histogramLabel = computed(() =>
    bucketSegments()
      .map((bucket) => `${t(`monitor.bucket.${bucket.key}`)}: ${bucket.count}`)
      .join(", "),
  );
  const quotaEntries = computed(() =>
    QUOTA_SPECS.map((spec) => {
      const raw = metrics().quota?.[spec.key];
      const value = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
      return {
        key: spec.key,
        label: t(spec.label),
        value:
          value === null
            ? "—"
            : spec.unit === "bytes"
              ? formatBytes(value)
              : formatNumber(value),
      };
    }),
  );
  const growDeniedText = computed(() => {
    const parts: string[] = [];
    if ((metrics().memory_grow_denied_total ?? 0) > 0) {
      parts.push(
        t("monitor.metric.memoryDenied", {
          n: formatNumber(metrics().memory_grow_denied_total),
        }),
      );
    }
    if ((metrics().table_grow_denied_total ?? 0) > 0) {
      parts.push(
        t("monitor.metric.tableDenied", {
          n: formatNumber(metrics().table_grow_denied_total),
        }),
      );
    }
    return parts.join(" · ");
  });
  const lifecycleValue = (key: string) => metrics().lifecycle?.[key] ?? 0;
  const lifecycleLabel = (key: string) =>
    (LIFECYCLE_KEYS as readonly string[]).includes(key)
      ? t(`monitor.lifecycle.${key}`)
      : key;
  const trapLabel = (key: string) =>
    (TRAP_KEYS as readonly string[]).includes(key) ? t(`monitor.trap.${key}`) : key;

  return (
    <Card testID="monitor-inspector" class="gap-4">
      <View class="flex-row flex-wrap items-start justify-between gap-3">
        <View class="gap-1">
          <Text role="header" class="text-lg font-semibold text-foreground">
            {row().name}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {row().id}
            {row().version ? ` · ${row().version}` : ""}
          </Text>
        </View>
        <View class="flex-row flex-wrap items-center gap-2">
          <StatusPill
            tone={stateTone(row().state)}
            label={t(`monitor.state.${row().state}`)}
            testID={`monitor-state-${row().id}`}
          />
          <If when={role() !== ""}>
            <Badge testID={`monitor-inspector-role`}>
              {role()}
            </Badge>
          </If>
          <If when={isSelf()}>
            <Badge>{t("monitor.self")}</Badge>
          </If>
        </View>
      </View>

      <If when={!!row().stateError}>
        <Text class="text-xs text-danger-ink">{row().stateError}</Text>
      </If>

      <If when={row().metricsAvailable}>
        <View class="gap-4">
          <View class="gap-2">
            <Text class="text-sm font-medium text-foreground">
              {t("monitor.section.memory")}
            </Text>
            <View class="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text class="text-lg font-semibold tabular-nums text-foreground">
                {formatBytes(metrics().memory_current_bytes)}
                <Text class="text-sm text-muted-foreground">
                  {` / ${memoryQuota() === null ? "—" : formatBytes(memoryQuota())}`}
                </Text>
              </Text>
              <Text
                class="text-sm tabular-nums text-muted-foreground"
                testID={`monitor-memory-ratio-${row().id}`}
              >
                {memoryRatio() === null
                  ? "—"
                  : t("monitor.inspector.usage", { ratio: formatRatio(memoryRatio()) })}
              </Text>
            </View>
            <Meter
              testID={`monitor-memory-${row().id}`}
              ratio={memoryRatio()}
              tone={memoryTone()}
              label={t("monitor.metric.memoryUsage")}
            />
            <View class="flex-row flex-wrap gap-3">
              <Hint>
                {t("monitor.metric.memoryPeak")} {formatBytes(metrics().memory_peak_bytes)}
              </Hint>
              <If when={growDeniedText() !== ""}>
                <Hint tone="warning">{growDeniedText()}</Hint>
              </If>
            </View>
          </View>

          <View class="gap-2">
            <SectionHeader
              title={t("monitor.section.calls")}
              aside={
                <Text
                  class="text-xs text-muted-foreground"
                  testID={`monitor-inflight-${row().id}`}
                >
                  {t("monitor.metric.inFlight")}{" "}
                  <Text class="font-medium tabular-nums text-foreground">
                    {formatNumber(callsInFlight())}
                  </Text>
                </Text>
              }
            />
            <View class="flex-row flex-wrap gap-3">
              <View class="min-w-24 flex-1 gap-0.5">
                <Text class="text-base font-semibold tabular-nums text-foreground">
                  {formatNumber(metrics().calls_total)}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("monitor.metric.callsTotal")}
                </Text>
              </View>
              <View class="min-w-24 flex-1 gap-0.5">
                <Text class="text-base font-semibold tabular-nums text-foreground">
                  {formatDurationUs(avgCallUs())}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("monitor.metric.avgDuration")}
                </Text>
              </View>
              <View class="min-w-24 flex-1 gap-0.5">
                <Text class="text-base font-semibold tabular-nums text-foreground">
                  {formatDurationUs(metrics().call_duration_us_max)}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("monitor.metric.maxDuration")}
                </Text>
              </View>
            </View>
            <View class="flex-row flex-wrap gap-3">
              <Hint>
                {t("monitor.metric.fuel")} {formatNumber(metrics().fuel_consumed_total)}
              </Hint>
              <Hint>
                {t("monitor.metric.activation")} {formatDurationUs(metrics().activation_us_total)}
              </Hint>
              <Hint>
                {t("monitor.metric.activationMax")} {formatDurationUs(metrics().activation_us_max)}
              </Hint>
            </View>
          </View>

          <View class="gap-2">
            <SectionHeader
              title={t("monitor.section.histogram")}
              aside={
                <Text class="text-xs text-muted-foreground">
                  {t("monitor.ledger.calls", { n: formatNumber(bucketTotal()) })}
                </Text>
              }
            />
            <View testID={`monitor-histogram-${row().id}`} class="gap-2">
              <If when={bucketTotal() > 0}>
                <View
                  role="image"
                  accessibilityLabel={histogramLabel()}
                  class="h-2.5 w-full flex-row overflow-hidden rounded-full bg-muted"
                >
                  <Each of={bucketSegments()} key={(segment) => segment.key}>
                    {(segment) => (
                      <View
                        class={`h-full ${segment().tone}`}
                        style={{ width: `${segment().percent}%` }}
                      />
                    )}
                  </Each>
                </View>
              </If>
              <If when={bucketTotal() === 0}>
                <Text class="text-sm text-muted-foreground">—</Text>
              </If>
              <View class="flex-row flex-wrap gap-3">
                <Each of={bucketSegments()} key={(segment) => segment.key}>
                  {(segment) => (
                    <View class="flex-row items-center gap-1.5">
                      <View class={`h-2 w-2 rounded-full ${segment().tone}`} />
                      <Text class="text-xs text-muted-foreground">
                        {t(`monitor.bucket.${segment().key}`)}
                      </Text>
                      <Text class="text-xs font-medium tabular-nums text-foreground">
                        {formatNumber(segment().count)}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </View>

          <View class="gap-2">
            <SectionHeader
              title={t("monitor.section.traps")}
              aside={
                <Text
                  class={`text-xs font-medium tabular-nums ${
                    trapTotal() > 0 ? "text-danger-ink" : "text-muted-foreground"
                  }`}
                >
                  {formatNumber(trapTotal())}
                </Text>
              }
            />
            <View testID={`monitor-traps-${row().id}`} class="gap-1">
              <If when={trapEntries().length > 0}>
                <View class="flex-row flex-wrap gap-3">
                  <Each of={trapEntries()} key={(trap) => trap.key}>
                    {(trap) => (
                      <View class="flex-row items-center gap-1.5">
                        <Text class="text-sm text-muted-foreground">
                          {trapLabel(trap().key)}
                        </Text>
                        <Text class="text-sm font-medium tabular-nums text-danger-ink">
                          {formatNumber(trap().value)}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
              <If when={trapEntries().length === 0}>
                <Text class="text-sm text-success-ink">
                  {t("monitor.inspector.noTraps")}
                </Text>
              </If>
            </View>
          </View>

          <View class="gap-2">
            <SectionHeader
              title={t("monitor.section.lifecycle")}
              aside={
                <If when={latest()}>
                  <Text class="text-xs text-muted-foreground">
                    {t("monitor.metric.lastEvent", {
                      event: lifecycleLabel(latest()?.key ?? ""),
                      time: formatUnixTime(latest()?.unix, localeTag()),
                    })}
                  </Text>
                </If>
              }
            />
            <View class="flex-row flex-wrap gap-3">
              <Each of={LIFECYCLE_KEYS} key={(key) => key}>
                {(key) => (
                  <View class="min-w-20 flex-1 gap-0.5">
                    <Text class="text-sm font-medium tabular-nums text-foreground">
                      {formatNumber(lifecycleValue(key()))}
                    </Text>
                    <Text class="text-xs text-muted-foreground">{lifecycleLabel(key())}</Text>
                  </View>
                )}
              </Each>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-4">
            <View class="min-w-44 flex-1 gap-2">
              <Text class="text-sm font-medium text-foreground">
                {t("monitor.section.authz")}
              </Text>
              <View class="flex-row flex-wrap gap-3">
                <View class="min-w-20 flex-1 gap-0.5">
                  <Text class="text-sm tabular-nums text-foreground">
                    {formatNumber(authz().allow)}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {t("monitor.metric.authzAllow")}
                  </Text>
                </View>
                <View class="min-w-20 flex-1 gap-0.5">
                  <Text
                    class={`text-sm tabular-nums ${
                      (authz().deny ?? 0) > 0 ? "text-danger-ink" : "text-foreground"
                    }`}
                  >
                    {formatNumber(authz().deny)}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {t("monitor.metric.authzDeny")}
                  </Text>
                </View>
                <View class="min-w-20 flex-1 gap-0.5">
                  <Text class="text-sm tabular-nums text-foreground">
                    {formatNumber(authz().require_approval)}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {t("monitor.metric.authzApproval")}
                  </Text>
                </View>
                <View class="min-w-20 flex-1 gap-0.5">
                  <Text
                    class={`text-sm tabular-nums ${
                      (authz().records_dropped ?? 0) > 0
                        ? "text-warning-ink"
                        : "text-foreground"
                    }`}
                  >
                    {formatNumber(authz().records_dropped)}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {t("monitor.metric.authzDropped")}
                  </Text>
                </View>
              </View>
            </View>
            <View class="min-w-44 flex-1 gap-2">
              <Text class="text-sm font-medium text-foreground">
                {t("monitor.section.bus")}
              </Text>
              <View class="flex-row flex-wrap gap-3">
                <View class="min-w-20 flex-1 gap-0.5">
                  <Text
                    class={`text-sm tabular-nums ${
                      (bus().dropped ?? 0) > 0 ? "text-warning-ink" : "text-foreground"
                    }`}
                  >
                    {formatNumber(bus().dropped)}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {t("monitor.metric.busDropped")}
                  </Text>
                </View>
                <View class="min-w-20 flex-1 gap-0.5">
                  <Text class="text-sm tabular-nums text-foreground">
                    {formatNumber(bus().format_rejected)}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {t("monitor.metric.busFormatRejected")}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          <Disclosure
            title={t("monitor.section.quota")}
            testID={`monitor-quota-${row().id}`}
            triggerTestID={`monitor-quota-toggle-${row().id}`}
            content={
              <View class="flex-row flex-wrap gap-3">
                <Each of={quotaEntries()} key={(entry) => entry.key}>
                  {(entry) => (
                    <View class="min-w-40 flex-1 flex-row items-center justify-between gap-2">
                      <Text class="text-xs text-muted-foreground">{entry().label}</Text>
                      <Text class="text-sm font-medium tabular-nums text-foreground">
                        {entry().value}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            }
          >
            {t("monitor.section.quota")}
          </Disclosure>
        </View>
      </If>

      <If when={!row().metricsAvailable}>
        <View class="gap-1" testID="monitor-metrics-unavailable">
          <Text class="text-sm font-medium text-foreground">
            {t("monitor.inspector.noMetricsTitle")}
          </Text>
          <Text class="text-sm text-muted-foreground">
            {t("monitor.inspector.noMetricsHint")}
          </Text>
        </View>
      </If>
    </Card>
  );
}
