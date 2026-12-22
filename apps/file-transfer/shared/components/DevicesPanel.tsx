/** Device discovery list shared by desktop panel and mobile discover tab. */
import { List, Text, View } from "nsh";
import type { FileTransferStore } from "../store";
import type { DeviceRow } from "../deviceState";
import { Button, Hint, Notice, Tag } from "../ui";

const DIAL_ERROR_KEYS: Record<string, string> = {
  denied: "transfer.devices.denied",
  "no-endpoint": "transfer.devices.errorNoEndpoint",
  "relay-disabled": "transfer.devices.errorRelayDisabled",
  "relay-unreachable": "transfer.devices.errorRelayUnreachable",
  "lan-unreachable": "transfer.devices.unreachable",
  timeout: "transfer.devices.errorTimeout",
  unknown: "transfer.devices.errorUnknown",
};

function shortId(nodeId: string): string {
  return nodeId.slice(0, 8);
}

function dialErrorText(store: FileTransferStore, row: DeviceRow): string {
  const failure = row.dialError;
  if (!failure) return "";
  if (failure.code === "unknown" && failure.detail) {
    return store.t("transfer.devices.errorUnknown", { detail: failure.detail });
  }
  return store.t(DIAL_ERROR_KEYS[failure.code] ?? "transfer.devices.errorUnknown");
}

function modeLabelKey(row: DeviceRow): string {
  if (row.connectionModes === "both") return "transfer.devices.modeBoth";
  if (row.connectionModes === "lan") return "transfer.devices.modeLanOnly";
  if (row.connectionModes === "wan") return "transfer.devices.modeWanOnly";
  return "transfer.devices.modeNone";
}

function transportLabel(store: FileTransferStore, transport: string | null): string {
  if (transport === "lan-direct") return store.t("transfer.devices.transportLan");
  if (transport === "wan-relay") return store.t("transfer.devices.transportWan");
  return "";
}

function statusMeta(store: FileTransferStore, row: DeviceRow): string {
  if (row.status === "connected") {
    const base = store.t("transfer.devices.connected");
    const addr = transportLabel(store, row.transport);
    return [base, row.addr, addr].filter(Boolean).join(" · ");
  }
  if (row.status === "connecting") return store.t("transfer.devices.connectingHint");
  if (row.recent) return [store.t("transfer.devices.recentSeen"), row.addr].filter(Boolean).join(" · ");
  return [store.t("transfer.devices.online"), row.addr].filter(Boolean).join(" · ");
}

function DeviceActions(props: { store: FileTransferStore; row: DeviceRow }) {
  const store = props.store;
  const row = props.row;
  const short = shortId(row.nodeId);
  return (
    <View class="flex-row flex-wrap items-center gap-1.5">
      <Button
        size="sm"
        variant="secondary"
        testID={`ft-dev-send-${short}`}
        disabled={!row.fileTransfer || row.status === "connecting"}
        accessibilityLabel={store.t("transfer.devices.sendFile")}
        onPress={() => void store.sendToDevice(row.nodeId)}
      >
        {store.t("transfer.devices.sendFile")}
      </Button>
      <If when={row.status === "connected"}>
        <If when={!row.isActive}>
          <Button
            size="sm"
            variant="secondary"
            testID={`ft-dev-active-${short}`}
            onPress={() => void store.switchPeer(row.nodeId)}
          >
            {store.t("transfer.devices.setActive")}
          </Button>
        </If>
        <If when={row.paired}>
          <Button
            size="sm"
            variant="danger"
            testID={`ft-dev-remove-${short}`}
            onPress={() => void store.removeRemotePeer(row.nodeId)}
          >
            {store.t("transfer.devices.removeRemote")}
          </Button>
        </If>
        <Button
          size="sm"
          variant="danger"
          testID={`ft-dev-disconnect-${short}`}
          onPress={() => void store.disconnect(row.nodeId)}
        >
          {store.t("transfer.devices.disconnect")}
        </Button>
      </If>
      <If when={row.status === "connecting"}>
        <Hint>{store.t("transfer.devices.connectingHint")}</Hint>
      </If>
      <If when={row.status === "idle" && row.connectionModes === "none"}>
        <Hint>{store.t("transfer.devices.modeNoneHint")}</Hint>
      </If>
      <If when={row.status === "idle" && row.connectionModes !== "none"}>
        <If when={row.lanAvailable}>
          <Button
            size="sm"
            variant={row.relayOnlyRecommended ? "secondary" : "primary"}
            disabled={!row.fileTransfer}
            testID={`ft-dev-connect-${short}`}
            accessibilityLabel={store.t("transfer.devices.connectLan")}
            onPress={() => void store.connect(row.nodeId, { lanOnly: true })}
          >
            {store.t("transfer.devices.connectLan")}
          </Button>
        </If>
        <If when={row.wanAvailable}>
          <Button
            size="sm"
            variant={row.relayOnlyRecommended || !row.lanAvailable ? "primary" : "secondary"}
            disabled={!row.fileTransfer}
            testID={`ft-dev-wan-${short}`}
            accessibilityLabel={store.t("transfer.devices.connectWan")}
            onPress={() => void store.connect(row.nodeId, { relayOnly: true })}
          >
            {store.t("transfer.devices.connectWan")}
          </Button>
        </If>
      </If>
    </View>
  );
}

