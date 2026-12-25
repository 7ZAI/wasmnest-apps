import type { Accessor } from "nsh";
import { computed, Text, View, windowSize } from "nsh";
import { formatBytes, formatNumber, formatRatio } from "../format";
import type { MonitorStore } from "../store";
import type { PluginRow } from "../types";
import { Badge, Button, FilterPill, Meter, Section, StateDot } from "../ui";
import {
  memoryRatioOfRow,
  memoryToneOfRow,
  roleText,
  quotaMemoryOfRow,
  stateTone,
  trapTotalOf,
  type Tone,
} from "../view";
import { PluginInspector } from "./PluginInspector";
import { SystemPanel } from "./SystemPanel";

function stateTextClass(state: PluginRow["state"]): string {
  switch (state) {
    case "running":
      return "text-success-ink";
    case "degraded":
    case "approval":
      return "text-warning-ink";
    case "error":
      return "text-danger-ink";
    default:
      return "text-(--text-secondary)";
  }
}

function dotTone(state: PluginRow["state"]): Exclude<Tone, "info"> {
  const tone = stateTone(state);
  return tone === "info" ? "neutral" : tone;
}

function LedgerRow(props: { store: MonitorStore; row: Accessor<PluginRow>; selected: boolean }) {
  const store = props.store;
  const t = store.t;
  const row = () => props.row();
  const rowId = computed(() => row().id);
  const rowName = computed(() => row().name);
  const rowVersion = computed(() => row().version ?? "");
  const rowKind = computed(() => row().kind);
  const rowState = computed(() => row().state);
  const metricsAvailable = computed(() => row().metricsAvailable);
  const roleLabel = computed(() => roleText(rowKind(), t));
  const stateLabel = computed(() => t(`monitor.state.${rowState()}`));
  const stateDotTone = computed(() => dotTone(rowState()));
  const isSelf = computed(() => rowId() === store.bridge.params.appId);
  const selectLabel = computed(() => t("monitor.ledger.select", { name: rowName() }));
  const ratio = computed(() => memoryRatioOfRow(row()));
  const memoryText = computed(() => formatBytes(row().metrics.memory_current_bytes));
  const quotaText = computed(() => {
    const quota = quotaMemoryOfRow(row());
    return quota === null ? "—" : formatBytes(quota);
  });
  const callsText = computed(() => formatNumber(row().metrics.calls_total));
  const trapTotal = computed(() => trapTotalOf(row()));
  const memoryTone = computed(() => memoryToneOfRow(row()));

  return (
    <Button
      variant="ghost"
      selected={props.selected}
      testID={`monitor-plugin-${rowId()}`}
      accessibilityLabel={selectLabel()}
      onPress={() => store.selectedId.set(rowId())}
      layout="column"
      class="relative w-full gap-1.5 rounded-(--radius-card) px-4 pt-3.5 pb-3 hover:bg-(--bg-hover)"
    >
      <If when={props.selected}>
        <View
          class="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-[2px] bg-primary"
          accessibilityElementsHidden
        />
      </If>
      <View class="w-full gap-0.5">
        <View class="flex-row items-center gap-2">
          <StateDot tone={stateDotTone()} class="h-2 w-2" />
          <Text
            class="min-w-0 text-[15px] font-semibold leading-[20px] text-foreground"
            style={{ numberOfLines: 1 }}
          >
            {rowName()}
          </Text>
          <If when={rowVersion() !== ""}>
            <Text class="shrink-0 text-[13px] leading-[18px] text-muted-foreground">
              {rowVersion()}
            </Text>
          </If>
          <If when={roleLabel() !== ""}>
            <Badge testID={`monitor-role-${rowId()}`}>{roleLabel()}</Badge>
          </If>
          <If when={isSelf()}>
            <Badge variant="tag">{t("monitor.self")}</Badge>
          </If>
          <Text
            class={`ml-auto shrink-0 text-[13px] leading-[18px] ${stateTextClass(rowState())}`}
            testID={`monitor-state-${rowId()}`}
          >
            {stateLabel()}
          </Text>
        </View>
        <Text
          class="text-[13px] leading-[19px] text-muted-foreground"
          style={{ numberOfLines: 1 }}
        >
          {rowId()}
        </Text>
      </View>

      <If when={metricsAvailable()}>
        <View class="w-full gap-2">
          <View class="mt-0.5 flex-row flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <Text class="text-sm font-medium tabular-nums text-foreground">
              {memoryText()}
              <Text class="font-normal text-(--text-secondary)">
                {` / ${quotaText()}`}
              </Text>
            </Text>
            <Text class="text-sm tabular-nums text-(--text-secondary)">
              {ratio() === null ? "—" : formatRatio(ratio())}
            </Text>
            <Text class="text-sm tabular-nums text-(--text-secondary)">
              {t("monitor.ledger.calls", {
                n: callsText(),
              })}
            </Text>
            <If when={trapTotal() > 0}>
              <Text class="text-sm font-semibold tabular-nums text-danger-ink">
                {`${formatNumber(trapTotal())} Trap`}
              </Text>
            </If>
          </View>
          <Meter
            ratio={ratio()}
            tone={memoryTone()}
            label={selectLabel()}
            size="thin"
          />
        </View>
      </If>
      <If when={!metricsAvailable()}>
        <Text class="text-sm leading-[20px] font-medium text-warning-ink">
          {t("monitor.ledger.metricsUnavailable")}
        </Text>
      </If>
    </Button>
  );
}

