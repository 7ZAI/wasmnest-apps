import { Text, View } from "nsh";
import { formatBytes, formatRatio } from "../format";
import { formatCompact, formatRate } from "../platform";
import type { MonitorStore } from "../store";
import { Card, Meter, Section, SectionHeader, StatCard } from "../ui";
import { memoryToneOfRatio } from "../view";

export function PlatformOverview(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;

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
      <View class="flex-row flex-wrap gap-3">
        <Card class="min-w-56 flex-1 gap-2" testID="monitor-overview-memory">
          <Text class="text-xs text-muted-foreground">{t("monitor.overview.memory")}</Text>
          <Text class="text-2xl font-semibold tabular-nums text-foreground">
            {formatBytes(store.platform().memoryCurrentBytes)}
          </Text>
          <Text class="text-xs text-muted-foreground" testID="monitor-overview-memory-note">
            {memoryText()}
          </Text>
          <Meter
            ratio={store.platform().memoryRatio}
            tone={memoryTone()}
            label={t("monitor.overview.memory")}
          />
          <Text class={`text-sm font-medium tabular-nums ${ratioToneClass()}`} testID="monitor-overview-memory-ratio">
            {ratioText()}
          </Text>
        </Card>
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
          note={`${t("monitor.overview.callsNote", {
            n: formatCompact(store.platform().callsTotal),
          })}${store.platform().callsPerSecond === null ? "" : ` ${t("monitor.overview.perSecond")}`}`}
        />
      </View>

      <If when={store.memoryConsumers().length > 0}>
        <Card testID="monitor-overview-consumers" class="gap-2">
          <Text class="text-sm font-medium text-foreground">
            {t("monitor.overview.consumers")}
          </Text>
          <Each of={store.memoryConsumers()} key={(consumer) => consumer.id}>
            {(consumer) => (
              <View class="flex-row items-center gap-3">
                <Text class="w-40 text-sm text-foreground">
                  {consumer().name}
                </Text>
                <Text class="w-24 text-right text-sm tabular-nums text-foreground">
                  {formatBytes(consumer().bytes)}
                </Text>
                <Text class="w-16 text-right text-xs tabular-nums text-muted-foreground">
                  {consumer().share === null ? "—" : formatRatio(consumer().share)}
                </Text>
                <View class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <View
                    class="h-full rounded-full bg-info"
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
        </Card>
      </If>
    </Section>
  );
}
