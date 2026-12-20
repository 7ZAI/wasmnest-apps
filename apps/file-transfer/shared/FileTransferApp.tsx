/** File Transfer main surface (desktop workbench / mobile tab shell). */
import { cleanup, safeArea, signal, Text, View } from "nsh";
import type { GestureResponderEvent } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { createFileTransferStore } from "./store";
import { formatBytes } from "./format";
import { BrowsePanel } from "./components/BrowsePanel";
import { DevicesPanel } from "./components/DevicesPanel";
import { TaskQueuePanel } from "./components/TaskQueuePanel";
import { SettingsPanel } from "./components/SettingsPanel";
import {
  AllFilesAccessDialog,
  BatchRequestDialog,
  ClearHistoryDialog,
  ConsentDialog,
  RelayHintDialog,
  ToastOverlay,
  TransferToastsOverlay,
} from "./components/Dialogs";
import { Button, Notice, Tag } from "./ui";

const TAB_ITEMS: Array<{ id: "devices" | "browse" | "transfers"; labelKey: string; testID: string }> = [
  { id: "devices", labelKey: "transfer.v2.tab.devices", testID: "ft-tab-devices" },
  { id: "browse", labelKey: "transfer.v2.tab.browse", testID: "ft-tab-browse" },
  { id: "transfers", labelKey: "transfer.v2.tab.transfers", testID: "ft-tab-transfers" },
];

function peerStatusText(store: ReturnType<typeof createFileTransferStore>): string {
  const current = store.peer();
  if (!current.id) return store.t("transfer.peer.unpaired");
  if (!current.online) return store.t("transfer.peer.offline");
  if (current.row && current.row.connectionModes === "none") {
    return store.t("transfer.peer.notSharing");
  }
  return store.t("transfer.peer.online");
}

function DesktopTopBar(props: { store: ReturnType<typeof createFileTransferStore> }) {
  const store = props.store;
  const current = () => store.peer();
  const connectedCount = () => store.rows().filter((row) => row.status === "connected").length;
  const canDownload = () =>
    store.fsCurrentRoot() !== null && store.fsSelectedNames().length > 0 && current().online;
  return (
    <View class="flex-row flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2" testID="ft-topbar">
      <View class="flex-row items-center gap-2 rounded-full border border-border bg-background px-3 py-1">
        <View
          class={`h-2 w-2 rounded-full ${
            current().online ? "bg-success" : current().id ? "bg-warning" : "bg-muted-foreground"
          }`}
        />
        <Text class="text-sm font-medium text-foreground">
          {current().name || store.t("transfer.peer.unpaired")}
        </Text>
        <Text testID="ft-peer-status" class="text-xs text-muted-foreground">
          {peerStatusText(store)}
        </Text>
      </View>
      <Button
        size="sm"
        variant="secondary"
        testID="ft-devices-toggle"
        selected={store.devicesPanelOpen()}
        onPress={() => store.devicesPanelOpen.set(!store.devicesPanelOpen())}
      >
        {store.t("transfer.devices.title")} ({connectedCount()})
      </Button>
      <View class="flex-1" />
      <Button
        size="sm"
        variant="secondary"
        testID="ft-upload"
        disabled={!current().online}
        onPress={() => void store.requestUpload()}
      >
        {store.t("transfer.topbar.sendToPhone")}
      </Button>
      <Button
        size="sm"
        variant="primary"
        testID="ft-download"
        disabled={!canDownload()}
        onPress={() => void store.downloadSelected()}
      >
        {store.t("transfer.topbar.downloadSelected", {
          count: store.fsSelectedNames().length,
          size: formatBytes(store.fsSelectedTotalSize(), store.t),
        })}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        testID="ft-refresh"
        onPress={() => void Promise.all([store.refreshTasks(), store.refreshDevices(), store.refreshFs()])}
      >
        {store.t("transfer.topbar.refresh")}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        testID="ft-queue"
        selected={store.queueOpen()}
        onPress={() => store.queueOpen.set(!store.queueOpen())}
      >
        {store.t("transfer.queue.title")}
        <If when={store.tasks().length > 0}>
          <Tag tone="info">{String(store.tasks().length)}</Tag>
        </If>
      </Button>
      <Button
        size="sm"
        variant="secondary"
        testID="ft-settings"
        onPress={store.openSettings}
      >
        {store.t("transfer.topbar.settings")}
      </Button>
    </View>
  );
}