function LedgerList(props: { store: MonitorStore }) {
  const store = props.store;
  return (
    <View class="w-full flex-col gap-1.5" testID="monitor-plugin-list">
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
  );
}

export function LedgerSection(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;
  const width = () => windowSize().width;
  const wide = () => width() > 1024;

  return (
    <Section testID="monitor-ledger-section">
      <View class="flex-row flex-wrap items-end justify-between gap-6">
        <View class="flex-col items-start gap-3">
          <Text
            role="header"
            class="text-[30px] font-semibold leading-[33px] tracking-[-0.03em] text-foreground"
          >
            {t("monitor.ledger.title")}
          </Text>
          <View testID="monitor-filter-tabs" class="flex-row flex-wrap gap-1.5">
            <Each of={store.filterOptions()} key={(option) => option.id}>
              {(option) => (
                <FilterPill
                  testID={option().testID}
                  label={option().label}
                  count={option().count}
                  active={store.filter() === option().id}
                  onPress={() => store.filter.set(option().id)}
                />
              )}
            </Each>
          </View>
        </View>
        <If when={!!store.hostInfoWarning() && !store.error()}>
          <View class="max-w-[320px] gap-1">
            <Text
              testID="monitor-host-warning"
              class="text-right text-[13px] leading-[19px] text-(--text-secondary)"
            >
              {t("monitor.hostInfoUnavailable")}
            </Text>
            <Text class="text-right text-[13px] leading-[19px] text-muted-foreground">
              {store.hostInfoWarning() ?? ""}
            </Text>
          </View>
        </If>
      </View>

      <If when={wide()}>
        <View
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(320px, 0.78fr) minmax(0, 1.22fr)",
            gap: 32,
            alignItems: "start",
          }}
        >
          <View class="min-w-0 flex-col gap-7">
            <LedgerList store={store} />
            <If when={store.systems().length > 0}>
              <SystemPanel store={store} />
            </If>
          </View>
          <View class="min-w-0">
            <PluginInspector store={store} row={store.selectedRow} />
          </View>
        </View>
      </If>

      <If when={!wide()}>
        <View class="w-full flex-col gap-7">
          <LedgerList store={store} />
          <View class="min-w-0">
            <PluginInspector store={store} row={store.selectedRow} />
          </View>
          <If when={store.systems().length > 0}>
            <SystemPanel store={store} />
          </If>
        </View>
      </If>
    </Section>
  );
}
