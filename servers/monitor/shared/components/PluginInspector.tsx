import type { Accessor } from "nsh";
import { computed, Text, View } from "nsh";
import {
  averageUs,
  deepEqual,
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
import { Badge, Card, Disclosure, Meter, StatusPill } from "../ui";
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

function SheetHead(props: { title: string; aside?: string; asideClass?: string; testID?: string }) {
  return (
    <View class="flex-row items-baseline justify-between gap-4">
      <Text class="text-[20px] font-semibold leading-[26px] text-foreground">{props.title}</Text>
      {props.aside ? (
        <Text
          testID={props.testID}
          class={`max-w-[58%] text-right text-[13px] leading-[19px] tabular-nums text-(--text-secondary) ${props.asideClass ?? ""}`}
        >
          {props.aside}
        </Text>
      ) : null}
    </View>
  );
}

function InspectorContent(props: { store: MonitorStore; row: Accessor<PluginRow> }) {
  const store = props.store;
  const t = store.t;
  const row = () => props.row();
  const metrics = () => row().metrics;

  const localeTag = computed(() => (store.locale() === "en" ? "en-US" : "zh-CN"));
  const isSelf = computed(() => row().id === store.bridge.params.appId);
  const role = computed(() => roleText(row().kind, t));
  const rowName = computed(() => row().name);
  const rowIdentity = computed(() =>
    row().version ? `${row().id} · ${row().version}` : row().id,
  );
  const stateToneValue = computed(() => stateTone(row().state));
  const stateLabel = computed(() => t(`monitor.state.${row().state}`));
  const stateErrorText = computed(() => row().stateError ?? "");
  const rowId = computed(() => row().id);
  const metricsAvailable = computed(() => row().metricsAvailable);
  const memoryQuota = computed(() => {
    const raw = metrics().quota?.memory_bytes;
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  });
  const memoryRatio = computed(() =>
    usageRatio(metrics().memory_current_bytes, memoryQuota()),
  );
  const memoryTone = computed(() => memoryToneOfRatio(memoryRatio()));
  const memoryText = computed(() => formatBytes(metrics().memory_current_bytes));
  const quotaLineText = computed(() =>
    memoryQuota() === null ? " / —" : ` / ${formatBytes(memoryQuota())}`,
  );
  const memoryUsageText = computed(() =>
    memoryRatio() === null
      ? "—"
      : t("monitor.inspector.usage", { ratio: formatRatio(memoryRatio()) }),
  );
  const memoryPeakText = computed(() => formatBytes(metrics().memory_peak_bytes));
  const callsInFlight = computed(() => metrics().calls_in_flight ?? 0);
  const avgCallUs = computed(() =>
    averageUs(metrics().call_duration_us_total, metrics().calls_total),
  );
  const callsTotalText = computed(() => formatNumber(metrics().calls_total));
  const avgDurationText = computed(() => formatDurationUs(avgCallUs()));
  const maxDurationText = computed(() => formatDurationUs(metrics().call_duration_us_max));
  const fuelText = computed(() => formatNumber(metrics().fuel_consumed_total));
  const activationTotalText = computed(() => formatDurationUs(metrics().activation_us_total));
  const activationMaxText = computed(() => formatDurationUs(metrics().activation_us_max));
  const trapEntries = computed<Array<{ key: string; value: number }>>((previous) => {
    const next = nonZeroEntries(metrics().trap_reasons, TRAP_KEYS);
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const trapTotal = computed(() => trapTotalOf(row()));
  const latest = computed<{ key: string; unix: number } | null>((previous) => {
    const next = latestLifecycle(metrics().lifecycle_last_unix);
    return previous !== undefined && deepEqual(previous, next) ? previous : next;
  });
  const authz = computed<Record<string, number>>((previous) => {
    const next = metrics().authz ?? {};
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const bus = computed<Record<string, number>>((previous) => {
    const next = metrics().bus ?? {};
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const buckets = computed<Array<{ key: string; count: number; tone: string }>>(
    (previous) => {
      const next = BUCKET_KEYS.map((key, index) => ({
        key,
        count: metrics().call_duration_buckets?.[index] ?? 0,
        tone: BUCKET_TONES[index],
      }));
      return previous && deepEqual(previous, next) ? previous : next;
    },
  );
  const bucketTotal = computed(() => buckets().reduce((sum, bucket) => sum + bucket.count, 0));
  const bucketSegments = computed<
    Array<{ key: string; count: number; tone: string; percent: number }>
  >((previous) => {
    const total = bucketTotal();
    const next = buckets()
      .filter((bucket) => bucket.count > 0)
      .map((bucket) => ({
        ...bucket,
        percent: total > 0 ? (bucket.count / total) * 100 : 0,
      }));
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const histogramLabel = computed(() =>
    bucketSegments()
      .map((bucket) => `${t(`monitor.bucket.${bucket.key}`)}: ${bucket.count}`)
      .join(", "),
  );
  const quotaEntries = computed<Array<{ key: string; label: string; value: string }>>(
    (previous) => {
      const next = QUOTA_SPECS.map((spec) => {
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
      });
      return previous && deepEqual(previous, next) ? previous : next;
    },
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
  const lifecycleEntries = computed<Array<{ key: string; value: string; label: string }>>(
    (previous) => {
      const next = LIFECYCLE_KEYS.map((key) => ({
        key,
        value: formatNumber(lifecycleValue(key)),
        label: lifecycleLabel(key),
      }));
      return previous && deepEqual(previous, next) ? previous : next;
    },
  );
  const latestText = computed(() => {
    const item = latest();
    return item
      ? t("monitor.metric.lastEvent", {
          event: lifecycleLabel(item.key),
          time: formatUnixTime(item.unix, localeTag()),
        })
      : undefined;
  });
  const trapLabel = (key: string) =>
    (TRAP_KEYS as readonly string[]).includes(key) ? t(`monitor.trap.${key}`) : key;

  const numberBlock = (value: string, label: string, lead = false) => (
    <View class="min-w-0 flex-col">
      <Text
        class={`font-semibold tabular-nums text-foreground ${
          lead
            ? "text-[34px] leading-[37px] tracking-[-0.03em]"
            : "text-[20px] leading-[22px] tracking-[-0.025em]"
        }`}
      >
        {value}
      </Text>
      <Text class="mt-1 text-[13px] leading-[18px] text-(--text-secondary)">{label}</Text>
    </View>
  );

  const kvRow = (label: string, value: string, tone?: "danger" | "warning") => (
    <View class="flex-row items-baseline justify-between gap-4">
      <Text class="text-sm leading-5 text-(--text-secondary)">{label}</Text>
      <Text
        class={`text-[15px] font-medium leading-[22px] tabular-nums ${
          tone === "danger"
            ? "text-danger-ink"
            : tone === "warning"
              ? "text-warning-ink"
              : "text-foreground"
        }`}
      >
        {value}
      </Text>
    </View>
  );

  return (
    <Card testID="monitor-inspector" class="gap-0 p-7">
      <View class="flex-row flex-wrap items-start justify-between gap-5">
        <View class="min-w-0 gap-1.5">
          <Text
            role="header"
            class="text-[30px] font-semibold leading-[33px] tracking-[-0.03em] text-foreground"
          >
            {rowName()}
          </Text>
          <Text class="text-sm leading-[20px] text-(--text-secondary)">
            {rowIdentity()}
          </Text>
        </View>
        <View class="flex-row flex-wrap items-center gap-2">
          <StatusPill
            tone={stateToneValue()}
            label={stateLabel()}
          />
          <If when={role() !== ""}>
            <Badge testID="monitor-inspector-role">{role()}</Badge>
          </If>
          <If when={isSelf()}>
            <Badge variant="tag">{t("monitor.self")}</Badge>
          </If>
        </View>
      </View>

      <If when={stateErrorText() !== ""}>
        <Text class="mt-3.5 text-sm leading-[21px] text-danger-ink">{stateErrorText()}</Text>
      </If>

      <If when={metricsAvailable()}>
        <View class="mt-7">
          <View class="flex-row items-baseline justify-between gap-4">
            <Text class="text-[34px] font-semibold leading-[37px] tracking-[-0.03em] tabular-nums text-foreground">
              {memoryText()}
              <Text class="text-[15px] font-normal tracking-normal text-(--text-secondary)">
                {quotaLineText()}
              </Text>
            </Text>
            <Text
              class="text-right text-[13px] leading-[19px] tabular-nums text-(--text-secondary)"
              testID={`monitor-memory-ratio-${rowId()}`}
            >
              {memoryUsageText()}
            </Text>
          </View>
          <Meter
            testID={`monitor-memory-${rowId()}`}
            ratio={memoryRatio()}
            tone={memoryTone()}
            label={t("monitor.metric.memoryUsage")}
            class="mt-3.5"
          />
          <View class="mt-2.5 flex-row flex-wrap gap-x-[18px] gap-y-1">
            <Text class="text-[13px] leading-[19px] tabular-nums text-(--text-secondary)">
              {t("monitor.metric.memoryPeak")} {memoryPeakText()}
            </Text>
            <If when={growDeniedText() !== ""}>
              <Text class="text-[13px] leading-[19px] text-warning-ink">
                {growDeniedText()}
              </Text>
            </If>
          </View>
        </View>

        <View class="mt-7">
          <SheetHead
            title={t("monitor.section.calls")}
            aside={`${t("monitor.metric.inFlight")} ${formatNumber(callsInFlight())}`}
            testID={`monitor-inflight-${rowId()}`}
          />
          <View
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1fr)",
              gap: 20,
            }}
            class="mt-3"
          >
            {numberBlock(callsTotalText(), t("monitor.metric.callsTotal"), true)}
            {numberBlock(avgDurationText(), t("monitor.metric.avgDuration"))}
            {numberBlock(maxDurationText(), t("monitor.metric.maxDuration"))}
          </View>
          <View class="mt-4 flex-row flex-wrap gap-x-[18px] gap-y-1">
            <Text class="text-[13px] leading-[19px] tabular-nums text-(--text-secondary)">
              {t("monitor.metric.fuel")} {fuelText()}
            </Text>
            <Text class="text-[13px] leading-[19px] tabular-nums text-(--text-secondary)">
              {t("monitor.metric.activation")} {activationTotalText()}
            </Text>
            <Text class="text-[13px] leading-[19px] tabular-nums text-(--text-secondary)">
              {t("monitor.metric.activationMax")} {activationMaxText()}
            </Text>
          </View>
        </View>

        <View class="mt-7">
          <SheetHead
            title={t("monitor.section.histogram")}
            aside={t("monitor.ledger.calls", { n: formatNumber(bucketTotal()) })}
          />
          <View testID={`monitor-histogram-${rowId()}`} class="mt-3 gap-3">
            <If when={bucketTotal() > 0}>
              <View
                role="image"
                accessibilityLabel={histogramLabel()}
                class="h-2.5 w-full flex-row overflow-hidden rounded-[5px] bg-(--bg-hover)"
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
              <Text class="text-[15px] text-(--text-secondary)">—</Text>
            </If>
            <View
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                gap: 8,
              }}
            >
              <Each of={bucketSegments()} key={(segment) => segment.key}>
                {(segment) => (
                  <View class="flex-row items-center gap-1.5">
                    <View class={`h-2 w-2 shrink-0 rounded-[2px] ${segment().tone}`} />
                    <Text class="text-[13px] leading-[18px] text-(--text-secondary)">
                      {t(`monitor.bucket.${segment().key}`)}
                    </Text>
                    <Text class="ml-auto text-[13px] font-medium leading-[18px] tabular-nums text-foreground">
                      {formatNumber(segment().count)}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        </View>

        <View class="mt-7">
          <SheetHead
            title={t("monitor.section.traps")}
            aside={formatNumber(trapTotal())}
            asideClass={trapTotal() > 0 ? "font-medium text-danger-ink" : ""}
          />
          <View testID={`monitor-traps-${rowId()}`} class="mt-3">
            <If when={trapEntries().length > 0}>
              <View class="gap-[7px]">
                <Each of={trapEntries()} key={(trap) => trap.key}>
                  {(trap) => (
                    <View class="flex-row items-baseline justify-between gap-4">
                      <Text class="text-[15px] leading-[22px] text-danger-ink">
                        {trapLabel(trap().key)}
                      </Text>
                      <Text class="text-[15px] font-semibold leading-[22px] tabular-nums text-danger-ink">
                        {formatNumber(trap().value)}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
            <If when={trapEntries().length === 0}>
              <View class="flex-row items-center gap-2">
                <View class="h-2 w-2 rounded-full bg-success-ink" accessibilityElementsHidden />
                <Text class="text-[15px] leading-[22px] text-success-ink">
                  {t("monitor.inspector.noTraps")}
                </Text>
              </View>
            </If>
          </View>
        </View>

        <View class="mt-7">
          <SheetHead
            title={t("monitor.section.lifecycle")}
            aside={latestText()}
          />
          <View
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              gap: 14,
            }}
            class="mt-3"
          >
            <Each of={lifecycleEntries()} key={(entry) => entry.key}>
              {(entry) => (
                <View class="min-w-0 flex-col">
                  <Text class="text-[20px] font-semibold leading-[22px] tracking-[-0.025em] tabular-nums text-foreground">
                    {entry().value}
                  </Text>
                  <Text class="mt-1 text-[13px] leading-[18px] text-(--text-secondary)">
                    {entry().label}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>

        <View
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 36,
          }}
          class="mt-7"
        >
          <View class="min-w-0 gap-3">
            <Text class="text-[20px] font-semibold leading-[26px] text-foreground">
              {t("monitor.section.authz")}
            </Text>
            <View class="gap-1.5">
              {kvRow(t("monitor.metric.authzAllow"), formatNumber(authz().allow))}
              {kvRow(
                t("monitor.metric.authzDeny"),
                formatNumber(authz().deny),
                (authz().deny ?? 0) > 0 ? "danger" : undefined,
              )}
              {kvRow(
                t("monitor.metric.authzApproval"),
                formatNumber(authz().require_approval),
              )}
              {kvRow(
                t("monitor.metric.authzDropped"),
                formatNumber(authz().records_dropped),
                (authz().records_dropped ?? 0) > 0 ? "warning" : undefined,
              )}
            </View>
          </View>
          <View class="min-w-0 gap-3">
            <Text class="text-[20px] font-semibold leading-[26px] text-foreground">
              {t("monitor.section.bus")}
            </Text>
            <View class="gap-1.5">
              {kvRow(
                t("monitor.metric.busDropped"),
                formatNumber(bus().dropped),
                (bus().dropped ?? 0) > 0 ? "warning" : undefined,
              )}
              {kvRow(t("monitor.metric.busFormatRejected"), formatNumber(bus().format_rejected))}
            </View>
          </View>
        </View>

        <View class="mt-7">
          <Disclosure
            title={t("monitor.section.quota")}
            testID={`monitor-quota-${rowId()}`}
            triggerTestID={`monitor-quota-toggle-${rowId()}`}
            content={
              <View
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: 10,
                }}
              >
                <Each of={quotaEntries()} key={(entry) => entry.key}>
                  {(entry) => (
                    <View class="flex-row items-baseline justify-between gap-4">
                      <Text class="text-[13px] leading-[19px] text-(--text-secondary)">
                        {entry().label}
                      </Text>
                      <Text class="text-[13px] font-medium leading-[19px] tabular-nums text-foreground">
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

      <If when={!metricsAvailable()}>
        <View class="mt-5 gap-2 border-t border-(--border-strong) pt-4" testID="monitor-metrics-unavailable">
          <Text class="text-[20px] font-semibold leading-[26px] text-foreground">
            {t("monitor.inspector.noMetricsTitle")}
          </Text>
          <Text class="max-w-[520px] text-[15px] leading-[23px] text-(--text-secondary)">
            {t("monitor.inspector.noMetricsHint")}
          </Text>
        </View>
      </If>
    </Card>
  );
}
