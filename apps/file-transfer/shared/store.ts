/**
 * File Transfer signal store shared by desktop and mobile NSH surfaces.
 * Owns discovery, remote browsing, tasks/batches/history, settings, consent,
 * trusted peers and relay info; all host access goes through HostBridge.
 */
import { computed, signal, type Accessor, type Signal } from "nsh";
import type { HostBridge } from "../../../shared/nsh-sdk/index";
import {
  applyLost,
  deriveDeviceRows,
  dialFailureFromError,
  dialFailureFromResult,
  isWithinRestoreWindow,
  mergeRelayDevices,
  normalizeTransport,
  parseFoundPayload,
  parseRelayDevicesPayload,
  parseRelayDiscoveryPayload,
  sweepStaleDevices,
  type DeviceRow,
  type DialFailure,
  type DialStatus,
  type DiscoveredDevice,
  type RelayDiscovery,
  type TransportKind,
} from "./deviceState";
import { normalizeLocale, translate, type FileTransferLocale, type Translate } from "./i18n/index";
import {
  mapPendingBatch,
  mapQueuedPulls,
  mapReceivingTask,
  mapHistoryEntry,
  mapWireTask,
  normalizeMyDevice,
  normalizeRootItems,
  normalizeSettings,
  normalizeTrustedPeers,
  firstRelPathFromFiles,
} from "./mappers";
import {
  isCancelledError,
  isNeedsAllFilesAccess,
  isUnsupportedError,
  parseErrorEnvelope,
} from "./errors";
import { buildRelayConfigShare, parseRelayConfigShare, sameRelaySet } from "./pairingLink";
import { formatBytes } from "./format";
import type {
  ConsentRequest,
  Crumb,
  HistoryEntry,
  MyDeviceInfo,
  PendingBatch,
  QueuedPull,
  ReceivingTask,
  RemoteEntry,
  RootItem,
  Settings,
  SharedRootRef,
  Task,
  ToastState,
  ToastTone,
  TransferToast,
  TrustedLoadState,
  TrustedPeer,
} from "./types";
import { DEFAULT_SETTINGS, EMPTY_MY_DEVICE, isTerminalState } from "./types";

export interface FileTransferStore {
  bridge: HostBridge;
  isMobile: boolean;
  locale: Signal<FileTransferLocale>;
  t: Translate;
  toast: Signal<ToastState | null>;
  showToast(message: string, tone?: ToastTone): void;
  dismissToast(): void;
  // Navigation
  mobileTab: Signal<"devices" | "browse" | "transfers">;
  settingsOpen: Signal<boolean>;
  devicesPanelOpen: Signal<boolean>;
  queueOpen: Signal<boolean>;
  queueTab: Signal<"all" | "sending" | "receiving" | "history">;
  openSettings(): void;
  closeSettings(): void;
  setMobileTab(tab: "devices" | "browse" | "transfers"): void;
  requestBack(): boolean;
  // Settings
  settings: Signal<Settings>;
  rootItems: Signal<RootItem[]>;
  settingsLoading: Signal<boolean>;
  settingsError: Signal<string>;
  loadSettings(): Promise<void>;
  addRoot(): Promise<void>;
  removeRoot(id: string): Promise<void>;
  pickDownloadDir(): Promise<void>;
  openDownloadDir(): Promise<void>;
  setReceivingPolicy(policy: Settings["receivingPolicy"]): Promise<void>;
  setApprovalTimeoutSec(secs: number): Promise<void>;
  setConcurrency(n: number): Promise<void>;
  setAllowWan(allow: boolean): Promise<void>;
  setRelayMaxBytes(bytes: number): Promise<void>;
  // Discovery / peers
  devices: Signal<DiscoveredDevice[]>;
  rows: Accessor<DeviceRow[]>;
  peer: Accessor<{ id: string; name: string; online: boolean; row: DeviceRow | null }>;
  relayDiscovery: Signal<RelayDiscovery | null>;
  scanBusy: Signal<boolean>;
  refreshDevices(): Promise<void>;
  connect(nodeId: string, opts?: { lanOnly?: boolean; relayOnly?: boolean; wan?: boolean }): Promise<DialStatus | null>;
  disconnect(nodeId: string): Promise<void>;
  switchPeer(nodeId: string): Promise<boolean>;
  removeRemotePeer(nodeId: string): Promise<void>;
  sendToDevice(nodeId: string): Promise<void>;
  // Remote fs
  fsCurrentRoot: Signal<SharedRootRef | null>;
  fsEntries: Signal<RemoteEntry[]>;
  fsLoading: Signal<boolean>;
  fsErrorKey: Signal<string>;
  fsNotice: Signal<string | null>;
  fsRelPath: Signal<string>;
  fsBreadcrumb: Signal<Crumb[]>;
  fsSelectedNames: Signal<string[]>;
  fsSelectedTotalSize: Accessor<number>;
  loadRoots(): Promise<void>;
  cd(name: string): Promise<void>;
  fsUp(): Promise<void>;
  fsGoRoot(): Promise<void>;
  fsGoTo(index: number): Promise<void>;
  refreshFs(): Promise<void>;
  toggleSelect(name: string): void;
  toggleAll(): void;
  clearSelection(): void;
  resetFs(): void;
  // Tasks / receiving / history
  tasks: Signal<Task[]>;
  queuedPulls: Signal<QueuedPull[]>;
  receiving: Signal<ReceivingTask[]>;
  history: Signal<HistoryEntry[]>;
  batches: Signal<PendingBatch[]>;
  transferToasts: Signal<TransferToast[]>;
  totalSpeed: Accessor<number>;
  currentBatch: Accessor<PendingBatch | null>;
  batchRemainingSeconds: Accessor<number>;
  refreshTasks(): Promise<void>;
  refreshReceiving(): Promise<void>;
  requestUpload(): Promise<void>;
  downloadSelected(): Promise<void>;
  relayHintPaths: Signal<string[] | null>;
  confirmRelaySend(): Promise<void>;
  cancelRelaySend(): void;
  cancelTask(id: string): Promise<void>;
  retryTask(id: string): Promise<void>;
  pauseTask(id: string): Promise<void>;
  resumeTask(id: string): Promise<void>;
  resumeAll(): Promise<void>;
  approveBatch(batchId: string): Promise<boolean>;
  rejectBatch(batchId: string): Promise<boolean>;
  cancelReceiving(sessionId: string): Promise<void>;
  markBatchPrompted(batchId: string): void;
  historyClearConfirm: Signal<boolean>;
  clearHistory(): Promise<void>;
  openFolder(path: string): Promise<void>;
  allFilesPrompt: Signal<boolean>;
  dismissAllFilesPrompt(): void;
  dismissTransferToast(id: number): void;
  // Consent
  consentRequest: Signal<ConsentRequest | null>;
  consentRemaining: Signal<number>;
  acceptConsent(): Promise<void>;
  denyConsent(): Promise<void>;
  copyFingerprint(text: string): Promise<void>;
  // Trusted peers / my device / relay
  trustedPeers: Signal<TrustedPeer[]>;
  trustedState: Signal<TrustedLoadState>;
  trustedError: Signal<string>;
  loadTrusted(): Promise<void>;
  revokeTrusted(nodeId: string): Promise<void>;
  myDevice: Signal<MyDeviceInfo>;
  myDeviceLoading: Signal<boolean>;
  myDeviceError: Signal<string>;
  relayRevealed: Signal<boolean>;
  relayShareUri: Accessor<string>;
  loadMyDevice(): Promise<void>;
  importRelayText(text: string): Promise<boolean>;
  copyRelayShare(): Promise<void>;
  // Update
  updateStatus: Signal<"idle" | "checking" | "up-to-date" | "available" | "error">;
  updateVersion: Signal<string>;
  updateCurrentVersion: Signal<string>;
  checkForUpdate(): Promise<void>;
  // Lifecycle
  start(): void;
  dispose(): void;
}

