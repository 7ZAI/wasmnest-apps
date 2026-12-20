/**
 * 设备配对域状态（切片 2）
 *
 * 数据面只走插件命令：
 * - 配对码：`session.pairing.generate` / `session.pairing.status` / `session.pairing.clear`
 * - 设备：`session.devices.paired-list` / `session.devices.revoke`
 * - 历史：`session.devices.history-list` / `session.devices.history-clear`
 * - 网络：`session.network.info`
 *
 * 在线态来自插件事件 `device:connected` / `device:disconnected`（载荷 fingerprint），
 * 设备清单本身由宿主持久化；事件只叠加在线标记。
 */
import { computed, signal, type Accessor, type Signal } from "nsh";
import type { BedcodeStore } from "../store";
import type {
  ConnectionHistoryEntry,
  DeviceEventPayload,
  LocalNetworkInfo,
  PairedDeviceGroups,
  PairedDeviceInfo,
  PairingCodeInfo,
} from "./types";

export interface PairingStore {
  pairingCode: Signal<PairingCodeInfo | null>;
  remainingSeconds: Signal<number>;
  generating: Signal<boolean>;
  devices: Signal<PairedDeviceInfo[]>;
  groups: Accessor<PairedDeviceGroups>;
  devicesLoading: Signal<boolean>;
  network: Signal<LocalNetworkInfo>;
  selectedHost: Signal<string>;
  historyDeviceId: Signal<string>;
  history: Signal<ConnectionHistoryEntry[]>;
  historyLoading: Signal<boolean>;
  error: Signal<string>;
  loadNetwork(): Promise<void>;
  generateCode(): Promise<void>;
  restoreCode(): Promise<void>;
  cancelCode(): Promise<void>;
  loadDevices(): Promise<void>;
  removeDevice(deviceId: string): Promise<void>;
  selectHost(ip: string): Promise<void>;
  loadHistory(deviceId: string): Promise<void>;
  clearHistory(): Promise<void>;
  refreshAll(): Promise<void>;
  dispose(): void;
}

const QR_HOST_STORAGE_KEY = "pairing.qrHost";