function DesktopSurface(props: { store: ReturnType<typeof createFileTransferStore> }) {
  const store = props.store;
  return (
    <View testID="ft-desktop" class="flex-1 min-h-0 flex-col overflow-hidden bg-background">
      <DesktopTopBar store={store} />
      <If when={store.devicesPanelOpen()}>
        <View class="border-b border-border bg-card px-3 py-2" testID="ft-devices-drawer">
          <DevicesPanel store={store} compact />
        </View>
      </If>
      <View class="flex-1 min-h-0 flex-row gap-3 p-3">
        <View class="flex-1 min-h-0">
          <BrowsePanel store={store} desktopEmptyChecks />
        </View>
        <If when={store.queueOpen()}>
          <View class="w-80 min-h-0" testID="ft-queue-panel-wrap">
            <TaskQueuePanel store={store} />
          </View>
        </If>
      </View>
    </View>
  );
}

function MobileSurface(props: { store: ReturnType<typeof createFileTransferStore> }) {
  const store = props.store;
  const swipe = signal<{ x: number; y: number; axis: "none" | "horizontal" | "vertical" }>({
    x: 0,
    y: 0,
    axis: "none",
  });
  const TAB_ORDER: Array<"devices" | "browse" | "transfers"> = ["devices", "browse", "transfers"];

  function point(event: GestureResponderEvent): { x: number; y: number } | null {
    const touch = event.touches[0] ?? event.changedTouches[0];
    return touch ? { x: touch.pageX, y: touch.pageY } : null;
  }
  function onTouchStart(event: GestureResponderEvent): void {
    const p = point(event);
    if (p) swipe.set({ x: p.x, y: p.y, axis: "none" });
  }
  function onTouchMove(event: GestureResponderEvent): void {
    const p = point(event);
    if (!p) return;
    const current = swipe();
    if (current.axis !== "none") return;
    const dx = Math.abs(p.x - current.x);
    const dy = Math.abs(p.y - current.y);
    if (dx < 12 && dy < 12) return;
    swipe.set({ ...current, axis: dx > dy * 1.2 ? "horizontal" : "vertical" });
  }
  function onTouchEnd(event: GestureResponderEvent): void {
    const p = point(event);
    const current = swipe();
    if (!p || current.axis !== "horizontal") {
      swipe.set({ ...current, axis: "none" });
      return;
    }
    const dx = p.x - current.x;
    if (Math.abs(dx) < 64) return;
    const index = TAB_ORDER.indexOf(store.mobileTab());
    const next = dx < 0 ? index + 1 : index - 1;
    if (next >= 0 && next < TAB_ORDER.length) store.setMobileTab(TAB_ORDER[next]!);
  }

  const safeTop = () => safeArea().top;
  const safeBottom = () => safeArea().bottom;
  const tab = () => store.mobileTab();
  const titleKey = () =>
    tab() === "devices"
      ? "transfer.v2.tab.devices"
      : tab() === "browse"
        ? "transfer.v2.tab.browse"
        : "transfer.v2.tab.transfers";
  const activeTasks = () =>
    store.tasks().filter((task) => task.state === "transferring" || task.state === "pending" || task.state === "paused").length +
    store.receiving().length +
    store.queuedPulls().length;
  const selectedCount = () => store.fsSelectedNames().length;
  const canDownload = () => tab() === "browse" && selectedCount() > 0 && store.peer().online;

  return (
    <View
      testID="ft-mobile"
      class="flex-1 min-h-0 flex-col overflow-hidden bg-background"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <View class="flex-row items-center gap-2 border-b border-border bg-card px-4 py-2" style={{ paddingTop: safeTop() + 8 }}>
        <View class="flex-1 gap-0.5">
          <Text role="header" class="text-base font-semibold text-foreground">
            {store.t(titleKey())}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {peerStatusText(store)}
            <If when={activeTasks() > 0}>
              {" · "}
              {store.t("transfer.queue.active", { count: activeTasks() })}
            </If>
          </Text>
        </View>
        <Button
          size="sm"
          variant="secondary"
          testID="mobile-ft-settings"
          onPress={store.openSettings}
        >
          {store.t("transfer.v2.nav.settings")}
        </Button>
      </View>

      <If when={tab() === "devices"}>
        <View class="flex-1 min-h-0 p-3" testID="mobile-ft-devices">
          <DevicesPanel store={store} />
        </View>
      </If>
      <If when={tab() === "browse"}>
        <View class="flex-1 min-h-0 p-3" testID="mobile-ft-browse">
          <BrowsePanel store={store} />
        </View>
      </If>
      <If when={tab() === "transfers"}>
        <View class="flex-1 min-h-0 p-3" testID="mobile-ft-transfers">
          <TaskQueuePanel store={store} />
        </View>
      </If>

      <View class="gap-2 border-t border-border bg-card px-3 py-2">
        <If when={canDownload()}>
          <Button
            size="md"
            variant="primary"
            testID="mobile-ft-download"
            onPress={() => void store.downloadSelected()}
          >
            {store.t("transfer.topbar.downloadSelected", {
              count: selectedCount(),
              size: formatBytes(store.fsSelectedTotalSize(), store.t),
            })}
          </Button>
        </If>
        <If when={!canDownload()}>
          <Button
            size="md"
            variant="primary"
            testID="mobile-ft-upload"
            disabled={!store.peer().online}
            onPress={() => void store.requestUpload()}
          >
            {store.t("transfer.v2.upload.cta")}
          </Button>
        </If>
      </View>

      <View
        class="flex-row items-center gap-1 border-t border-border bg-card px-1 py-1"
        style={{ paddingBottom: safeBottom() + 4 }}
        testID="mobile-ft-nav"
      >
        <Each of={TAB_ITEMS} key={(item) => item.id}>
          {(item) => (
            <Button
              size="sm"
              variant={tab() === item().id ? "primary" : "ghost"}
              selected={tab() === item().id}
              testID={item().testID}
              accessibilityLabel={store.t(item().labelKey)}
              class="flex-1"
              onPress={() => store.setMobileTab(item().id)}
            >
              {store.t(item().labelKey)}
            </Button>
          )}
        </Each>
        <Button
          size="sm"
          variant="ghost"
          testID="ft-tab-settings"
          class="flex-1"
          onPress={store.openSettings}
        >
          {store.t("transfer.v2.nav.settings")}
        </Button>
      </View>
    </View>
  );
}

export function FileTransferApp() {
  const bridge = createHostBridge();
  const store = createFileTransferStore(bridge);
  cleanup(() => store.dispose());
  queueMicrotask(() => store.start());

  return (
    <View testID="ft-view" class="relative flex-1 flex-col overflow-hidden bg-background text-foreground">
      <If when={!store.settingsOpen()}>
        <If when={store.isMobile}>
          <MobileSurface store={store} />
        </If>
        <If when={!store.isMobile}>
          <DesktopSurface store={store} />
        </If>
      </If>
      <If when={store.settingsOpen()}>
        <View class="flex-1 min-h-0 p-3" testID="ft-settings-page">
          <SettingsPanel store={store} />
        </View>
      </If>
      <BatchRequestDialog store={store} />
      <AllFilesAccessDialog store={store} />
      <ConsentDialog store={store} />
      <RelayHintDialog store={store} />
      <ClearHistoryDialog store={store} />
      <ToastOverlay store={store} />
      <TransferToastsOverlay store={store} />
    </View>
  );
}