export function createFileTransferStore(bridge: HostBridge): FileTransferStore {
  const isMobile =
    bridge.params.platform === "android" ||
    bridge.params.platform === "ios" ||
    bridge.params.platform === "mobile";
  const locale = signal<FileTransferLocale>(normalizeLocale(bridge.params.locale));
  const t: Translate = (key, params) => translate(locale(), key, params);

  // ==================== toast ====================
  const toast = signal<ToastState | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let toastSeq = 0;
  function showToast(message: string, tone: ToastTone = "info"): void {
    if (!message) return;
    const id = ++toastSeq;
    toast.set({ id, message, tone });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toast()?.id === id) toast.set(null);
      toastTimer = null;
    }, 2800);
  }
  function dismissToast(): void {
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
    toast.set(null);
  }

  // ==================== navigation ====================
  const mobileTab = signal<"devices" | "browse" | "transfers">("devices");
  const settingsOpen = signal(false);
  const devicesPanelOpen = signal(false);
  const queueOpen = signal(false);
  const queueTab = signal<"all" | "sending" | "receiving" | "history">("all");

  function openSettings(): void {
    settingsOpen.set(true);
    bridge.reportRoute("/settings");
    void loadSettings();
    void loadTrusted();
    void loadMyDevice();
  }
  function closeSettings(): void {
    settingsOpen.set(false);
    bridge.reportRoute(isMobile ? `/${mobileTab()}` : "/");
  }
  function setMobileTab(tab: "devices" | "browse" | "transfers"): void {
    mobileTab.set(tab);
    bridge.reportRoute(`/${tab}`);
  }
  function requestBack(): boolean {
    if (relayHintPaths() !== null) {
      cancelRelaySend();
      return true;
    }
    if (historyClearConfirm()) {
      historyClearConfirm.set(false);
      return true;
    }
    if (settingsOpen()) {
      closeSettings();
      return true;
    }
    if (devicesPanelOpen()) {
      devicesPanelOpen.set(false);
      return true;
    }
    if (queueOpen()) {
      queueOpen.set(false);
      return true;
    }
    if (fsCurrentRoot()) {
      void fsUp();
      return true;
    }
    if (mobileTab() !== "devices") {
      setMobileTab("devices");
      return true;
    }
    return false;
  }

  // ==================== settings ====================
  const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
  const rootItems = signal<RootItem[]>([]);
  const settingsLoading = signal(false);
  const settingsError = signal("");

  async function loadSettings(): Promise<void> {
    settingsLoading.set(true);
    try {
      const raw = await bridge.appInvoke("file-transfer.get-settings", {});
      const normalized = normalizeSettings(raw, isMobile);
      settings.set(normalized.settings);
      rootItems.set(normalized.roots);
      settingsError.set("");
    } catch (e) {
      settingsError.set(t("transfer.myDevice.loadFailed"));
      console.warn("[File Transfer] get-settings failed:", e);
    } finally {
      settingsLoading.set(false);
    }
  }

  async function setSettings(patch: Record<string, unknown>): Promise<boolean> {
    try {
      await bridge.appInvoke("file-transfer.set-settings", patch);
      return true;
    } catch (e) {
      console.warn("[File Transfer] set-settings failed:", e);
      showToast(t("transfer.error.sendFailed"), "error");
      return false;
    }
  }

  async function addRoot(): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.mount-local", {});
      await loadSettings();
    } catch (e) {
      if (isCancelledError(e)) return;
      if (isUnsupportedError(e)) {
        showToast(t("transfer.settings.pickUnsupported"), "error");
      } else {
        showToast(t("transfer.settings.pickFailed"), "error");
      }
    }
  }
  async function removeRoot(id: string): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.update-roots", { remove: id });
      rootItems.set(rootItems().filter((item) => item.id !== id));
    } catch (e) {
      console.warn("[File Transfer] update-roots failed:", e);
      showToast(t("transfer.settings.pickFailed"), "error");
    }
  }
  async function pickDownloadDir(): Promise<void> {
    try {
      const result = (await bridge.appInvoke("file-transfer.pick-download-dir", {})) as Record<string, unknown>;
      if (result?.cancelled) return;
      if (typeof result?.path === "string") {
        settings.set({ ...settings(), downloadDir: result.path });
        showToast(t("transfer.settings.saved"), "success");
      }
    } catch (e) {
      console.warn("[File Transfer] pick-download-dir failed:", e);
      if (isUnsupportedError(e)) showToast(t("transfer.settings.pickUnsupported"), "error");
      else showToast(t("transfer.settings.openDownloadDirFailed"), "error");
    }
  }
  async function openDownloadDir(): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.reveal-in-dir", { path: settings().downloadDir });
    } catch (e) {
      if (isNeedsAllFilesAccess(e)) {
        allFilesPrompt.set(true);
      } else {
        showToast(t("transfer.settings.openDownloadDirFailed"), "error");
      }
    }
  }
  async function setReceivingPolicy(policy: Settings["receivingPolicy"]): Promise<void> {
    const ok = await setSettings({
      receivingPolicy: policy,
      approvalTimeoutSec: settings().approvalTimeoutSec,
    });
    if (ok) {
      settings.set({ ...settings(), receivingPolicy: policy });
      showToast(t("transfer.settings.saved"), "success");
    }
  }
  async function setApprovalTimeoutSec(secs: number): Promise<void> {
    const clamped = Math.min(600, Math.max(10, Math.round(secs)));
    const ok = await setSettings({
      receivingPolicy: settings().receivingPolicy,
      approvalTimeoutSec: clamped,
    });
    if (ok) {
      settings.set({ ...settings(), approvalTimeoutSec: clamped });
      showToast(t("transfer.settings.saved"), "success");
    }
  }
  async function setConcurrency(n: number): Promise<void> {
    const clamped = Math.min(8, Math.max(1, Math.round(n)));
    if (clamped === settings().concurrency) return;
    const ok = await setSettings({ concurrency: clamped });
    if (ok) {
      settings.set({ ...settings(), concurrency: clamped });
      showToast(t("transfer.settings.saved"), "success");
    }
  }
  async function setAllowWan(allow: boolean): Promise<void> {
    if (allow === settings().allowWan) return;
    const ok = await setSettings({ allowWan: allow });
    if (ok) {
      settings.set({ ...settings(), allowWan: allow });
      showToast(t("transfer.settings.saved"), "success");
    }
  }
  async function setRelayMaxBytes(bytes: number): Promise<void> {
    const clamped = Math.max(0, Math.round(Number.isFinite(bytes) ? bytes : 0));
    if (clamped === settings().relayMaxBytesPerTask) return;
    const ok = await setSettings({ relayMaxBytesPerTask: clamped });
    if (ok) {
      settings.set({ ...settings(), relayMaxBytesPerTask: clamped });
      showToast(t("transfer.settings.saved"), "success");
    }
  }

  // ==================== discovery / peer devices ====================
  const devices = signal<DiscoveredDevice[]>([]);
  const connectingIds = signal<ReadonlySet<string>>(new Set());
  const connectedIds = signal<ReadonlySet<string>>(new Set());
  const dialErrors = signal<Record<string, DialFailure>>({});
  const transports = signal<Record<string, TransportKind>>({});
  const activePeerId = signal("");
  const relayDiscovery = signal<RelayDiscovery | null>(null);
  const scanBusy = signal(false);

  const rows = computed(() =>
    deriveDeviceRows({
      devices: devices(),
      connectingIds: connectingIds(),
      connectedIds: connectedIds(),
      dialErrors: dialErrors(),
      activePeerId: activePeerId(),
      transports: transports(),
    }),
  );
  const peer = computed(() => {
    const id = activePeerId();
    const item = devices().find((d) => d.nodeId === id);
    const row = rows().find((r) => r.nodeId === id) ?? null;
    if (!item) return { id: "", name: "", online: false, row: null };
    return {
      id: item.nodeId,
      name: item.deviceName || item.nodeId,
      online: connectedIds().has(item.nodeId),
      row,
    };
  });

  const autoConnectAttempted = new Set<string>();
  let snapshotTimer: ReturnType<typeof setTimeout> | null = null;

  function withId(set: ReadonlySet<string>, id: string): Set<string> {
    return new Set(set).add(id);
  }
  function withoutId(set: ReadonlySet<string>, id: string): Set<string> {
    const next = new Set(set);
    next.delete(id);
    return next;
  }
  function clearDialError(nodeId: string): void {
    if (!(nodeId in dialErrors())) return;
    const next = { ...dialErrors() };
    delete next[nodeId];
    dialErrors.set(next);
  }
  function scheduleSnapshotSave(): void {
    if (snapshotTimer) clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(() => {
      snapshotTimer = null;
      const entries = devices()
        .slice(0, 50)
        .map((d) => ({
          nodeId: d.nodeId,
          deviceName: d.deviceName ?? "",
          addr: d.addr ?? "",
          port: d.port ?? 0,
          capabilitiesHex: d.capabilitiesHex ?? "",
          instanceName: d.instanceName ?? "",
          lastSeenMs: d.lastSeenMs ?? 0,
          addrs: d.addrs ?? [],
          lanAddrs: d.lanAddrs ?? [],
          paired: d.paired === true,
          ...(d.relay === true ? { relay: true } : {}),
          ...(d.lastTransport ? { lastTransport: d.lastTransport } : {}),
        }));
      bridge
        .appInvoke("file-transfer.save-device-snapshot", { devices: entries })
        .catch((e: unknown) => console.warn("[File Transfer] save-device-snapshot failed:", e));
    }, 2000);
  }

  function rememberEndpoint(nodeId: string): void {
    const device = devices().find((d) => d.nodeId === nodeId);
    if (!device) return;
    const addrs = [...new Set([...(device.lanAddrs ?? []), ...(device.addrs ?? [])])];
    if (!device.addr && !device.port && addrs.length === 0) return;
    bridge
      .appInvoke("file-transfer.remember-peer-endpoint", {
        endpoint: {
          nodeId,
          addr: device.addr,
          port: device.port,
          ...(addrs.length ? { addrs } : {}),
        },
      })
      .catch((e: unknown) => console.warn("[File Transfer] remember-peer-endpoint failed:", e));
  }

  function activateOptimistic(nodeId: string): void {
    activePeerId.set(nodeId);
    bridge
      .appInvoke("file-transfer.set-active-peer", { peerId: nodeId })
      .catch((e: unknown) => console.warn("[File Transfer] set-active-peer failed:", e));
  }

  function connectableConnectedIds(): string[] {
    return devices()
      .filter((d) => d.fileTransfer !== false && connectedIds().has(d.nodeId))
      .map((d) => d.nodeId);
  }

  function ensureActiveFallback(): boolean {
    const candidates = connectableConnectedIds();
    if (candidates.length === 0 || candidates.includes(activePeerId())) return false;
    activateOptimistic(candidates[0]!);
    void maybeLoadRoots();
    return true;
  }

  function handleActiveLost(): void {
    const candidates = connectableConnectedIds();
    if (candidates.length > 0) {
      activateOptimistic(candidates[0]!);
      return;
    }
    activePeerId.set("");
  }

  function touchDevice(nodeId: string, deviceName: string, transport: TransportKind | null): void {
    const index = devices().findIndex((d) => d.nodeId === nodeId);
    if (index < 0) return;
    const next = [...devices()];
    next[index] = {
      ...next[index]!,
      lastSeenMs: Date.now(),
      ...(deviceName ? { deviceName } : {}),
      ...(transport ? { lastTransport: transport } : {}),
    };
    devices.set(next);
    scheduleSnapshotSave();
  }

  function upsertDevice(device: DiscoveredDevice): void {
    const stamped: DiscoveredDevice = { ...device, lastSeenMs: Date.now(), restored: false };
    const index = devices().findIndex((d) => d.nodeId === device.nodeId);
    if (index >= 0) {
      const next = [...devices()];
      next[index] = { ...next[index]!, ...stamped };
      devices.set(next);
    } else {
      devices.set([...devices(), stamped]);
    }
    scheduleSnapshotSave();
  }

  function ensureConnectedEntry(nodeId: string, deviceName: string): void {
    if (devices().some((d) => d.nodeId === nodeId)) return;
    devices.set([
      ...devices(),
      {
        nodeId,
        deviceName,
        fileTransfer: true,
        lastSeenMs: Date.now(),
        restored: false,
      },
    ]);
  }

  function handleFound(payload: unknown): void {
    const device = parseFoundPayload(payload);
    if (!device) return;
    upsertDevice(device);
    rememberEndpoint(device.nodeId);
    ensureActiveFallback();
  }
  function handleLost(payload: unknown): void {
    const instanceName =
      payload && typeof payload === "object"
        ? String((payload as Record<string, unknown>).instanceName ?? "")
        : "";
    if (!instanceName) return;
    const next = applyLost(devices(), instanceName);
    if (next.length !== devices().length) {
      devices.set(next);
      scheduleSnapshotSave();
    }
  }
  function handleRelayDevices(payload: unknown): void {
    relayDiscovery.set(parseRelayDiscoveryPayload(payload));
    const snapshot = parseRelayDevicesPayload(payload);
    devices.set(mergeRelayDevices(devices(), snapshot, Date.now(), connectedIds()));
    scheduleSnapshotSave();
    for (const device of snapshot) {
      const known = devices().find((d) => d.nodeId === device.nodeId);
      if (!known || known.lastTransport !== "wan-relay") continue;
      if (autoConnectAttempted.has(device.nodeId)) continue;
      if (connectedIds().has(device.nodeId) || connectingIds().has(device.nodeId)) continue;
      autoConnectAttempted.add(device.nodeId);
      void connect(device.nodeId, { wan: true });
    }
  }
  function deviceNameOf(nodeId: string): string {
    return devices().find((device) => device.nodeId === nodeId)?.deviceName ?? "";
  }

  function handleConnectionChanged(payload: unknown): void {
    const p = (payload ?? {}) as Record<string, unknown>;
    const nodeId = typeof p.nodeId === "string" ? p.nodeId : "";
    if (!nodeId) return;
    const wasConnected = connectedIds().has(nodeId);
    const displayName =
      typeof p.deviceName === "string" && p.deviceName
        ? p.deviceName
        : deviceNameOf(nodeId) || nodeId.slice(0, 8);
    if (p.connected === true) {
      connectedIds.set(withId(connectedIds(), nodeId));
      clearDialError(nodeId);
      ensureConnectedEntry(nodeId, typeof p.deviceName === "string" ? p.deviceName : "");
      const transport = normalizeTransport(p.transport);
      if (transport) transports.set({ ...transports(), [nodeId]: transport });
      touchDevice(nodeId, typeof p.deviceName === "string" ? p.deviceName : "", transport);
      rememberEndpoint(nodeId);
      ensureActiveFallback();
      void maybeLoadRoots();
      if (!wasConnected) {
        showToast(t("transfer.notification.peerConnected", { name: displayName }), "success");
      }
    } else {
      connectedIds.set(withoutId(connectedIds(), nodeId));
      if (wasConnected) {
        showToast(t("transfer.notification.peerDisconnected", { name: displayName }), "info");
      }
      if (nodeId in transports()) {
        const next = { ...transports() };
        delete next[nodeId];
        transports.set(next);
      }
      if (nodeId === activePeerId()) handleActiveLost();
    }
  }

  async function refreshDevices(): Promise<void> {
    devices.set(sweepStaleDevices(devices(), Date.now(), connectedIds()));
    try {
      await bridge.appInvoke("file-transfer.refresh-devices", {});
    } catch (e) {
      console.warn("[File Transfer] refresh-devices failed:", e);
    }
    scheduleSnapshotSave();
  }

  async function connect(
    nodeId: string,
    opts?: { lanOnly?: boolean; relayOnly?: boolean; wan?: boolean },
  ): Promise<DialStatus | null> {
    const device = devices().find((d) => d.nodeId === nodeId);
    if (!device || !device.fileTransfer) return null;
    if (device.restored && !device.paired) {
      dialErrors.set({ ...dialErrors(), [nodeId]: { code: "lan-unreachable" } });
      void refreshDevices();
      return "lan-unreachable";
    }
    const addrs = [...new Set([...(device.lanAddrs ?? []), ...(device.addrs ?? [])])];
    if ((!device.addr || !device.port) && addrs.length === 0) {
      dialErrors.set({ ...dialErrors(), [nodeId]: { code: "no-endpoint" } });
      return "no-endpoint";
    }
    if (connectingIds().has(nodeId) || connectedIds().has(nodeId)) return null;
    const hasLanCandidate = addrs.some((a) => !a.includes("/p2p-circuit"));
    const pureRelay =
      device.relay === true &&
      !device.instanceName &&
      !device.addr &&
      (device.port ?? 0) === 0 &&
      !hasLanCandidate;
    const lanOnly = opts?.lanOnly === true;
    const relayOnly = !lanOnly && (opts?.relayOnly === true || pureRelay);
    const relayVisible = device.relay === true && !device.instanceName;
    const wan =
      !lanOnly &&
      (relayOnly || (opts?.wan ?? (device.lastTransport === "wan-relay" || relayVisible)));
    connectingIds.set(withId(connectingIds(), nodeId));
    clearDialError(nodeId);
    try {
      const result = await bridge.appInvoke("file-transfer.dial-peer", {
        endpoint: {
          nodeId,
          addr: device.addr ?? "",
          port: device.port ?? 0,
          ...(addrs.length ? { addrs } : {}),
        },
        ...(wan ? { wan: true } : {}),
        ...(relayOnly ? { relayOnly: true } : {}),
      });
      const failure = dialFailureFromResult(result);
      if (failure) {
        dialErrors.set({ ...dialErrors(), [nodeId]: failure });
        return failure.code;
      }
      connectedIds.set(withId(connectedIds(), nodeId));
      clearDialError(nodeId);
      activePeerId.set(nodeId);
      ensureActiveFallback();
      void maybeLoadRoots();
      return "connected";
    } catch (e) {
      console.warn("[File Transfer] dial-peer failed:", e);
      const failure = dialFailureFromError(e);
      dialErrors.set({ ...dialErrors(), [nodeId]: failure });
      return failure.code;
    } finally {
      connectingIds.set(withoutId(connectingIds(), nodeId));
    }
  }

  async function removeRemotePeer(nodeId: string): Promise<void> {
    devices.set(
      devices()
        .map((d) =>
          d.nodeId === nodeId && d.paired && !connectedIds().has(nodeId)
            ? { ...d, paired: false, addrs: [] }
            : d,
        )
        .filter((d) => d.nodeId !== nodeId || d.paired || d.addr !== "" || d.port !== 0),
    );
    scheduleSnapshotSave();
  }

  async function disconnect(nodeId: string): Promise<void> {
    connectedIds.set(withoutId(connectedIds(), nodeId));
    if (nodeId === activePeerId()) handleActiveLost();
    try {
      await bridge.appInvoke("file-transfer.disconnect-peer", { nodeId });
    } catch (e) {
      console.warn("[File Transfer] disconnect-peer failed:", e);
    }
  }

  async function switchPeer(nodeId: string): Promise<boolean> {
    try {
      await bridge.appInvoke("file-transfer.set-active-peer", { peerId: nodeId });
      activePeerId.set(nodeId);
      void maybeLoadRoots();
      return true;
    } catch (e) {
      console.warn("[File Transfer] set-active-peer failed:", e);
      return false;
    }
  }

  // ==================== remote filesystem ====================
  const fsCurrentRoot = signal<SharedRootRef | null>(null);
  const fsRootsCache: SharedRootRef[] = [];
  const fsEntries = signal<RemoteEntry[]>([]);
  const fsLoading = signal(false);
  const fsErrorKey = signal("");
  const fsNotice = signal<string | null>(null);
  const fsRelPath = signal("");
  const fsBreadcrumb = signal<Crumb[]>([{ name: "transfer.breadcrumb.home", path: "" }]);
  const fsSelectedNames = signal<string[]>([]);
  let fsReqSeq = 0;

  const fsSelectedTotalSize = computed(() => {
    const selected = fsSelectedNames();
    return fsEntries()
      .filter((entry) => !entry.isDir && selected.includes(entry.name))
      .reduce((sum, entry) => sum + (entry.size > 0 ? entry.size : 0), 0);
  });

  function targetArgs(): { peerId?: string } {
    const id = peer().id;
    return id ? { peerId: id } : {};
  }

  function rootsReadyKey(): string {
    const current = peer();
    if (!current.id || !current.online) return "";
    return current.row?.connectionModes === "none" ? "" : current.id;
  }

  async function loadRoots(): Promise<void> {
    const seq = ++fsReqSeq;
    fsLoading.set(true);
    fsErrorKey.set("");
    try {
      const data = (await bridge.appInvoke("file-transfer.list-remote", {
        path: "",
        dirId: "",
        ...targetArgs(),
      })) as { roots?: SharedRootRef[] };
      if (seq !== fsReqSeq) return;
      const roots = Array.isArray(data?.roots) ? data.roots : [];
      fsRootsCache.splice(0, fsRootsCache.length, ...roots);
      fsEntries.set(roots.map((root) => ({ name: root.name, size: 0, mtime: 0, isDir: true })));
      fsNotice.set(null);
      fsCurrentRoot.set(null);
      fsRelPath.set("");
      fsBreadcrumb.set([{ name: "transfer.breadcrumb.home", path: "" }]);
      fsSelectedNames.set([]);
    } catch (e) {
      if (seq !== fsReqSeq) return;
      console.warn("[File Transfer] list-remote roots failed:", e);
      fsErrorKey.set("transfer.error.dirUnavailable");
      fsEntries.set([]);
    } finally {
      if (seq === fsReqSeq) fsLoading.set(false);
    }
  }

  async function loadDir(root: SharedRootRef, path: string): Promise<void> {
    const seq = ++fsReqSeq;
    fsLoading.set(true);
    fsErrorKey.set("");
    try {
      const data = (await bridge.appInvoke("file-transfer.list-remote", {
        path,
        dirId: root.id,
        ...targetArgs(),
      })) as { entries?: RemoteEntry[]; notice?: string | null };
      if (seq !== fsReqSeq) return;
      fsEntries.set(Array.isArray(data?.entries) ? data.entries : []);
      fsNotice.set(typeof data?.notice === "string" ? data.notice : null);
      fsRelPath.set(path);
      fsSelectedNames.set([]);
    } catch (e) {
      if (seq !== fsReqSeq) return;
      console.warn("[File Transfer] list-remote failed:", e);
      fsErrorKey.set("transfer.error.dirUnavailable");
      fsEntries.set([]);
    } finally {
      if (seq === fsReqSeq) fsLoading.set(false);
    }
  }

  async function maybeLoadRoots(): Promise<void> {
    if (!rootsReadyKey()) return;
    await loadRoots();
  }

  async function cd(name: string): Promise<void> {
    const root = fsCurrentRoot();
    if (!root) {
      const found = fsRootsCache.find((r) => r.name === name) ?? { id: name, name };
      fsCurrentRoot.set(found);
      fsBreadcrumb.set([
        { name: "transfer.breadcrumb.home", path: "" },
        { name: found.name, path: "" },
      ]);
      await loadDir(found, "");
      return;
    }
    const next = fsRelPath() ? `${fsRelPath()}/${name}` : name;
    fsBreadcrumb.set([...fsBreadcrumb(), { name, path: next }]);
    await loadDir(root, next);
  }

  async function fsUp(): Promise<void> {
    const crumbs = fsBreadcrumb();
    if (crumbs.length <= 1) return;
    if (crumbs.length === 2) {
      await fsGoRoot();
      return;
    }
    const next = crumbs.slice(0, -1);
    fsBreadcrumb.set(next);
    const prev = next[next.length - 1];
    const root = fsCurrentRoot();
    if (root && prev) await loadDir(root, prev.path);
  }

  async function fsGoRoot(): Promise<void> {
    await loadRoots();
  }

  async function fsGoTo(index: number): Promise<void> {
    const root = fsCurrentRoot();
    if (index <= 0 || !root) {
      await fsGoRoot();
      return;
    }
    const crumbs = fsBreadcrumb();
    const crumb = crumbs[index];
    if (!crumb) return;
    fsBreadcrumb.set(crumbs.slice(0, index + 1));
    await loadDir(root, crumb.path);
  }

  async function refreshFs(): Promise<void> {
    const root = fsCurrentRoot();
    if (root) await loadDir(root, fsRelPath());
    else await loadRoots();
  }

  function toggleSelect(name: string): void {
    const cur = fsSelectedNames();
    fsSelectedNames.set(cur.includes(name) ? cur.filter((n) => n !== name) : [...cur, name]);
  }
  function toggleAll(): void {
    const files = fsEntries()
      .filter((entry) => !entry.isDir)
      .map((entry) => entry.name);
    const cur = fsSelectedNames();
    const allOn = files.length > 0 && files.every((name) => cur.includes(name));
    fsSelectedNames.set(allOn ? [] : files);
  }
  function clearSelection(): void {
    fsSelectedNames.set([]);
  }
  function resetFs(): void {
    fsRootsCache.splice(0, fsRootsCache.length);
    fsCurrentRoot.set(null);
    fsEntries.set([]);
    fsLoading.set(false);
    fsErrorKey.set("");
    fsNotice.set(null);
    fsRelPath.set("");
    fsBreadcrumb.set([{ name: "transfer.breadcrumb.home", path: "" }]);
    fsSelectedNames.set([]);
  }

  // ==================== tasks / receiving / history ====================
  const tasks = signal<Task[]>([]);
  const queuedPulls = signal<QueuedPull[]>([]);
  const receiving = signal<ReceivingTask[]>([]);
  const history = signal<HistoryEntry[]>([]);
  const batches = signal<PendingBatch[]>([]);
  const transferToasts = signal<TransferToast[]>([]);
  const allFilesPrompt = signal(false);
  const promptedBatches = signal<string[]>([]);
  const nowTick = signal(Date.now());
  const relayHintPaths = signal<string[] | null>(null);
  const historyClearConfirm = signal(false);

  const totalSpeed = computed(() => {
    let speed = 0;
    for (const task of tasks()) if (task.state === "transferring") speed += task.rateBps ?? 0;
    for (const rec of receiving()) if (rec.state === "transferring") speed += rec.rateBps ?? 0;
    return speed;
  });

  const currentBatch = computed(() => {
    const prompted = promptedBatches();
    const pending = batches()
      .filter((batch) => !prompted.includes(batch.batchId))
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt);
    return pending[0] ?? null;
  });

  const batchRemainingSeconds = computed(() => {
    const batch = currentBatch();
    if (!batch) return 0;
    const deadline = (batch.createdAt > 0 ? batch.createdAt : nowTick()) +
      settings().approvalTimeoutSec * 1000;
    return Math.max(0, Math.ceil((deadline - nowTick()) / 1000));
  });

  function markBatchPrompted(batchId: string): void {
    const cur = promptedBatches();
    if (!cur.includes(batchId)) promptedBatches.set([...cur, batchId]);
  }

  function applyTasks(raw: unknown): void {
    if (!Array.isArray(raw)) return;
    tasks.set(raw.map(mapWireTask).filter((task) => task.id !== ""));
  }
  function applyQueued(raw: unknown): void {
    queuedPulls.set(mapQueuedPulls(raw));
  }
  function applyBatches(raw: unknown): void {
    if (!Array.isArray(raw)) return;
    batches.set(raw.map(mapPendingBatch).filter((batch) => batch.batchId !== ""));
  }
  function applyReceiving(raw: unknown): void {
    if (!Array.isArray(raw)) return;
    receiving.set(raw.map(mapReceivingTask).filter((task) => task.sessionId !== ""));
  }
  function applyHistory(raw: unknown): void {
    if (!Array.isArray(raw)) return;
    const next = raw.map(mapHistoryEntry).filter((entry) => entry.id !== "");
    next.sort((a, b) => b.updatedAt - a.updatedAt);
    history.set(next);
  }

  async function refreshTasks(): Promise<void> {
    const [taskRes, queuedRes] = await Promise.allSettled([
      bridge.appInvoke("file-transfer.list-tasks", {}),
      bridge.appInvoke("file-transfer.list-queued-pulls", {}),
    ]);
    if (taskRes.status === "fulfilled") applyTasks(taskRes.value);
    else console.warn("[File Transfer] list-tasks failed:", taskRes.reason);
    if (queuedRes.status === "fulfilled") applyQueued(queuedRes.value);
    else console.warn("[File Transfer] list-queued-pulls failed:", queuedRes.reason);
  }

  async function refreshReceiving(): Promise<void> {
    const [b, r, h] = await Promise.allSettled([
      bridge.appInvoke("file-transfer.list-batches", {}),
      bridge.appInvoke("file-transfer.list-receiving", {}),
      bridge.appInvoke("file-transfer.list-history", {}),
    ]);
    if (b.status === "fulfilled") applyBatches(b.value);
    if (r.status === "fulfilled") applyReceiving(r.value);
    if (h.status === "fulfilled") applyHistory(h.value);
  }

  async function dispatchSend(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    try {
      await bridge.appInvoke("file-transfer.enqueue", { paths });
      showToast(t("transfer.upload.enqueued"), "success");
      if (isMobile) setMobileTab("transfers");
      else {
        queueOpen.set(true);
        queueTab.set("sending");
      }
    } catch (e) {
      console.warn("[File Transfer] enqueue failed:", e);
      showToast(t("transfer.error.sendFailed"), "error");
    }
  }

  async function relayHintNeeded(paths: string[]): Promise<boolean> {
    const active = peer().row;
    if (!active || active.transport !== "wan-relay") return false;
    const threshold = settings().relayMaxBytesPerTask;
    if (threshold <= 0) return true;
    try {
      const preview = (await bridge.appInvoke("file-transfer.preview-outgoing", { paths })) as {
        totalBytes?: number;
      };
      return (typeof preview?.totalBytes === "number" ? preview.totalBytes : 0) >= threshold;
    } catch (e) {
      console.warn("[File Transfer] preview-outgoing failed:", e);
      return true;
    }
  }

  async function requestUpload(): Promise<void> {
    if (!peer().online) {
      showToast(t("transfer.upload.offline"), "error");
      return;
    }
    let paths: string[];
    try {
      const raw = await bridge.appInvoke("file-transfer.pick-files", {});
      paths = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : [];
    } catch (e) {
      if (!isCancelledError(e)) {
        console.warn("[File Transfer] pick-files failed:", e);
        showToast(t("transfer.error.sendFailed"), "error");
      }
      return;
    }
    if (paths.length === 0) return;
    if (await relayHintNeeded(paths)) {
      relayHintPaths.set(paths);
      return;
    }
    await dispatchSend(paths);
  }

  async function confirmRelaySend(): Promise<void> {
    const paths = relayHintPaths() ?? [];
    relayHintPaths.set(null);
    await dispatchSend(paths);
  }
  function cancelRelaySend(): void {
    relayHintPaths.set(null);
  }

  async function downloadSelected(): Promise<void> {
    const root = fsCurrentRoot();
    const names = fsSelectedNames();
    if (!root || names.length === 0) return;
    if (!peer().online) {
      showToast(t("transfer.upload.offline"), "error");
      return;
    }
    try {
      const result = (await bridge.appInvoke("file-transfer.pull-files", {
        dirId: root.id,
        path: fsRelPath(),
        files: names,
      })) as { count?: number };
      clearSelection();
      showToast(t("transfer.saveTo.enqueued"), "success");
      if (isMobile) setMobileTab("transfers");
      else {
        queueOpen.set(true);
        queueTab.set("receiving");
      }
      if (!result || (typeof result.count === "number" && result.count <= 0)) {
        // server may still accept; keep toast
      }
    } catch (e) {
      console.warn("[File Transfer] pull-files failed:", e);
      showToast(t("transfer.table.dirUnavailable"), "error");
    }
  }

  async function cancelTask(id: string): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.cancel", { taskId: id });
    } catch (e) {
      console.warn("[File Transfer] cancel failed:", e);
      showToast(t("transfer.error.sendFailed"), "error");
    }
  }
  async function retryTask(id: string): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.retry", { taskId: id });
    } catch (e) {
      console.warn("[File Transfer] retry failed:", e);
      showToast(t("transfer.error.sendFailed"), "error");
    }
  }
  async function pauseTask(id: string): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.pause", { taskId: id });
    } catch (e) {
      console.warn("[File Transfer] pause failed:", e);
    }
  }
  async function resumeTask(id: string): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.resume", { taskId: id });
    } catch (e) {
      console.warn("[File Transfer] resume failed:", e);
    }
  }
  async function resumeAll(): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.resume-all", {});
    } catch (e) {
      console.warn("[File Transfer] resume-all failed:", e);
    }
  }
  async function approveBatch(batchId: string): Promise<boolean> {
    try {
      await bridge.appInvoke("file-transfer.approve-batch", { batchId });
      markBatchPrompted(batchId);
      if (!isMobile) {
        queueOpen.set(true);
        queueTab.set("receiving");
      } else {
        setMobileTab("transfers");
      }
      return true;
    } catch (e) {
      console.warn("[File Transfer] approve-batch failed:", e);
      showToast(t("transfer.error.sendFailed"), "error");
      return false;
    }
  }
  async function rejectBatch(batchId: string): Promise<boolean> {
    try {
      await bridge.appInvoke("file-transfer.reject-batch", { batchId });
      markBatchPrompted(batchId);
      return true;
    } catch (e) {
      console.warn("[File Transfer] reject-batch failed:", e);
      showToast(t("transfer.error.sendFailed"), "error");
      return false;
    }
  }
  async function cancelReceiving(sessionId: string): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.cancel-receiving", { sessionId });
    } catch (e) {
      console.warn("[File Transfer] cancel-receiving failed:", e);
    }
  }
  async function clearHistory(): Promise<void> {
    historyClearConfirm.set(false);
    try {
      await bridge.appInvoke("file-transfer.clear-history", {});
      history.set([]);
      await refreshReceiving();
    } catch (e) {
      console.warn("[File Transfer] clear-history failed:", e);
      showToast(t("transfer.error.sendFailed"), "error");
    }
  }
  async function openFolder(path: string): Promise<void> {
    if (!path) {
      showToast(t("transfer.history.openFolderNoDir"), "error");
      return;
    }
    try {
      await bridge.appInvoke("file-transfer.reveal-in-dir", { path });
    } catch (e) {
      console.warn("[File Transfer] reveal-in-dir failed:", e);
      if (isNeedsAllFilesAccess(e)) {
        allFilesPrompt.set(true);
      } else if (isUnsupportedError(e)) {
        showToast(t("transfer.history.openFolderUnsupported"), "error");
      } else {
        showToast(t("transfer.history.openFolderFailed"), "error");
      }
    }
  }

  function dismissAllFilesPrompt(): void {
    allFilesPrompt.set(false);
  }
  function dismissTransferToast(id: number): void {
    transferToasts.set(transferToasts().filter((item) => item.id !== id));
  }

  let toastEventSeq = 0;
  const toastEventTimers = new Map<number, ReturnType<typeof setTimeout>>();
  /** per-file 合并窗口：窗口内同一条 toast 累加，不新增行。 */
  let perFileToast: { id: number; expiresAt: number } | null = null;

  function handleTransferToast(payload: unknown): void {
    const p = (payload ?? {}) as Record<string, unknown>;
    const mode = p.mode === "batch" ? "batch" : "per-file";
    const name = typeof p.name === "string" ? p.name : "";
    const count = Math.max(1, Number(p.count ?? 1) || 1);
    const totalSize = Number(p.totalSize ?? 0) || 0;
    const now = Date.now();

    if (mode === "per-file" && perFileToast !== null && now < perFileToast.expiresAt) {
      const targetId = perFileToast.id;
      transferToasts.set(
        transferToasts().map((item) =>
          item.id === targetId
            ? {
                ...item,
                count: item.count + count,
                totalSize: (item.totalSize ?? 0) + totalSize,
              }
            : item,
        ),
      );
      return;
    }

    const id = ++toastEventSeq;
    transferToasts.set([...transferToasts(), { id, name, count, totalSize, mode }]);
    if (mode === "per-file") {
      perFileToast = { id, expiresAt: now + 3000 };
    }
    const timer = setTimeout(() => {
      dismissTransferToast(id);
      toastEventTimers.delete(id);
      if (perFileToast?.id === id) perFileToast = null;
    }, mode === "batch" ? 5000 : 3000);
    toastEventTimers.set(id, timer);
  }

  // ==================== consent ====================
  const CONSENT_TIMEOUT_MS = 30_000;
  const consentRequest = signal<ConsentRequest | null>(null);
  const consentRemaining = signal(30);
  const consentQueue: ConsentRequest[] = [];
  const consentSeen = new Set<string>();
  let consentSettleTimer: ReturnType<typeof setTimeout> | null = null;
  let consentTickTimer: ReturnType<typeof setInterval> | null = null;

  function parseConsent(payload: unknown): ConsentRequest | null {
    if (!payload || typeof payload !== "object") return null;
    const p = payload as Record<string, unknown>;
    if (typeof p.requestId !== "string" || !p.requestId) return null;
    if (typeof p.nodeId !== "string" || !p.nodeId) return null;
    return {
      requestId: p.requestId,
      nodeId: p.nodeId,
      fingerprintShort:
        typeof p.fingerprintShort === "string" && p.fingerprintShort
          ? p.fingerprintShort
          : p.nodeId.slice(0, 8),
      deviceName: typeof p.deviceName === "string" && p.deviceName ? p.deviceName : null,
    };
  }
  function clearConsentTimers(): void {
    if (consentSettleTimer) {
      clearTimeout(consentSettleTimer);
      consentSettleTimer = null;
    }
    if (consentTickTimer) {
      clearInterval(consentTickTimer);
      consentTickTimer = null;
    }
  }
  function showNextConsent(): void {
    const next = consentQueue.shift();
    if (!next) return;
    consentRequest.set(next);
    consentRemaining.set(30);
    clearConsentTimers();
    consentSettleTimer = setTimeout(() => void answerConsent(false), CONSENT_TIMEOUT_MS);
    consentTickTimer = setInterval(() => {
      consentRemaining.update((value) => (value > 0 ? value - 1 : 0));
    }, 1000);
  }
  async function answerConsent(accepted: boolean): Promise<void> {
    const request = consentRequest();
    if (!request) return;
    clearConsentTimers();
    consentRequest.set(null);
    try {
      await bridge.appInvoke("file-transfer.respond-consent", {
        requestId: request.requestId,
        accepted,
      });
    } catch (e) {
      console.warn("[File Transfer] respond-consent failed:", e);
    }
    showNextConsent();
  }
  function handleConsentRequested(payload: unknown): void {
    const request = parseConsent(payload);
    if (!request || consentSeen.has(request.requestId)) return;
    consentSeen.add(request.requestId);
    if (consentRequest() || consentQueue.length > 0) {
      consentQueue.push(request);
      return;
    }
    consentRequest.set(request);
    consentRemaining.set(30);
    clearConsentTimers();
    consentSettleTimer = setTimeout(() => void answerConsent(false), CONSENT_TIMEOUT_MS);
    consentTickTimer = setInterval(() => {
      consentRemaining.update((value) => (value > 0 ? value - 1 : 0));
    }, 1000);
  }
  async function acceptConsent(): Promise<void> {
    await answerConsent(true);
  }
  async function denyConsent(): Promise<void> {
    await answerConsent(false);
  }
  async function copyFingerprint(text: string): Promise<void> {
    try {
      await bridge.clipboardWrite(text);
      showToast(t("transfer.consent.copied"), "success");
    } catch (e) {
      console.warn("[File Transfer] clipboard write failed:", e);
      showToast(t("transfer.relayConfig.copyFailed"), "error");
    }
  }

  // ==================== trusted / my device / relay ====================
  const trustedPeers = signal<TrustedPeer[]>([]);
  const trustedState = signal<TrustedLoadState>("idle");
  const trustedError = signal("");
  async function loadTrusted(): Promise<void> {
    trustedState.set("loading");
    try {
      const raw = await bridge.appInvoke("file-transfer.list-trusted", {});
      trustedPeers.set(normalizeTrustedPeers(raw));
      trustedState.set("ready");
      trustedError.set("");
    } catch (e) {
      trustedState.set("error");
      trustedError.set(t("transfer.trusted.loadFailed"));
      console.warn("[File Transfer] list-trusted failed:", e);
    }
  }
  async function revokeTrusted(nodeId: string): Promise<void> {
    try {
      await bridge.appInvoke("file-transfer.revoke-trusted", { nodeId });
      const removed = trustedPeers().find((p) => p.nodeId === nodeId);
      trustedPeers.set(trustedPeers().filter((p) => p.nodeId !== nodeId));
      if (removed) showToast(t("transfer.trusted.revokedToast", { name: removed.displayName ?? removed.fingerprintShort }), "success");
    } catch (e) {
      trustedError.set(t("transfer.trusted.revokeFailed"));
      showToast(t("transfer.trusted.revokeFailed"), "error");
      console.warn("[File Transfer] revoke-trusted failed:", e);
    }
  }

  const myDevice = signal<MyDeviceInfo>({ ...EMPTY_MY_DEVICE });
  const myDeviceLoading = signal(false);
  const myDeviceError = signal("");
  const relayRevealed = signal(false);
  const relayNow = signal(Date.now());
  const relayTimer = setInterval(() => relayNow.update(() => Date.now()), 30_000);

  async function loadMyDevice(): Promise<void> {
    myDeviceLoading.set(true);
    myDeviceError.set("");
    try {
      const raw = await bridge.appInvoke("file-transfer.get-my-device", {});
      myDevice.set(normalizeMyDevice(raw));
    } catch (e) {
      myDeviceError.set(t("transfer.relayConfig.loadFailed"));
      console.warn("[File Transfer] get-my-device failed:", e);
    } finally {
      myDeviceLoading.set(false);
    }
  }

  const relayShareUri = computed(() => {
    const info = myDevice();
    const addrs = info.relayAddrs ?? [];
    if (addrs.length === 0) return "";
    try {
      return buildRelayConfigShare({
        relayAddrs: addrs,
        room: info.relayRoom ?? "",
        wanPolicy: info.wanPolicy === "blocked" ? "blocked" : "allowed",
        deviceName: info.deviceName ?? "",
      });
    } catch (e) {
      console.warn("[File Transfer] build relay share failed:", e);
      return "";
    }
  });

  async function copyRelayShare(): Promise<void> {
    const uri = relayShareUri();
    if (!uri) {
      showToast(t("transfer.relayConfig.shareRelayMissing"), "error");
      return;
    }
    try {
      await bridge.clipboardWrite(uri);
      showToast(t("transfer.relayConfig.copied"), "success");
    } catch (e) {
      console.warn("[File Transfer] relay share copy failed:", e);
      showToast(t("transfer.relayConfig.copyFailed"), "error");
    }
  }

  async function importRelayText(text: string): Promise<boolean> {
    const parsed = parseRelayConfigShare(text);
    if (!parsed.ok) {
      showToast(t("transfer.relayConfig.importFailed"), "error");
      return false;
    }
    try {
      await bridge.appInvoke("file-transfer.import-relay-config", {
        source: "qr",
        relayAddrs: parsed.share.relayAddrs,
        room: parsed.share.room,
      });
      await Promise.all([loadMyDevice(), loadSettings()]);
      showToast(t("transfer.relayConfig.imported"), "success");
      return true;
    } catch (e) {
      console.warn("[File Transfer] import-relay-config failed:", e);
      showToast(t("transfer.relayConfig.importFailed"), "error");
      return false;
    }
  }

  // ==================== update ====================
  const updateStatus = signal<"idle" | "checking" | "up-to-date" | "available" | "error">("idle");
  const updateVersion = signal("");
  const updateCurrentVersion = signal("");
  async function checkForUpdate(): Promise<void> {
    if (isMobile) return;
    updateStatus.set("checking");
    try {
      const result = await bridge.checkForUpdate();
      updateCurrentVersion.set(result.current_version ?? "");
      if (result.available && result.latest_version) {
        updateVersion.set(result.latest_version);
        updateStatus.set("available");
      } else {
        updateStatus.set("up-to-date");
      }
    } catch (e) {
      console.warn("[File Transfer] update check failed:", e);
      updateStatus.set("error");
    }
  }

  // ==================== lifecycle ====================
  const disposers: Array<() => void> = [];
  let tickTimer: ReturnType<typeof setTimeout> | null = null;
  let started = false;
  let disposed = false;

  function handlePeerCancelled(): void {
    showToast(t("transfer.task.cancelledToast"), "info");
  }

  async function sendToDevice(nodeId: string): Promise<void> {
    const row = rows().find((r) => r.nodeId === nodeId);
    if (!row || !row.fileTransfer) return;
    if (row.status !== "connected") {
      const status = await connect(nodeId, row.status === "idle" && row.wanAvailable && !row.lanAvailable ? { relayOnly: true } : undefined);
      if (status !== "connected") return;
    }
    if (!(await switchPeer(nodeId))) return;
    await requestUpload();
  }

  function start(): void {
    if (started || disposed) return;
    started = true;
    const on = (topic: string, handler: (data: unknown) => void) => {
      disposers.push(bridge.onPluginEvent(topic, handler));
    };
    on("plugin:file-transfer:mdns-found", handleFound);
    on("plugin:file-transfer:mdns-lost", handleLost);
    on("plugin:file-transfer:relay-devices", handleRelayDevices);
    on("plugin:file-transfer:connection-changed", handleConnectionChanged);
    on("plugin:file-transfer:tasks-changed", (payload) => applyTasks(payload));
    on("plugin:file-transfer:queued-pulls-changed", (payload) => applyQueued(payload));
    on("plugin:file-transfer:batches-changed", (payload) => applyBatches(payload));
    on("plugin:file-transfer:receiving-changed", (payload) => applyReceiving(payload));
    on("plugin:file-transfer:history-changed", (payload) => applyHistory(payload));
    on("plugin:file-transfer:peer-cancelled", handlePeerCancelled);
    on("plugin:file-transfer:toast", handleTransferToast);
    on("plugin:file-transfer:consent-requested", handleConsentRequested);
    disposers.push(bridge.onBackRequest((requestId) => {
      const consumed = requestBack();
      void bridge.backResult(requestId, consumed);
    }));
    disposers.push(bridge.onLocaleChange((next) => locale.set(normalizeLocale(next))));
    disposers.push(bridge.onActiveChange((active) => {
      if (!active) {
        if (toastTimer) clearTimeout(toastTimer);
      } else if (!disposed) {
        void refreshDevices();
      }
    }));

    tickTimer = setInterval(() => {
      nowTick.set(Date.now());
      const batch = currentBatch();
      if (batch && batchRemainingSeconds() <= 0) markBatchPrompted(batch.batchId);
    }, 1000);

    void (async () => {
      try {
        const snap = (await bridge.appInvoke("file-transfer.get-device-snapshot", {})) as {
          devices?: Array<Record<string, unknown>>;
        };
        const list: DiscoveredDevice[] = Array.isArray(snap?.devices)
          ? snap.devices
              .filter((d) => typeof d?.nodeId === "string" && d.nodeId !== "")
              .filter((d) => d.paired === true || isWithinRestoreWindow(d.lastSeenMs, Date.now()))
              .map((d) => {
                const capHex = typeof d.capabilitiesHex === "string" ? d.capabilitiesHex : "";
                const lastTransport = normalizeTransport(d.lastTransport);
                return {
                  nodeId: String(d.nodeId),
                  deviceName: typeof d.deviceName === "string" ? d.deviceName : "",
                  addr: typeof d.addr === "string" ? d.addr : "",
                  port: typeof d.port === "number" ? d.port : 0,
                  fileTransfer: capHex === "" ? true : (Number.parseInt(capHex, 16) & 1) !== 0,
                  ...(typeof d.instanceName === "string" && d.instanceName ? { instanceName: d.instanceName } : {}),
                  ...(Array.isArray(d.addrs) && d.addrs.length ? { addrs: d.addrs.filter((x): x is string => typeof x === "string") } : {}),
                  ...(Array.isArray(d.lanAddrs) && d.lanAddrs.length ? { lanAddrs: d.lanAddrs.filter((x): x is string => typeof x === "string") } : {}),
                  ...(d.paired === true ? { paired: true } : {}),
                  ...(d.relay === true ? { relay: true } : {}),
                  ...(lastTransport ? { lastTransport } : {}),
                  lastSeenMs: typeof d.lastSeenMs === "number" ? d.lastSeenMs : 0,
                  restored: true,
                };
              })
          : [];
        if (list.length > 0 && devices().length === 0) devices.set(list);
      } catch (e) {
        console.warn("[File Transfer] get-device-snapshot failed:", e);
      }
    })();
    void refreshDevices();
    void loadSettings();
    void refreshTasks();
    void refreshReceiving();
    void loadTrusted();
    void loadMyDevice();
  }

  function dispose(): void {
    disposed = true;
    for (const d of disposers.splice(0)) {
      try {
        d();
      } catch {
        // ignore cleanup failure
      }
    }
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
    if (snapshotTimer) clearTimeout(snapshotTimer);
    snapshotTimer = null;
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = null;
    clearInterval(relayTimer);
    clearConsentTimers();
    for (const timer of toastEventTimers.values()) clearTimeout(timer);
    toastEventTimers.clear();
  }

  return {
    bridge,
    isMobile,
    locale,
    t,
    toast,
    showToast,
    dismissToast,
    mobileTab,
    settingsOpen,
    devicesPanelOpen,
    queueOpen,
    queueTab,
    openSettings,
    closeSettings,
    setMobileTab,
    requestBack,
    settings,
    rootItems,
    settingsLoading,
    settingsError,
    loadSettings,
    addRoot,
    removeRoot,
    pickDownloadDir,
    openDownloadDir,
    setReceivingPolicy,
    setApprovalTimeoutSec,
    setConcurrency,
    setAllowWan,
    setRelayMaxBytes,
    devices,
    rows,
    peer,
    relayDiscovery,
    scanBusy,
    refreshDevices,
    connect,
    disconnect,
    switchPeer,
    removeRemotePeer,
    sendToDevice,
    fsCurrentRoot,
    fsEntries,
    fsLoading,
    fsErrorKey,
    fsNotice,
    fsRelPath,
    fsBreadcrumb,
    fsSelectedNames,
    fsSelectedTotalSize,
    loadRoots,
    cd,
    fsUp,
    fsGoRoot,
    fsGoTo,
    refreshFs,
    toggleSelect,
    toggleAll,
    clearSelection,
    resetFs,
    tasks,
    queuedPulls,
    receiving,
    history,
    batches,
    transferToasts,
    allFilesPrompt,
    totalSpeed,
    currentBatch,
    batchRemainingSeconds,
    refreshTasks,
    refreshReceiving,
    requestUpload,
    downloadSelected,
    relayHintPaths,
    confirmRelaySend,
    cancelRelaySend,
    cancelTask,
    retryTask,
    pauseTask,
    resumeTask,
    resumeAll,
    approveBatch,
    rejectBatch,
    cancelReceiving,
    markBatchPrompted,
    historyClearConfirm,
    clearHistory,
    openFolder,
    dismissAllFilesPrompt,
    dismissTransferToast,
    consentRequest,
    consentRemaining,
    acceptConsent,
    denyConsent,
    copyFingerprint,
    trustedPeers,
    trustedState,
    trustedError,
    loadTrusted,
    revokeTrusted,
    myDevice,
    myDeviceLoading,
    myDeviceError,
    relayRevealed,
    relayShareUri,
    loadMyDevice,
    importRelayText,
    copyRelayShare,
    updateStatus,
    updateVersion,
    updateCurrentVersion,
    checkForUpdate,
    start,
    dispose,
  };
}