export function createPairingStore(
  root: Pick<BedcodeStore, "bridge" | "commands" | "t">,
): PairingStore {
  const bridge = root.bridge;
  const commands = root.commands;
  const pairingCode = signal<PairingCodeInfo | null>(null);
  const remainingSeconds = signal(0);
  const generating = signal(false);
  const devices = signal<PairedDeviceInfo[]>([]);
  const devicesLoading = signal(false);
  const network = signal<LocalNetworkInfo>({ port: 0, addresses: [] });
  const selectedHost = signal("");
  const historyDeviceId = signal("");
  const history = signal<ConnectionHistoryEntry[]>([]);
  const historyLoading = signal(false);
  const error = signal("");
  const onlineFingerprints = signal<ReadonlySet<string>>(new Set());

  const groups = computed<PairedDeviceGroups>(() => ({
    online: devices().filter((d) => onlineFingerprints().has(d.deviceFingerprint)),
    offline: devices().filter((d) => !onlineFingerprints().has(d.deviceFingerprint)),
  }));

  const disposers: Array<() => void> = [];
  let codeTimer: number | null = null;
  let disposed = false;

  function stopCodeTimer(): void {
    if (codeTimer !== null) {
      clearInterval(codeTimer);
      codeTimer = null;
    }
  }

  function startCodeTimer(expiresIn: number): void {
    stopCodeTimer();
    remainingSeconds.set(Math.max(0, Math.floor(expiresIn)));
    codeTimer = setInterval(() => {
      const next = Math.max(0, remainingSeconds() - 1);
      remainingSeconds.set(next);
      if (next === 0) {
        stopCodeTimer();
        pairingCode.set(null);
      }
    }, 1000) as unknown as number;
  }

  async function loadNetwork(): Promise<void> {
    try {
      const info = await commands.invoke<LocalNetworkInfo>("session.network.info", {});
      const port = typeof info?.port === "number" ? info.port : 0;
      const addresses = Array.isArray(info?.addresses)
        ? info.addresses.filter((x): x is string => typeof x === "string")
        : [];
      network.set({ port, addresses });
      // 存储里的 host 只是候选：不在当前枚举内立即回落首个可用地址
      const saved = await bridge.storageGet<string>(QR_HOST_STORAGE_KEY);
      const valid = typeof saved === "string" && addresses.includes(saved);
      const next = valid ? saved : (addresses[0] ?? "");
      selectedHost.set(next);
      if (!valid && next) await bridge.storageSet(QR_HOST_STORAGE_KEY, next);
    } catch (e) {
      console.warn("[BedCode] network info failed:", e);
      error.set(root.t("pairing.network.noIpv4"));
    }
  }

  async function generateCode(): Promise<void> {
    if (generating()) return;
    generating.set(true);
    error.set("");
    try {
      const info = await commands.invoke<PairingCodeInfo>("session.pairing.generate", {});
      pairingCode.set(info);
      startCodeTimer(info?.expires_in ?? 0);
    } catch (e) {
      console.error("[BedCode] pairing generate failed:", e);
      error.set(root.t("pairing.code.generateFailed"));
    } finally {
      generating.set(false);
    }
  }

  async function restoreCode(): Promise<void> {
    try {
      const info = await commands.invoke<PairingCodeInfo | null>("session.pairing.status", {});
      if (info && info.code) {
        pairingCode.set(info);
        startCodeTimer(info.expires_in ?? 0);
      }
    } catch (e) {
      // 恢复失败不清空已有展示，只记日志（用户可手动重新生成）
      console.warn("[BedCode] pairing status failed:", e);
    }
  }

  async function cancelCode(): Promise<void> {
    stopCodeTimer();
    pairingCode.set(null);
    remainingSeconds.set(0);
    try {
      await commands.invoke("session.pairing.clear", {});
    } catch (e) {
      console.error("[BedCode] pairing clear failed:", e);
      error.set(root.t("pairing.code.cancelFailed"));
    }
  }

  async function loadDevices(): Promise<void> {
    devicesLoading.set(true);
    try {
      const list = await commands.invoke<PairedDeviceInfo[]>("session.devices.paired-list", {});
      devices.set(Array.isArray(list) ? list : []);
      error.set("");
    } catch (e) {
      console.error("[BedCode] paired-list failed:", e);
      error.set(root.t("pairing.devices.loadFailed"));
    } finally {
      devicesLoading.set(false);
    }
  }

  async function removeDevice(deviceId: string): Promise<void> {
    try {
      await commands.invoke("session.devices.revoke", { id: deviceId });
      devices.set(devices().filter((d) => d.id !== deviceId));
    } catch (e) {
      console.error("[BedCode] device revoke failed:", e);
      error.set(root.t("pairing.devices.removeFailed"));
    }
  }

  async function selectHost(ip: string): Promise<void> {
    selectedHost.set(ip);
    try {
      await bridge.storageSet(QR_HOST_STORAGE_KEY, ip);
    } catch (e) {
      console.warn("[BedCode] save qr host failed:", e);
    }
  }

  async function loadHistory(deviceId: string): Promise<void> {
    historyDeviceId.set(deviceId);
    historyLoading.set(true);
    try {
      const list = await commands.invoke<ConnectionHistoryEntry[]>(
        "session.devices.history-list",
        { deviceId },
      );
      history.set(Array.isArray(list) ? list : []);
    } catch (e) {
      console.error("[BedCode] history-list failed:", e);
      error.set(root.t("pairing.history.loadFailed"));
    } finally {
      historyLoading.set(false);
    }
  }

  async function clearHistory(): Promise<void> {
    const deviceId = historyDeviceId();
    if (!deviceId) return;
    try {
      await commands.invoke("session.devices.history-clear", { deviceId });
      history.set([]);
    } catch (e) {
      console.error("[BedCode] history-clear failed:", e);
      error.set(root.t("pairing.history.loadFailed"));
    }
  }

  async function refreshAll(): Promise<void> {
    await Promise.all([loadNetwork(), loadDevices(), restoreCode()]);
  }

  function handleDeviceEvent(payload: unknown, connected: boolean): void {
    const fingerprint = (payload as DeviceEventPayload | null)?.fingerprint;
    if (typeof fingerprint !== "string" || fingerprint === "") return;
    const next = new Set(onlineFingerprints());
    if (connected) next.add(fingerprint);
    else next.delete(fingerprint);
    onlineFingerprints.set(next);
  }

  disposers.push(
    commands.on("device:connected", (payload) => handleDeviceEvent(payload, true)),
  );
  disposers.push(
    commands.on("device:disconnected", (payload) => handleDeviceEvent(payload, false)),
  );

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    stopCodeTimer();
    for (const off of disposers.splice(0)) {
      try {
        off();
      } catch {
        // 清理失败不阻断其余
      }
    }
  }

  return {
    pairingCode,
    remainingSeconds,
    generating,
    devices,
    groups,
    devicesLoading,
    network,
    selectedHost,
    historyDeviceId,
    history,
    historyLoading,
    error,
    loadNetwork,
    generateCode,
    restoreCode,
    cancelCode,
    loadDevices,
    removeDevice,
    selectHost,
    loadHistory,
    clearHistory,
    refreshAll,
    dispose,
  };
}