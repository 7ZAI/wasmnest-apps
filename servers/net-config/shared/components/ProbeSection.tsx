import { Text, View } from "nsh";
import { RELAY_DOCTOR_COMMAND } from "../logic";
import type { NetConfigStore } from "../store";
import {
  Button,
  Card,
  ErrorNotice,
  Hint,
  MetaItem,
  MonoText,
  SectionHeader,
  Tag,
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
      <SectionHeader title={t("relay.probe.title")} />

      <View class="flex-row flex-wrap items-center gap-2">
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
          <Tag tone="ok" testID="net-config-probe-ok">
            {t("relay.probe.ok")}
          </Tag>
        </If>
      </View>

      <If when={!store.config()}>
        <Hint testID="net-config-probe-empty">{t("relay.probe.empty")}</Hint>
      </If>

      <If when={!!store.probeReport()}>
        <View testID="net-config-probe-result" class="gap-2 rounded-(--radius) border border-border bg-background p-3">
          <View class="flex-row flex-wrap gap-3">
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
          </View>
        </View>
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

      <View class="rounded-(--radius) border border-border bg-background p-3">
        <MonoText testID="net-config-probe-doctor">
          {RELAY_DOCTOR_COMMAND}
        </MonoText>
      </View>
    </Card>
  );
}