function DeviceRowView(props: { store: FileTransferStore; row: DeviceRow }) {
  const store = props.store;
  const row = () => props.row;
  return (
    <View
      testID={`ft-device-${shortId(row().nodeId)}`}
      class={`gap-1.5 rounded-(--radius) border p-2.5 ${
        row().isActive ? "border-border-strong bg-accent" : "border-border bg-card"
      }`}
    >
      <View class="flex-row flex-wrap items-center gap-1.5">
        <View
          class={`h-2 w-2 rounded-full ${
            row().status === "connected"
              ? "bg-success"
              : row().status === "connecting"
                ? "bg-warning"
                : row().dialError
                  ? "bg-muted-foreground"
                  : "bg-info"
          }`}
        />
        <Text class="text-sm font-medium text-foreground">{row().deviceName}</Text>
        <Text class="text-xs text-muted-foreground">{shortId(row().nodeId)}</Text>
        <If when={row().paired}>
          <Tag>{store.t("transfer.devices.remote")}</Tag>
        </If>
        <If when={row().relay}>
          <Tag tone="info">{store.t("transfer.devices.relayTag")}</Tag>
        </If>
        <If when={row().isActive}>
          <Tag tone="ok">{store.t("transfer.devices.activeCurrent")}</Tag>
        </If>
        <If when={row().fileTransfer}>
          <Tag tone={row().wanAvailable ? "info" : "muted"}>
            {store.t(modeLabelKey(row()))}
          </Tag>
        </If>
      </View>
      <Text class="text-xs text-muted-foreground">{statusMeta(store, row())}</Text>
      <If when={row().lastTransport !== null && row().status !== "connected"}>
        <Text class="text-xs text-muted-foreground">
          {transportLabel(store, row().lastTransport)}
        </Text>
      </If>
      <If when={row().dialError !== null}>
        <Text class="text-xs text-danger-ink">{dialErrorText(store, row())}</Text>
      </If>
      <DeviceActions store={store} row={row()} />
    </View>
  );
}

function ScanRadar() {
  return (
    <View
      testID="ft-scan-radar"
      class="relative h-40 w-40 items-center justify-center"
      accessibilityElementsHidden
    >
      <View class="absolute h-40 w-40 rounded-full border border-border" />
      <View class="absolute h-28 w-28 rounded-full border border-border" />
      <View class="absolute h-16 w-16 rounded-full border border-border" />
      <View class="absolute h-40 w-40 rounded-full border-2 border-primary opacity-40 animate-pulse" />
      <View class="absolute top-4 h-2 w-2 rounded-full bg-primary" />
      <View class="h-2 w-2 rounded-full bg-primary" />
    </View>
  );
}

export function DevicesPanel(props: { store: FileTransferStore; compact?: boolean }) {
  const store = props.store;
  const scanning = () => store.scanBusy();
  const SCAN_MIN_MS = 2200;
  let autoScanned = false;

  async function scan(): Promise<void> {
    if (scanning()) return;
    store.scanBusy.set(true);
    const startedAt = Date.now();
    try {
      await store.refreshDevices();
    } finally {
      const remaining = SCAN_MIN_MS - (Date.now() - startedAt);
      if (remaining > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, remaining));
      }
      store.scanBusy.set(false);
    }
  }

  // 首次进入设备页自动扫描一次（仅移动端；扫描过程至少展示 2.2s，避免一闪而过）。
  queueMicrotask(() => {
    if (!store.isMobile || autoScanned) return;
    autoScanned = true;
    void scan();
  });
  return (
    <View class={props.compact ? "gap-2" : "flex-1 min-h-0 gap-2"} testID="ft-devices-panel">
      <View class="flex-row flex-wrap items-center gap-2">
        <Text role="header" class="text-sm font-semibold text-foreground">
          {store.t("transfer.devices.title")}
        </Text>
        <Text class="flex-1 text-xs text-muted-foreground">
          {store.t("transfer.devices.subtitle")}
        </Text>
        <Button
          size="sm"
          variant="secondary"
          testID="ft-devices-scan"
          busy={scanning()}
          disabled={scanning()}
          onPress={() => void scan()}
        >
          {scanning()
            ? store.t("transfer.devices.discovering")
            : store.t("transfer.devices.discover")}
        </Button>
      </View>
      <If when={scanning()}>
        <View class="items-center gap-2 py-3">
          <ScanRadar />
          <Text class="text-sm font-medium text-foreground">{store.t("transfer.v2.devices.scanningTitle")}</Text>
          <Text class="text-xs text-muted-foreground">{store.t("transfer.v2.devices.scanningHint")}</Text>
        </View>
      </If>
      <If when={store.rows().length === 0 && !scanning()}>
        <Notice testID="ft-devices-empty">
          {store.t("transfer.devices.empty")}
        </Notice>
        <Hint testID="ft-devices-relay-hint">{store.t("transfer.devices.relayEmptyHint")}</Hint>
      </If>
      <List
        testID="ft-devices-list"
        class={props.compact ? "max-h-72" : "flex-1 min-h-0"}
        each={store.rows()}
        keyExtractor={(row) => row.nodeId}
        estimatedItemSize={132}
        contentClass="gap-2 py-1"
      >
        {(row) => <DeviceRowView store={store} row={row()} />}
      </List>
    </View>
  );
}
