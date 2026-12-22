import { Scroll, Text, View } from "nsh";
import { RELAY_DOCTOR_COMMAND } from "../logic";
import type { NetConfigStore } from "../store";
import {
  Button,
  Card,
  Disclosure,
  ErrorNotice,
  Hint,
  MetaGrid,
  MetaItem,
  MonoText,
  StatusText,
} from "../ui";

export function ProbeSection(props: { store: NetConfigStore }) {
  const store = props.store;
  const t = store.t;

  const rttText = () => {
    const report = store.probeReport();
    if (!report) return "";
    return report.rttMs === null ? t("relay.probe.resultRttUnknown") : `${report.rttMs} ms`;
  };

  return (
    <Card testID="net-config-probe">
      <Disclosure title={t("relay.probe.title")} testID="net-config-probe-toggle">
        <View class="flex-row flex-wrap items-center gap-2.5">
          <Button
            size="sm"
            variant="secondary"
            testID="net-config-probe-button"
            disabled={store.probeRunning() || store.relayBusy() || !store.config()}
            busy={store.probeRunning()}
            onPress={() => void store.runProbe()}
          >
            {store.probeRunning() ? t("relay.probe.running") : t("relay.probe.action")}
          </Button>
          <If when={!!store.probeReport()}>
            <StatusText testID="net-config-probe-ok">{t("relay.probe.ok")}</StatusText>
          </If>
        </View>

        <If when={!store.config()}>
          <Hint testID="net-config-probe-empty">{t("relay.probe.empty")}</Hint>
        </If>

        <If when={!!store.probeReport()}>
          <MetaGrid testID="net-config-probe-result">
            <MetaItem label={t("relay.probe.resultAddr")} mono>
              {store.probeReport()?.addr ?? ""}
            </MetaItem>
            <MetaItem label={t("relay.probe.resultPeerId")} mono>
              {store.probeReport()?.peerId ?? ""}
            </MetaItem>
            <MetaItem label={t("relay.probe.resultRtt")} testID="net-config-probe-rtt">
              {rttText()}
            </MetaItem>
            <MetaItem label={t("relay.probe.resultHandshake")}>
              {`${store.probeReport()?.handshakeMs ?? 0} ms`}
            </MetaItem>
            <MetaItem label={t("relay.probe.resultCheckedAt")} mono>
              {store.probeReport()?.checkedAt ?? ""}
            </MetaItem>
          </MetaGrid>
        </If>

        <If when={!!store.probeFailure()}>
          <ErrorNotice
            testID="net-config-probe-error"
            message={t(store.probeFailure()?.key ?? "")}
            detail={store.probeFailure()?.detail ?? null}
          />
        </If>

        <If when={store.probeUnsupported()}>
          <Text class="text-xs text-warning-ink" testID="net-config-probe-unsupported">
            {t("relay.probe.unsupported")}
          </Text>
        </If>

        <Scroll class="max-h-80 rounded-[8px] border border-(--bg-hover) bg-card p-3">
          <MonoText testID="net-config-probe-doctor">
            {RELAY_DOCTOR_COMMAND}
          </MonoText>
        </Scroll>
      </Disclosure>
    </Card>
  );
}
