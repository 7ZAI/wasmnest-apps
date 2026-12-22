import { Text, View } from "nsh";
import type { NetConfigStore } from "../store";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorNotice,
  MetaGrid,
  MetaItem,
  MonoText,
  SectionHeader,
  StatePill,
  StatusText,
} from "../ui";

function accessLabel(store: NetConfigStore): string {
  const mode = store.config()?.accessMode;
  const t = store.t;
  if (mode === "open") return t("relay.current.accessOpen");
  if (mode === "allowlist") return t("relay.current.accessAllowlist");
  return t("relay.current.accessUnknown");
}

function quotaLabel(store: NetConfigStore): string {
  const quota = store.config()?.quota;
  const t = store.t;
  if (!quota) return t("relay.current.quotaUnknown");
  return t("relay.current.quotaValue", {
    bytes: quota.maxCircuitBytes.toLocaleString(),
    secs: quota.maxCircuitDurationSecs.toLocaleString(),
  });
}

function sourceLabel(store: NetConfigStore): string {
  const source = store.config()?.source;
  const t = store.t;
  return source === "text" ? t("relay.current.sourceText") : t("relay.current.sourceJson");
}

export function RelaySection(props: {
  store: NetConfigStore;
  removeOpen: () => boolean;
  setRemoveOpen: (open: boolean) => void;
}) {
  const store = props.store;
  const t = store.t;

  const openRemove = () => {
    if (store.relayBusy()) return;
    props.setRemoveOpen(true);
  };

  const confirmRemove = () => {
    props.setRemoveOpen(false);
    void store.removeConfig();
  };

  return (
    <Card testID="net-config-current-card">
      <SectionHeader
        title={t("relay.current.title")}
        aside={
          <View class="flex-row flex-wrap items-center gap-2">
            <If when={!!store.config()}>
              <StatePill testID="net-config-state-configured">
                {t("relay.state.configured", { count: store.config()?.relayAddrs.length ?? 0 })}
              </StatePill>
            </If>
            <If when={store.relayLoaded() && !store.config() && !store.relayError()}>
              <StatePill tone="muted" testID="net-config-state-empty">
                {t("relay.state.empty")}
              </StatePill>
            </If>
            <If when={store.relayCleared()}>
              <StatusText testID="net-config-relay-cleared">
                {t("relay.import.cleared")}
              </StatusText>
            </If>
          </View>
        }
      />

      <If when={!!store.relayError()}>
        <ErrorNotice
          testID="net-config-load-error"
          message={t("relay.import.loadFailed")}
          detail={store.relayError()}
        />
      </If>

      <If when={store.relayLoaded() && !store.config() && !store.relayError()}>
        <EmptyState
          testID="net-config-current-empty"
          title={t("relay.state.empty")}
          hint={t("overview.emptyHint")}
        />
      </If>

      <If when={!!store.config()}>
        <View testID="net-config-current" class="gap-3">
          <MetaGrid>
            <MetaItem label={t("relay.current.peerId")} mono testID="net-config-current-peer-id">
              {store.config()?.peerId ?? ""}
            </MetaItem>
            <View class="gap-0.5">
              <Text class="text-xs text-muted-foreground">{t("relay.current.fingerprint")}</Text>
              <Text
                testID="net-config-current-fingerprint"
                class="font-mono text-xs text-(--text-secondary)"
              >
                {store.config()?.peerIdSha256 ?? ""}
              </Text>
              <Text testID="net-config-current-verified" class="text-xs text-primary">
                {t("relay.current.verified")}
              </Text>
            </View>
            <MetaItem label={t("relay.current.access")} testID="net-config-current-access">
              {accessLabel(store)}
            </MetaItem>
            <MetaItem label={t("relay.current.quota")} testID="net-config-current-quota">
              {quotaLabel(store)}
            </MetaItem>
            <If when={!!store.config()?.relayVersion}>
              <MetaItem label={t("relay.current.version")} mono>
                {store.config()?.relayVersion ?? ""}
              </MetaItem>
            </If>
            <MetaItem
              label={t("relay.current.importedAt")}
              mono
              testID="net-config-current-imported-at"
            >
              {store.config()?.importedAt ?? ""}
            </MetaItem>
            <MetaItem label={t("relay.current.source")} testID="net-config-current-source">
              {sourceLabel(store)}
            </MetaItem>
            <View class="gap-0.5" style={{ gridColumn: "1 / -1" }}>
              <Text class="text-xs text-muted-foreground">{t("relay.current.addrs")}</Text>
              <View testID="net-config-current-addrs" class="gap-0.5">
                <Each of={store.config()?.relayAddrs ?? []} key={(addr) => addr}>
                  {(addr) => <MonoText>{addr()}</MonoText>}
                </Each>
              </View>
            </View>
          </MetaGrid>

          <View class="flex-row">
            <Button
              variant="danger"
              size="sm"
              testID="net-config-import-clear"
              disabled={store.relayBusy()}
              onPress={openRemove}
            >
              {t("relay.import.clear")}
            </Button>
          </View>
        </View>
      </If>

      <ConfirmDialog
        open={props.removeOpen()}
        onClose={() => props.setRemoveOpen(false)}
        title={t("relay.import.removeConfirmTitle")}
        body={t("relay.import.removeConfirmBody")}
        cancelLabel={t("relay.import.removeConfirmCancel")}
        confirmLabel={t("relay.import.removeConfirmOk")}
        busy={store.relayBusy()}
        onConfirm={confirmRemove}
        testID="net-config-remove-confirm"
        dialogTestID="net-config-remove-confirm-dialog"
        cancelTestID="net-config-remove-confirm-cancel"
        confirmTestID="net-config-remove-confirm-ok"
      />
    </Card>
  );
}
