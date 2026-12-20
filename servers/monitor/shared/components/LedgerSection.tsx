import type { Accessor } from "nsh";
import { platform, Text, View, windowSize } from "nsh";
import { formatBytes, formatNumber, formatRatio } from "../format";
import type { LedgerFilter, MonitorStore } from "../store";
import type { PluginRow } from "../types";
import { Badge, Button, Card, Meter, Section, StatusPill, Tabs } from "../ui";
import {
  memoryRatioOfRow,
  memoryToneOfRow,
  roleText,
  quotaMemoryOfRow,
  stateTone,
  trapTotalOf,
} from "../view";
import { PluginInspector } from "./PluginInspector";
import { SystemPanel } from "./SystemPanel";

function LedgerRow(props: { store: MonitorStore; row: Accessor<PluginRow>; selected: boolean }) {
  const store = props.store;
  const t = store.t;
  const row = () => props.row();
  const ratio = () => memoryRatioOfRow(row());

  return (
    <Button
      variant="ghost"
      selected={props.selected}
      bordered
      testID={`monitor-plugin-${row().id}`}
      accessibilityLabel={`${t("monitor.ledger.select", { name: row().name })}`}
      onPress={() => store.selectedId.set(row().id)}
      layout="column"
      class="w-full gap-1.5 rounded-(--radius) p-3 hover:bg-muted"
    >
      <View class="w-full gap-1.5">
        <View class="flex-row flex-wrap items-center gap-2">
          <StatusPill
            tone={stateTone(row().state)}
            label={t(`monitor.state.${row().state}`)}
            testID={`monitor-state-${row().id}`}
          />
          <Text class="text-sm font-medium text-foreground">{row().name}</Text>
          <If when={!!row().version}>
            <Text class="text-xs text-muted-foreground">{row().version ?? ""}</Text>
          </If>
          <If when={roleText(row().kind, t) !== ""}>
            <Badge testID={`monitor-role-${row().id}`}>{roleText(row().kind, t)}</Badge>
          </If>
          <If when={row().id === store.bridge.params.appId}>
            <Badge>{t("monitor.self")}</Badge>
          </If>
        </View>
        <Text class="text-xs text-muted-foreground">
          {row().id}
        </Text>
        <If when={row().metricsAvailable}>
          <View class="w-full gap-1.5">
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="text-xs tabular-nums text-foreground">
                {formatBytes(row().metrics.memory_current_bytes)}
                <Text class="text-muted-foreground">
                  {` / ${
                    quotaMemoryOfRow(row()) === null
                      ? "—"
                      : formatBytes(quotaMemoryOfRow(row()))
                  }`}
                </Text>
              </Text>
              <Text class="text-xs tabular-nums text-muted-foreground">
                {ratio() === null ? "—" : formatRatio(ratio())}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {t("monitor.ledger.calls", {
                  n: formatNumber(row().metrics.calls_total),
                })}
              </Text>
              <If when={trapTotalOf(row()) > 0}>
                <Text class="text-xs font-medium tabular-nums text-danger-ink">
                  {`${formatNumber(trapTotalOf(row()))} Trap`}
                </Text>
              </If>
            </View>
            <Meter
              ratio={ratio()}
              tone={memoryToneOfRow(row())}
              label={t("monitor.ledger.select", { name: row().name })}
            />
          </View>
        </If>
        <If when={!row().metricsAvailable}>
          <Text class="text-xs text-warning-ink">
            {t("monitor.ledger.metricsUnavailable")}
          </Text>
        </If>
      </View>
    </Button>
  );
}

export function LedgerSection(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;
  const wide = () => platform.desktop && windowSize().width >= 760;

  return (
    <Section testID="monitor-ledger-section">
      <View class="flex-row flex-wrap items-center justify-between gap-3">
        <Text role="header" class="text-base font-semibold text-foreground">
          {t("monitor.ledger.title")}
        </Text>
        <Tabs
          items={store.filterOptions()}
          selected={store.filter()}
          onSelect={(id) => store.filter.set(id as LedgerFilter)}
          accessibilityLabel={t("monitor.filter.aria")}
          testID="monitor-filter-tabs"
        />
      </View>

      <If when={!!store.hostInfoWarning() && !store.error()}>
        <Card class="gap-1">
          <Text class="text-sm text-warning-ink" testID="monitor-host-warning">
            {t("monitor.hostInfoUnavailable")}
          </Text>
          <Text class="text-xs text-muted-foreground">{store.hostInfoWarning()}</Text>
        </Card>
      </If>

      <View class={wide() ? "flex-row items-start gap-4" : "gap-4"}>
        <View class={`gap-4 ${wide() ? "flex-1 min-w-0" : "w-full"}`}>
          <View class="w-full gap-2" testID="monitor-plugin-list">
            <Each of={store.filteredRows()} key={(row) => row.id}>
              {(row) => (
                <LedgerRow
                  store={store}
                  row={row}
                  selected={store.selectedRow()?.id === row().id}
                />
              )}
            </Each>
          </View>
          <If when={store.systems().length > 0}>
            <SystemPanel store={store} />
          </If>
        </View>

        <View class={wide() ? "w-96 shrink-0" : "w-full"}>
          <PluginInspector store={store} row={store.selectedRow} />
        </View>
      </View>
    </Section>
  );
}
