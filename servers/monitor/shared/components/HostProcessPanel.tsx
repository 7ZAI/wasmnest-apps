import { Text, View } from "nsh";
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
import { Card, Section, SectionHeader } from "../ui";

export function HostProcessPanel(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;
  const metrics = () => store.hostProcess();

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
    options: { muted?: boolean; wide?: boolean } = {},
  ) => (
    <Card testID={testID} class={`gap-1 ${options.wide ? "min-w-64 flex-1" : "min-w-36 flex-1"}`}>
      <Text class="text-xs text-muted-foreground">{label}</Text>
      <Text
        class={`text-xl font-semibold tabular-nums ${
          options.muted ? "text-muted-foreground" : "text-foreground"
        }`}
      >
        {value}
      </Text>
      <Text class="text-xs text-muted-foreground">{note}</Text>
    </Card>
  );

  return (
    <Section testID="monitor-process">
      <SectionHeader title={t("monitor.process.title")} />
      <If when={!metrics()}>
        <Card testID="monitor-process-unavailable">
          <Text class="text-sm text-muted-foreground">
            {t("monitor.process.unavailable")}
          </Text>
        </Card>
      </If>
      <If when={!!metrics() && metrics()?.available !== true}>
        <Card testID="monitor-process-unavailable">
          <Text class="text-sm text-muted-foreground">
            {t("monitor.process.notSampled")}
            <If when={!!metrics()?.reason}>{` · ${metrics()?.reason ?? ""}`}</If>
          </Text>
        </Card>
      </If>
      <If when={metrics()?.available === true}>
        <View class="gap-3">
          <View class="flex-row flex-wrap gap-3">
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
            <Card testID="monitor-process-tree" class="min-w-64 flex-1 gap-2">
              <Text class="text-xs text-muted-foreground">{t("monitor.process.scope.tree")}</Text>
              <Text class="text-xl font-semibold tabular-nums text-foreground">
                {pssText(metrics()?.tree)}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {noteOf(metrics()?.tree, true)}
              </Text>
              <If when={webviewPresent()}>
                <View class="h-1.5 overflow-hidden rounded-full bg-muted">
                  <View
                    class="h-full rounded-full bg-info"
                    style={{
                      width: `${
                        webviewShare() === null ? 0 : Math.min(1, Math.max(0, webviewShare() ?? 0)) * 100
                      }%`,
                    }}
                  />
                </View>
                <Text class="text-sm text-info-ink">
                  {webviewShare() === null ? "—" : formatRatio(webviewShare())}{" "}
                  {t("monitor.process.webviewShare")}
                </Text>
              </If>
            </Card>
          </View>

          <If when={detailRows().length > 0}>
            <Card testID="monitor-process-details" class="gap-2">
              <Text class="text-sm font-medium text-foreground">
                {t("monitor.process.details")}
              </Text>
              <Each of={detailRows()} key={(sample) => String(sample.pid)}>
                {(sample) => (
                  <View class="flex-row items-center gap-3">
                    <Text class="w-40 text-sm text-foreground">
                      {sample().name || `pid ${sample().pid}`}
                    </Text>
                    <Text class="w-24 text-right text-sm tabular-nums text-foreground">
                      {rowPss(sample())}
                    </Text>
                    <Text class="w-16 text-right text-xs tabular-nums text-muted-foreground">
                      {rowCpu(sample())}
                    </Text>
                    <View class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <View
                        class="h-full rounded-full bg-info"
                        style={{ width: `${rowCpuScale(sample()) * 100}%` }}
                      />
                    </View>
                  </View>
                )}
              </Each>
            </Card>
          </If>

          <Text class="text-xs text-muted-foreground" testID="monitor-process-hint">
            {cpuHint() ?? t("monitor.process.noCores")}
          </Text>
        </View>
      </If>
    </Section>
  );
}
