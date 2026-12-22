import { Text, View, windowSize } from "nsh";
import {
  formatBytes,
  formatNumber,
  formatPercent,
  formatRatio,
  isFiniteNumber,
  usageRatio,
} from "../format";
import type { MonitorStore } from "../store";
import type { HostProcessMetrics, ProcessSample, ProcessScope } from "../types";
import { Meter, Section, SectionHeader } from "../ui";

export function HostProcessPanel(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;
  const metrics = () => store.hostProcess();
  const width = () => windowSize().width;
  const columns = () => (width() <= 760 ? 1 : width() <= 1024 ? 2 : 4);

  const webview = () => metrics()?.webview;
  const webviewPresent = () => webview()?.present === true;
  const webviewShare = () =>
    usageRatio(webview()?.pssBytes ?? null, metrics()?.tree?.pssBytes ?? null);
  const cpuHint = () => {
    const cores = metrics()?.cores;
    return typeof cores === "number" && cores > 0
      ? t("monitor.process.cpuCores", { n: cores })
      : null;
  };
  const detailRows = (): ProcessSample[] => {
    const value = metrics();
    if (!value || !value.available) return [];
    return [...(value.webview?.processes ?? []), ...(value.otherChildren?.processes ?? [])].sort(
      (a, b) => a.pid - b.pid,
    );
  };
  const pssText = (scope: ProcessScope | null | undefined) =>
    formatBytes(scope?.pssBytes ?? null);
  const rssText = (scope: ProcessScope | null | undefined) =>
    formatBytes(scope?.rssBytes ?? null);
  const cpuText = (scope: ProcessScope | null | undefined) =>
    formatPercent(scope?.cpuPercent ?? null);
  const noteOf = (scope: ProcessScope | null | undefined, withCount = false) => {
    const parts = [
      `${t("monitor.process.rss")} ${rssText(scope)}`,
      metrics()?.cpuWindowMs === null
        ? t("monitor.process.cpuPending")
        : `${t("monitor.process.cpu")} ${cpuText(scope)}`,
    ];
    if (withCount) {
      parts.push(t("monitor.process.nProcesses", { n: formatNumber(scope?.processCount) }));
    }
    return parts.join(" · ");
  };
  const rowPss = (sample: ProcessSample) =>
    formatBytes(sample.pssBytes ?? sample.rssBytes ?? null);
  const rowCpu = (sample: ProcessSample) => formatPercent(sample.cpuPercent ?? null);
  const rowCpuScale = (sample: ProcessSample) => {
    const cpu = sample.cpuPercent;
    if (!isFiniteNumber(cpu) || cpu <= 0) return 0;
    return Math.min(1, cpu / 100);
  };

  const card = (
    label: string,
    value: string,
    note: string,
    testID: string,
    options: { muted?: boolean } = {},
  ) => (
    <View
      testID={testID}
      class="min-w-0 flex-col gap-1.5 rounded-(--radius-card) bg-card px-5 pt-[18px] pb-4"
    >
      <Text class="text-xs uppercase tracking-[0.08em] text-muted-foreground">{label}</Text>
      <Text
        class={`text-[30px] font-semibold leading-[33px] tracking-[-0.03em] tabular-nums ${
          options.muted ? "text-(--text-secondary)" : "text-foreground"
        }`}
      >
        {value}
      </Text>
      <Text class="text-[12.5px] leading-[18px] text-(--text-secondary)">{note}</Text>
    </View>
  );

  return (
    <Section testID="monitor-process">
      <SectionHeader title={t("monitor.process.title")} />
      <If when={!metrics()}>
        <Text
          testID="monitor-process-unavailable"
          class="text-[13px] leading-[19px] text-(--text-secondary)"
        >
          {t("monitor.process.unavailable")}
        </Text>
      </If>
      <If when={!!metrics() && metrics()?.available !== true}>
        <Text
          testID="monitor-process-unavailable"
          class="text-[13px] leading-[19px] text-(--text-secondary)"
        >
          {t("monitor.process.notSampled")}
          <If when={!!metrics()?.reason}>{` · ${metrics()?.reason ?? ""}`}</If>
        </Text>
      </If>
      <If when={metrics()?.available === true}>
        <View class="gap-[18px]">
          <View
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${columns()}, minmax(0, 1fr))`,
              gap: 12,
            }}
          >
            {card(
              t("monitor.process.scope.self"),
              pssText(metrics()?.self),
              `${t("monitor.process.pss")} · ${noteOf(metrics()?.self)}`,
              "monitor-process-self",
            )}
            {card(
              t("monitor.process.scope.webview"),
              webviewPresent()
                ? pssText(webview())
                : t("monitor.process.webviewAbsentShort"),
              webviewPresent()
                ? noteOf(webview(), true)
                : t("monitor.process.webviewAbsent"),
              "monitor-process-webview",
              { muted: !webviewPresent() },
            )}
            {card(
              t("monitor.process.scope.other"),
              pssText(metrics()?.otherChildren),
              (metrics()?.otherChildren?.processCount ?? 0) === 0
                ? t("monitor.process.noOtherChildren")
                : noteOf(metrics()?.otherChildren, true),
              "monitor-process-other",
            )}
            <View
              testID="monitor-process-tree"
              class="min-w-0 flex-col gap-1.5 rounded-(--radius-card) bg-card px-5 pt-[18px] pb-4"
            >
              <Text class="text-xs uppercase tracking-[0.08em] text-muted-foreground">
                {t("monitor.process.scope.tree")}
              </Text>
              <Text class="text-[30px] font-semibold leading-[33px] tracking-[-0.03em] tabular-nums text-foreground">
                {pssText(metrics()?.tree)}
              </Text>
              <Text class="text-[12.5px] leading-[18px] text-(--text-secondary)">
                {noteOf(metrics()?.tree, true)}
              </Text>
              <If when={webviewPresent()}>
                <Meter
                  ratio={webviewShare()}
                  tone="ok"
                  label={t("monitor.process.webviewShare")}
                  size="thin"
                  class="mt-1.5"
                />
                <Text class="text-[13px] tabular-nums text-success-ink">
                  {webviewShare() === null ? "—" : formatRatio(webviewShare())}{" "}
                  <Text class="text-[13px] text-(--text-secondary)">
                    {t("monitor.process.webviewShare")}
                  </Text>
                </Text>
              </If>
            </View>
          </View>

          <If when={detailRows().length > 0}>
            <View testID="monitor-process-details" class="gap-2.5">
              <Text class="text-xs uppercase tracking-[0.08em] text-muted-foreground">
                {t("monitor.process.details")}
              </Text>
              <View class="gap-2">
                <Each of={detailRows()} key={(sample) => String(sample.pid)}>
                  {(sample) => (
                    <View
                      style={{
                        display: "grid",
                        gridTemplateColumns: "minmax(120px, 1.1fr) auto auto minmax(80px, 1fr)",
                        alignItems: "center",
                        gap: 12,
                      }}
                    >
                      <Text
                        class="text-[13px] text-foreground"
                        style={{ numberOfLines: 1 }}
                      >
                        {sample().name || `pid ${sample().pid}`}
                      </Text>
                      <Text class="text-[13px] tabular-nums text-foreground">
                        {rowPss(sample())}
                      </Text>
                      <Text class="text-[13px] tabular-nums text-(--text-secondary)">
                        {rowCpu(sample())}
                      </Text>
                      <View class="h-[3px] w-full overflow-hidden rounded-[2px] bg-(--bg-hover)">
                        <View
                          class="h-full rounded-[2px] bg-success-ink opacity-70"
                          style={{ width: `${rowCpuScale(sample()) * 100}%` }}
                        />
                      </View>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <Text
            class="text-[12.5px] leading-[19px] text-muted-foreground"
            testID="monitor-process-hint"
          >
            {cpuHint() ?? t("monitor.process.noCores")}
          </Text>
        </View>
      </If>
    </Section>
  );
}
