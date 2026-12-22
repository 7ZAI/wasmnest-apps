import { Text, View, windowSize } from "nsh";
import { formatBytes, formatRatio } from "../format";
import { formatCompact, formatRate } from "../platform";
import type { MonitorStore } from "../store";
import { Meter, Section, SectionHeader, StatCard } from "../ui";
import { memoryToneOfRatio } from "../view";

export function PlatformOverview(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;
  const width = () => windowSize().width;
  const columns = () => (width() <= 760 ? 1 : width() <= 1024 ? 2 : 4);

  const memoryText = () => {
    const totals = store.platform();
    if (totals.memoryQuotaBytes <= 0) return t("monitor.overview.memoryUnbounded");
    return `${formatBytes(totals.memoryCurrentBytes)} / ${formatBytes(totals.memoryQuotaBytes)}`;
  };
  const ratioText = () =>
    store.platform().memoryRatio === null ? "—" : formatRatio(store.platform().memoryRatio);
  const memoryTone = () => memoryToneOfRatio(store.platform().memoryRatio);
  const ratioToneClass = () => {
    const tone = memoryTone();
    return tone === "danger"
      ? "text-danger-ink"
      : tone === "warn"
        ? "text-warning-ink"
        : "text-success-ink";
  };
  const consumerBase = () => {
    const totals = store.platform();
    if (totals.memoryCurrentBytes > 0) return totals.memoryCurrentBytes;
    return store.memoryConsumers().reduce((sum, consumer) => sum + consumer.bytes, 0);
  };

  return (
    <Section testID="monitor-overview">
      <SectionHeader title={t("monitor.overview.title")} />
      <View
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${columns()}, minmax(0, 1fr))`,
          gap: 12,
        }}
      >
        <View
          testID="monitor-overview-memory"
          class="min-w-0 flex-col gap-1.5 rounded-(--radius-card) bg-card px-5 pt-[18px] pb-4"
        >
          <Text class="text-xs uppercase tracking-[0.08em] text-muted-foreground">
            {t("monitor.overview.memory")}
          </Text>
          <Text class="text-[30px] font-semibold leading-[33px] tracking-[-0.03em] tabular-nums text-foreground">
            {formatBytes(store.platform().memoryCurrentBytes)}
          </Text>
          <Text
            class="text-[12.5px] leading-[18px] text-(--text-secondary)"
            testID="monitor-overview-memory-note"
          >
            {memoryText()}
          </Text>
          <Meter
            ratio={store.platform().memoryRatio}
            tone={memoryTone()}
            label={t("monitor.overview.memory")}
            size="thin"
            class="mt-1.5"
          />
          <Text
            class={`text-[13px] tabular-nums ${ratioToneClass()}`}
            testID="monitor-overview-memory-ratio"
          >
            {ratioText()}
          </Text>
        </View>
        <StatCard
          testID="monitor-overview-peak"
          label={t("monitor.overview.peak")}
          value={formatBytes(store.platform().memoryPeakBytes)}
          note={t("monitor.overview.plugins", { n: store.platform().pluginCount })}
        />
        <StatCard
          testID="monitor-overview-compute"
          label={t("monitor.overview.compute")}
          value={formatRate(store.platform().fuelPerSecond)}
          note={t("monitor.overview.fuelPerSecond")}
        />
        <StatCard
          testID="monitor-overview-calls"
          label={t("monitor.overview.callsRate")}
          value={formatRate(store.platform().callsPerSecond)}
          note={t("monitor.overview.callsNote", {
            n: formatCompact(store.platform().callsTotal),
          })}
        />
      </View>

      <If when={store.memoryConsumers().length > 0}>
        <View testID="monitor-overview-consumers" class="mt-5">
          <Text class="text-xs uppercase tracking-[0.08em] text-muted-foreground">
            {t("monitor.overview.consumers")}
          </Text>
          <View class="mt-2.5 gap-2">
            <Each of={store.memoryConsumers()} key={(consumer) => consumer.id}>
              {(consumer) => (
                <View class="gap-1">
                  <View class="flex-row items-baseline gap-4">
                    <Text
                      class="min-w-0 flex-1 text-sm text-foreground"
                      style={{ numberOfLines: 1 }}
                    >
                      {consumer().name}
                    </Text>
                    <Text class="text-sm tabular-nums text-(--text-secondary)">
                      {formatBytes(consumer().bytes)}
                    </Text>
                    <Text class="w-12 text-right text-sm tabular-nums text-(--text-secondary)">
                      {consumer().share === null ? "—" : formatRatio(consumer().share)}
                    </Text>
                  </View>
                  <View class="h-[3px] w-full overflow-hidden rounded-[2px] bg-(--bg-hover)">
                    <View
                      class="h-full rounded-[2px] bg-primary opacity-55"
                      style={{
                        width: `${
                          consumerBase() > 0
                            ? Math.min(100, (consumer().bytes / consumerBase()) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
    </Section>
  );
}
