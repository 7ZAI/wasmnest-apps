import { Text, View } from "nsh";
import { effectiveAllowWan } from "../logic";
import type { NetConfigStore } from "../store";
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorNotice,
  Hint,
  MonoText,
  SectionHeader,
  StatusText,
  Switch,
  Tag,
} from "../ui";

export function WanPolicySection(props: {
  store: NetConfigStore;
  orphanOpen: () => boolean;
  setOrphanOpen: (open: boolean) => void;
}) {
  const store = props.store;
  const t = store.t;

  const openOrphans = () => {
    if (store.wanBusy() || store.wanOrphanRows().length === 0) return;
    props.setOrphanOpen(true);
  };

  const confirmOrphans = () => {
    props.setOrphanOpen(false);
    void store.pruneOrphans();
  };

  return (
    <Card testID="net-config-wan">
      <SectionHeader
        title={t("wan.title")}
        aside={
          <Tag testID="net-config-wan-count">
            {`${store.allowedWanCount()} / ${store.wanRows().length}`}
          </Tag>
        }
      />

      <If when={!!store.wanError()}>
        <ErrorNotice
          testID="net-config-wan-error"
          message={t("error.body", { message: store.wanError() ?? "" })}
        />
      </If>

      <If when={!!store.wanHostsError()}>
        <View class="gap-1" testID="net-config-wan-hosts-unavailable">
          <Text class="text-xs text-warning-ink">{t("wan.hostsUnavailable")}</Text>
          <MonoText class="text-warning-ink">{store.wanHostsError() ?? ""}</MonoText>
        </View>
      </If>

      <If when={store.wanRows().length === 0 && store.wanOrphanRows().length === 0}>
        <Hint testID="net-config-wan-empty">{t("wan.empty")}</Hint>
      </If>

      <If when={store.wanRows().length > 0}>
        <View class="gap-2">
          <Each of={store.wanRows()} key={(row) => row.pluginId}>
            {(row) => (
              <View
                testID={`net-config-wan-row-${row().pluginId}`}
                class="flex-row flex-wrap items-center justify-between gap-4 rounded-(--radius-button) bg-(--bg-hover) px-3.5 py-3"
              >
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text
                    testID={`net-config-wan-name-${row().pluginId}`}
                    class="text-sm font-semibold text-foreground"
                  >
                    {row().name}
                  </Text>
                  <MonoText class="text-muted-foreground">{row().pluginId}</MonoText>
                </View>
                <View class="flex-row flex-wrap items-center gap-3">
                  <Tag
                    testID={`net-config-wan-state-${row().pluginId}`}
                    dot
                    tone={effectiveAllowWan(row().entry) ? "ok" : "muted"}
                  >
                    {effectiveAllowWan(row().entry) ? t("wan.state.allowed") : t("wan.state.blocked")}
                  </Tag>
                  <Text
                    testID={`net-config-wan-updated-${row().pluginId}`}
                    class="text-xs tabular-nums text-muted-foreground"
                  >
                    {row().entry.updatedAt || "—"}
                  </Text>
                  <Switch
                    testID={`net-config-wan-toggle-${row().pluginId}`}
                    checked={effectiveAllowWan(row().entry)}
                    disabled={store.wanBusy()}
                    accessibilityLabel={t("wan.switchLabel")}
                    onChange={(checked) => {
                      void store.setWan(row().pluginId, checked);
                    }}
                  />
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={store.wanOrphanRows().length > 0}>
        <View
          testID="net-config-wan-orphans"
          class="gap-2 rounded-(--radius-button) border border-dashed border-(--border-strong) bg-card px-3.5 py-3"
        >
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-xs font-semibold text-(--text-secondary)">
              {t("wan.orphanTitle")}
            </Text>
            <Tag>{String(store.wanOrphanRows().length)}</Tag>
          </View>
          <Hint>{t("wan.orphanHint", { count: store.wanOrphanRows().length })}</Hint>
          <Each of={store.wanOrphanRows()} key={(row) => row.pluginId}>
            {(row) => (
              <View
                testID={`net-config-wan-orphan-row-${row().pluginId}`}
                class="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1"
              >
                <MonoText class="text-muted-foreground">{row().pluginId}</MonoText>
                <Text class="text-xs tabular-nums text-muted-foreground">
                  {row().entry.updatedAt || "—"}
                </Text>
              </View>
            )}
          </Each>
          <View class="flex-row">
            <Button
              size="sm"
              variant="danger"
              testID="net-config-wan-orphan-clear"
              disabled={store.wanBusy()}
              onPress={openOrphans}
            >
              {t("wan.orphanClear")}
            </Button>
          </View>
        </View>
      </If>

      <If when={store.wanClearedCount() > 0}>
        <StatusText testID="net-config-wan-orphans-cleared">
          {t("wan.orphanCleared", { count: store.wanClearedCount() })}
        </StatusText>
      </If>

      <ConfirmDialog
        open={props.orphanOpen()}
        onClose={() => props.setOrphanOpen(false)}
        title={t("wan.orphanConfirmTitle")}
        body={t("wan.orphanConfirmBody", { count: store.wanOrphanRows().length })}
        cancelLabel={t("wan.orphanConfirmCancel")}
        confirmLabel={t("wan.orphanConfirmOk")}
        busy={store.wanBusy()}
        onConfirm={confirmOrphans}
        testID="net-config-wan-orphan-confirm"
        dialogTestID="net-config-wan-orphan-confirm-dialog"
        cancelTestID="net-config-wan-orphan-confirm-cancel"
        confirmTestID="net-config-wan-orphan-confirm-ok"
      />
    </Card>
  );
}
