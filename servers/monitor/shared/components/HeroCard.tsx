import type { Accessor } from "nsh";
import { computed, Text, View, windowSize } from "nsh";
import { formatBytes, formatNumber, formatUnixTime } from "../format";
import type { MonitorStore } from "../store";
import { Button } from "../ui";
import { RuntimeSignal } from "./RuntimeSignal";

function heroDotTone(tone: string): string {
  switch (tone) {
    case "success":
      return "bg-success";
    case "warning":
      return "bg-warning";
    case "danger":
      return "bg-destructive";
    default:
      return "bg-muted-foreground";
  }
}

export function HeroCard(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;
  const width = () => windowSize().width;
  const isNarrow = () => width() <= 760;
  const wrapPad = () => (width() <= 1024 ? "px-6" : "px-8");
  const vitalColumns = () => (isNarrow() ? 2 : width() <= 1024 ? 3 : 5);
  const titleSize = () => {
    if (isNarrow()) return Math.max(40, Math.min(54, Math.round(width() * 0.082)));
    return Math.max(44, Math.min(62, Math.round(width() * 0.046)));
  };
  const titleLine = () => Math.round(titleSize() * (isNarrow() ? 1.04 : 1.02));

  const localeTag = () => (store.locale() === "en" ? "en-US" : "zh-CN");
  const updatedText = computed(() => {
    const updated = store.lastUpdated();
    return updated === null
      ? t("monitor.never")
      : t("monitor.updated", { time: formatUnixTime(updated / 1000, localeTag()) });
  });
  const runningText = computed(() => (store.statesKnown() ? String(store.runningCount()) : "—"));
  const rowCount = computed(() => store.rows().length);
  const pluginsValue = computed(() => formatNumber(store.summary().pluginCount));
  const pluginsNote = computed(() =>
    t("monitor.kpi.pluginsValue", {
      running: runningText(),
      total: store.summary().pluginCount,
    }),
  );
  const pluginsWarning = computed(() =>
    store.unavailableCount() > 0
      ? t("monitor.kpi.pluginsUnavailable", { n: store.unavailableCount() })
      : undefined,
  );
  const callsValue = computed(() => formatNumber(store.summary().callsTotal));
  const inFlightValue = computed(() => formatNumber(store.summary().callsInFlight));
  const trapsValue = computed(() => formatNumber(store.summary().trapsTotal));
  const trapsDanger = computed(() => store.summary().trapsTotal > 0);
  const memoryPeakValue = computed(() => formatBytes(store.summary().memoryPeakBytes));
  const heroLead = computed(() => {
    if (store.error()) {
      return rowCount() > 0 ? t("monitor.hero.stale") : t("monitor.error.title");
    }
    if (store.initialLoading()) return t("monitor.loading");
    if (rowCount() === 0) return t("monitor.empty.title");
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
    if (store.error() && rowCount() > 0) return t("monitor.hero.proofStale");
    if (store.error()) return t("monitor.error.hint");
    if (store.initialLoading()) return "";
    if (rowCount() === 0) return t("monitor.empty.hint");
    if (!store.statesKnown() && store.hostInfoWarning()) return t("monitor.hero.proofUnknown");
    return "";
  });
  const heroTone = computed(() => {
    if (store.error()) return "danger";
    if (store.initialLoading() || rowCount() === 0) return "neutral";
    const summary = store.alertSummary();
    if (summary.critical > 0) return "danger";
    if (summary.warning > 0 || store.attentionCount() > 0) return "warning";
    if (!store.statesKnown()) return "warning";
    return "success";
  });
  const empty = () => !store.initialLoading() && rowCount() === 0 && !store.error();

  const vital = (
    testID: string,
    value: string,
    label: string,
    options: { note?: string; warningNote?: string; danger?: boolean } = {},
  ) => (
    <View testID={testID} class="min-w-0 flex-col">
      <Text
        class={`text-[30px] font-semibold leading-[33px] tracking-[-0.03em] tabular-nums ${
          options.danger ? "text-destructive" : "text-primary-foreground"
        }`}
      >
        {value}
      </Text>
      <Text class="mt-1.5 text-sm leading-5 text-primary-foreground/75">{label}</Text>
      {options.note ? (
        <Text class="mt-1 text-[13px] leading-[18px] text-primary-foreground/75">
          {options.note}
        </Text>
      ) : null}
      {options.warningNote ? (
        <Text class="mt-1 text-[13px] leading-[18px] text-warning">{options.warningNote}</Text>
      ) : null}
    </View>
  );

  return (
    <View class="w-full bg-primary" testID="monitor-hero">
      <View
        class={`mx-auto w-full max-w-[1240px] flex-col ${wrapPad()} ${
          isNarrow() ? "pt-8 pb-[30px]" : "pt-[38px] pb-10"
        }`}
      >
        <View class="flex-row flex-wrap items-start justify-between gap-x-10 gap-y-6">
          <View class="min-w-0 flex-1 gap-1">
            <If when={heroLead() !== ""}>
              <View class="flex-row items-center gap-4">
                <View
                  class={`h-[11px] w-[11px] shrink-0 rounded-full ${heroDotTone(heroTone())}`}
                  accessibilityElementsHidden
                />
                <Text
                  testID={empty() ? "monitor-empty" : "monitor-hero-lead"}
                  class="font-semibold tracking-[-0.04em] text-primary-foreground"
                  style={{ fontSize: titleSize(), lineHeight: titleLine() }}
                >
                  {heroLead()}
                </Text>
              </View>
            </If>
            <If when={heroProof() !== ""}>
              <Text
                class="max-w-[520px] text-[15px] leading-[24px] text-primary-foreground/75"
                style={{ marginTop: heroLead() !== "" ? 22 : 0 }}
              >
                {heroProof()}
              </Text>
            </If>
          </View>

          <View class={`flex-row flex-wrap items-center gap-x-[18px] gap-y-2.5 ${isNarrow() ? "justify-start pt-0" : "justify-end pt-2"}`}>
            <If when={!store.error() && store.lastUpdated() !== null}>
              <View testID="monitor-live" class="flex-row items-center gap-[7px]">
                <View
                  class="h-[7px] w-[7px] shrink-0 rounded-full bg-success"
                  accessibilityElementsHidden
                />
                <Text class="text-sm leading-5 text-primary-foreground">{t("monitor.live")}</Text>
              </View>
            </If>
            <If when={!!store.error() && rowCount() > 0}>
              <View testID="monitor-stale" class="flex-row items-center gap-[7px]">
                <View
                  class="h-2 w-2 shrink-0 rounded-full bg-warning"
                  accessibilityElementsHidden
                />
                <Text class="text-sm leading-5 text-primary-foreground">{t("monitor.stale")}</Text>
              </View>
            </If>
            <Text
              class="text-[13px] tabular-nums text-primary-foreground/75"
              testID="monitor-updated"
            >
              {updatedText()}
            </Text>
            <Button
              variant="contrast"
              testID="monitor-refresh"
              busy={store.manualRefreshing()}
              loadingGlyph
              onPress={() => {
                void store.manualRefresh();
              }}
              class="min-h-10 gap-2 rounded-(--radius-button) px-4"
            >
              {store.manualRefreshing() ? t("monitor.refreshing") : t("monitor.refresh")}
            </Button>
          </View>
        </View>

        <If when={!!store.error()}>
          <View
            testID="monitor-error"
            role="alert"
            class="mt-7 flex-row flex-wrap items-center justify-between gap-5 rounded-(--radius-card) bg-destructive/20 px-5 py-[18px]"
          >
            <Text class="text-[15px] leading-[23px] text-primary-foreground">
              {store.error() ?? ""}
            </Text>
            <Button
              variant="contrast"
              testID="monitor-error-retry"
              onPress={() => {
                void store.refresh();
              }}
              class="min-h-10 rounded-(--radius-button) px-4"
            >
              {t("monitor.error.retry")}
            </Button>
          </View>
        </If>

        <If when={store.initialLoading()}>
          <View testID="monitor-loading" class="mt-[38px] gap-3">
            <View class="h-4 w-40 rounded bg-primary-foreground/15" />
            <View class="h-[150px] w-full rounded-(--radius-card) bg-primary-foreground/10" />
          </View>
        </If>

        <If when={!store.initialLoading() && rowCount() > 0}>
          <View class="mt-[38px]">
            <RuntimeSignal samples={store.samples} t={t} />
          </View>
          <View
            testID="monitor-kpis"
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${vitalColumns()}, minmax(0, 1fr))`,
              gap: isNarrow() ? 22 : 28,
              marginTop: 30,
            }}
          >
            {vital(
              "monitor-kpi-plugins",
              pluginsValue(),
              t("monitor.kpi.plugins"),
              {
                note: pluginsNote(),
                warningNote: pluginsWarning(),
              },
            )}
            {vital(
              "monitor-kpi-calls",
              callsValue(),
              t("monitor.kpi.calls"),
            )}
            {vital(
              "monitor-kpi-inflight",
              inFlightValue(),
              t("monitor.kpi.inFlight"),
            )}
            {vital(
              "monitor-kpi-traps",
              trapsValue(),
              t("monitor.kpi.traps"),
              { danger: trapsDanger() },
            )}
            {vital(
              "monitor-kpi-memory",
              memoryPeakValue(),
              t("monitor.kpi.memoryPeak"),
            )}
          </View>
        </If>

      </View>
    </View>
  );
}
