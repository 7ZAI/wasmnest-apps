import type { Accessor } from "nsh";
import { computed, Text, View } from "nsh";
import { formatBytes, formatNumber, formatUnixTime } from "../format";
import type { MonitorStore } from "../store";
import {
  Button,
  Card,
  EmptyState,
  ErrorNotice,
  Skeleton,
  StatCard,
  StatusPill,
} from "../ui";
import { RuntimeSignal } from "./RuntimeSignal";

export function HeroCard(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;
  const localeTag = () => (store.locale() === "en" ? "en-US" : "zh-CN");
  const updatedText = computed(() => {
    const updated = store.lastUpdated();
    return updated === null
      ? t("monitor.never")
      : t("monitor.updated", { time: formatUnixTime(updated / 1000, localeTag()) });
  });
  const runningText = computed(() =>
    store.statesKnown() ? String(store.runningCount()) : "—",
  );
  const heroLead = computed(() => {
    if (store.error()) {
      return store.rows().length > 0 ? t("monitor.hero.stale") : t("monitor.error.title");
    }
    if (store.initialLoading()) return t("monitor.loading");
    if (store.rows().length === 0) return t("monitor.empty.title");
    const summary = store.alertSummary();
    if (summary.critical > 0) {
      return t("monitor.hero.alertsCritical", { count: summary.critical });
    }
    if (summary.warning > 0) {
      return t("monitor.hero.alertsWarning", { count: summary.warning });
    }
    if (store.attentionCount() > 0) {
      return t("monitor.hero.attention", { count: store.attentionCount() });
    }
    if (!store.statesKnown()) return t("monitor.hero.unknown");
    return "";
  });
  const heroProof = computed(() => {
    if (store.error() && store.rows().length > 0) return t("monitor.hero.proofStale");
    if (store.error()) return t("monitor.error.hint");
    if (store.initialLoading()) return "";
    if (store.rows().length === 0) return t("monitor.empty.hint");
    if (!store.statesKnown() && store.hostInfoWarning()) return t("monitor.hero.proofUnknown");
    return "";
  });
  const heroTone = computed(() => {
    if (store.error()) return "text-danger-ink";
    if (store.initialLoading() || store.rows().length === 0) return "text-foreground";
    const summary = store.alertSummary();
    if (summary.critical > 0) return "text-danger-ink";
    if (summary.warning > 0 || store.attentionCount() > 0) return "text-warning-ink";
    if (!store.statesKnown()) return "text-warning-ink";
    return "text-success-ink";
  });
  const unavailableNote = computed(() => {
    const n = store.unavailableCount();
    return n > 0 ? ` · ${t("monitor.kpi.pluginsUnavailable", { n })}` : "";
  });

  return (
    <Card testID="monitor-hero" class="gap-4 p-5">
      <View class="flex-row flex-wrap items-center justify-between gap-3">
        <Text role="header" class="text-2xl font-semibold text-foreground">
          {t("monitor.title")}
        </Text>
        <View class="flex-row flex-wrap items-center gap-2">
          <If when={!store.error() && store.lastUpdated() !== null}>
            <StatusPill tone="success" label={t("monitor.live")} testID="monitor-live" />
          </If>
          <If when={!!store.error() && store.rows().length > 0}>
            <StatusPill tone="warning" label={t("monitor.stale")} testID="monitor-stale" />
          </If>
          <Text class="text-xs tabular-nums text-muted-foreground" testID="monitor-updated">
            {updatedText()}
          </Text>
          <Button
            size="sm"
            variant="secondary"
            testID="monitor-refresh"
            busy={store.manualRefreshing()}
            loadingGlyph
            onPress={() => {
              void store.manualRefresh();
            }}
            class="min-w-20"
          >
            {store.manualRefreshing() ? t("monitor.refreshing") : t("monitor.refresh")}
          </Button>
        </View>
      </View>

      <If when={heroLead() !== ""}>
        <Text class={`text-lg font-semibold ${heroTone()}`} testID="monitor-hero-lead">
          {heroLead()}
        </Text>
      </If>
      <If when={heroProof() !== ""}>
        <Text class="text-sm text-muted-foreground">{heroProof()}</Text>
      </If>

      <If when={!!store.error()}>
        <ErrorNotice
          testID="monitor-error"
          retryTestID="monitor-error-retry"
          message={store.error() ?? ""}
          retryLabel={t("monitor.error.retry")}
          onRetry={() => {
            void store.refresh();
          }}
        />
      </If>

      <If when={store.initialLoading()}>
        <View class="gap-3" testID="monitor-loading">
          <View class="flex-row flex-wrap gap-3">
            <Skeleton class="h-20 min-w-32 flex-1" />
            <Skeleton class="h-20 min-w-32 flex-1" />
            <Skeleton class="h-20 min-w-32 flex-1" />
          </View>
          <Skeleton class="h-36 w-full" />
        </View>
      </If>

      <If when={!store.initialLoading() && store.rows().length > 0}>
        <View class="gap-4">
          <View class="flex-row flex-wrap gap-3" testID="monitor-kpis">
            <StatCard
              testID="monitor-kpi-plugins"
              label={t("monitor.kpi.plugins")}
              value={formatNumber(store.summary().pluginCount)}
              note={`${t("monitor.kpi.pluginsValue", {
                running: runningText(),
                total: store.summary().pluginCount,
              })}${unavailableNote()}`}
            />
            <StatCard
              testID="monitor-kpi-calls"
              label={t("monitor.kpi.calls")}
              value={formatNumber(store.summary().callsTotal)}
            />
            <StatCard
              testID="monitor-kpi-inflight"
              label={t("monitor.kpi.inFlight")}
              value={formatNumber(store.summary().callsInFlight)}
            />
            <StatCard
              testID="monitor-kpi-traps"
              label={t("monitor.kpi.traps")}
              value={formatNumber(store.summary().trapsTotal)}
              tone={store.summary().trapsTotal > 0 ? "danger" : "default"}
            />
            <StatCard
              testID="monitor-kpi-memory"
              label={t("monitor.kpi.memoryPeak")}
              value={formatBytes(store.summary().memoryPeakBytes)}
            />
          </View>
          <RuntimeSignal samples={store.samples} t={t} />
        </View>
      </If>

      <If when={!store.initialLoading() && store.rows().length === 0 && !store.error()}>
        <EmptyState
          testID="monitor-empty"
          title={t("monitor.empty.title")}
          hint={t("monitor.empty.hint")}
        />
      </If>
    </Card>
  );
}
