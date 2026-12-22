import { Text, View } from "nsh";
import type { NetConfigStore } from "../store";

function Stat(props: {
  label: string;
  value: string;
  tone?: "ok" | "muted" | "bad";
  mono?: boolean;
  testID: string;
  first?: boolean;
  stacked: () => boolean;
}) {
  return (
    <View
      class={`min-w-0 gap-1.5 px-5 py-4 ${
        props.first ? "" : props.stacked() ? "border-t border-border" : "border-l border-border"
      }`}
    >
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text
        testID={props.testID}
        class={`text-sm font-semibold leading-snug ${
          props.tone === "ok"
            ? "text-success-ink"
            : props.tone === "muted"
              ? "text-muted-foreground"
              : props.tone === "bad"
                ? "text-danger-ink"
                : "text-foreground"
        } ${props.mono ? "font-mono tabular-nums" : ""}`}
      >
        {props.value}
      </Text>
    </View>
  );
}

/** 一屏概览（Tauri `.nc-overview`）：三列统计卡，≤640pt 堆叠为单列。 */
export function Overview(props: { store: NetConfigStore; stacked: () => boolean }) {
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
    <View
      testID="net-config-overview"
      class="overflow-hidden rounded-(--radius-card) border border-border bg-card"
      style={{
        display: "grid",
        gridTemplateColumns: props.stacked() ? "minmax(0, 1fr)" : "repeat(3, minmax(0, 1fr))",
      }}
    >
      <Stat
        label={t("overview.relay")}
        value={relaySummary()}
        tone={store.config() ? "ok" : "muted"}
        testID="net-config-overview-relay"
        first
        stacked={props.stacked}
      />
      <Stat
        label={t("overview.wan")}
        value={`${store.allowedWanCount()} / ${store.wanRows().length}`}
        mono
        testID="net-config-overview-wan"
        stacked={props.stacked}
      />
      <Stat
        label={t("overview.probe")}
        value={probeSummary()}
        tone={store.probeFailure() ? "bad" : undefined}
        testID="net-config-overview-probe"
        stacked={props.stacked}
      />
    </View>
  );
}
