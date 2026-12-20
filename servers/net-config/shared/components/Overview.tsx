import { Text, View } from "nsh";
import type { NetConfigStore } from "../store";
import { Card } from "../ui";

/** 一屏概览：中继配置、允许外网的业务数与连通性摘要。 */
export function Overview(props: { store: NetConfigStore; wide: () => boolean }) {
  const store = props.store;
  const t = store.t;

  const relaySummary = () =>
    store.config()
      ? t("relay.state.configured", { count: store.config()?.relayAddrs.length ?? 0 })
      : t("relay.state.empty");

  const probeSummary = () => {
    const report = store.probeReport();
    if (report) {
      return report.rttMs === null
        ? t("relay.probe.resultRttUnknown")
        : `${report.rttMs} ms`;
    }
    const failure = store.probeFailure();
    if (failure) return t(failure.key);
    return t("overview.notTested");
  };

  return (
    <Card testID="net-config-overview">
      <View class={props.wide() ? "flex-row gap-4" : "gap-3"}>
        <View class="min-w-0 flex-1 gap-1">
          <Text class="text-xs text-muted-foreground">{t("overview.relay")}</Text>
          <Text
            testID="net-config-overview-relay"
            class={`text-sm font-semibold ${store.config() ? "text-success-ink" : "text-muted-foreground"}`}
          >
            {relaySummary()}
          </Text>
        </View>
        <View class="min-w-0 flex-1 gap-1">
          <Text class="text-xs text-muted-foreground">{t("overview.wan")}</Text>
          <Text testID="net-config-overview-wan" class="text-sm font-semibold tabular-nums text-foreground">
            {`${store.allowedWanCount()} / ${store.wanRows().length}`}
          </Text>
        </View>
        <View class="min-w-0 flex-1 gap-1">
          <Text class="text-xs text-muted-foreground">{t("overview.probe")}</Text>
          <Text
            testID="net-config-overview-probe"
            class={`text-sm font-semibold ${store.probeFailure() ? "text-danger-ink" : "text-foreground"}`}
          >
            {probeSummary()}
          </Text>
        </View>
      </View>
    </Card>
  );
}
