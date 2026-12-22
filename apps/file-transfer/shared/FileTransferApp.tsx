/** File Transfer main surface (desktop workbench / mobile tab shell). */
import { cleanup, safeArea, signal, Text, View } from "nsh";
import type { GestureResponderEvent, JSX } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { createFileTransferStore } from "./store";
import { formatBytes } from "./format";
import { BrowsePanel } from "./components/BrowsePanel";
import { DevicesPanel } from "./components/DevicesPanel";
import { TaskQueuePanel } from "./components/TaskQueuePanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { MobileAppHeader, MobileBottomNav, MobileSummaryBar } from "./components/MobileChrome";
import {
  AllFilesAccessDialog,
  BatchRequestDialog,
  ClearHistoryDialog,
  ConsentDialog,
  RelayHintDialog,
  ToastOverlay,
  TransferToastsOverlay,
} from "./components/Dialogs";
import {
  Button,
  DownloadGlyph,
  PeopleGlyph,
  QueueGlyph,
  RefreshGlyph,
  SendGlyph,
  SettingsGlyph,
  Tag,
} from "./ui";

type Store = ReturnType<typeof createFileTransferStore>;

function peerStatusText(store: Store): string {
  const current = store.peer();
  if (!current.id) return store.t("transfer.peer.unpaired");
  if (!current.online) return store.t("transfer.peer.offline");
  if (current.row && current.row.connectionModes === "none") {
    return store.t("transfer.peer.notSharing");
  }
  return store.t("transfer.peer.online");
}

/** 按钮内「图标 + 文案」内容（Button 组件只对字符串子节点做自动包裹）。 */
function BtnLabel(props: { children?: JSX.Element | string; glyph?: JSX.Element }) {
  return (
    <View class="flex-row items-center gap-1.5">
      {props.glyph ?? null}
      <Text class="text-sm font-medium">{props.children}</Text>
    </View>
  );
}

function DesktopTopBar(props: { store: Store }) {
  const store = props.store;
  const current = () => store.peer();
  const connectedCount = () => store.rows().filter((row) => row.status === "connected").length;
  const canDownload = () =>
    store.fsCurrentRoot() !== null && store.fsSelectedNames().length > 0 && current().online;
  const statusTone = () =>
    current().online ? "bg-success" : current().id ? "bg-warning" : "bg-muted-foreground";
  return (
    <View
      testID="ft-topbar"
      class="flex-row flex-wrap items-center gap-1.5 border-b border-border bg-card px-3.5 py-1.5"
    >
      <View class="flex-row items-center gap-2 rounded-full border border-border-strong bg-accent px-3 py-1">
        <View class={`h-2 w-2 rounded-full ${statusTone()}`} />
        <Text style={{ numberOfLines: 1 }} class="max-w-[160px] text-sm font-medium text-foreground">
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
        <BtnLabel glyph={<PeopleGlyph />}>
          {`${store.t("transfer.devices.title")} (${connectedCount()})`}
        </BtnLabel>
      </Button>
      <View class="flex-1" />
      <Button
        size="sm"
        variant="secondary"
        testID="ft-upload"
        disabled={!current().online}
        onPress={() => void store.requestUpload()}
      >
        <BtnLabel glyph={<SendGlyph />}>{store.t("transfer.topbar.sendToPhone")}</BtnLabel>
      </Button>
      <Button
        size="sm"
        variant="primary"
        testID="ft-download"
        disabled={!canDownload()}
        onPress={() => void store.downloadSelected()}
      >
        <BtnLabel glyph={<DownloadGlyph color="primary-foreground" />}>
          {store.t("transfer.topbar.downloadSelected", {
            count: store.fsSelectedNames().length,
            size: formatBytes(store.fsSelectedTotalSize(), store.t),
          })}
        </BtnLabel>
      </Button>
      <Button
        size="sm"
        variant="secondary"
        testID="ft-refresh"
        onPress={() => void Promise.all([store.refreshTasks(), store.refreshDevices(), store.refreshFs()])}
      >
        <BtnLabel glyph={<RefreshGlyph />}>{store.t("transfer.topbar.refresh")}</BtnLabel>
      </Button>
      <Button
        size="sm"
        variant="secondary"
        testID="ft-queue"
        selected={store.queueOpen()}
        onPress={() => store.queueOpen.set(!store.queueOpen())}
      >
        <BtnLabel glyph={<QueueGlyph />}>
          {store.t("transfer.queue.title")}
        </BtnLabel>
        <If when={store.tasks().length > 0}>
          <Tag tone="info">{String(store.tasks().length)}</Tag>
        </If>
      </Button>
      <Button size="sm" variant="secondary" testID="ft-settings" onPress={store.openSettings}>
        <BtnLabel glyph={<SettingsGlyph />}>{store.t("transfer.topbar.settings")}</BtnLabel>
      </Button>
    </View>
  );
}

function DesktopSurface(props: { store: Store }) {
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

function MobileSurface(props: { store: Store }) {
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
    const target = next >= 0 && next < TAB_ORDER.length ? TAB_ORDER[next] : undefined;
    if (target) store.setMobileTab(target);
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

  return (
    <View
      testID="ft-mobile"
      class="flex-1 min-h-0 flex-col overflow-hidden bg-background"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <View style={{ paddingTop: safeTop() }}>
        <MobileAppHeader store={store} title={store.t(titleKey())} />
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

      <MobileSummaryBar store={store} />

      <View class="shrink-0 border-t border-border bg-secondary px-4 py-2">
        <Button
          size="md"
          variant="primary"
          class="w-full"
          testID="mobile-ft-upload"
          disabled={!store.peer().online}
          onPress={() => void store.requestUpload()}
        >
          {store.t("transfer.v2.upload.cta")}
        </Button>
      </View>

      <View style={{ paddingBottom: safeBottom() }}>
        <MobileBottomNav store={store} tab={tab()} deviceCount={store.rows().length} />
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
