/**
 * Remote Services state: relay config, connectivity probe and the WAN registry.
 *
 * One store per app surface. Signals are created in the root component body and
 * async work is started there; `stop` cancels nothing persistent (no timers),
 * but marks the surface inactive so late completions do not write state.
 */
import { computed, signal, type Accessor, type Signal } from "nsh";
import {
  createHostBridge,
  describeHostError,
  parseHostError,
  type HostBridge,
} from "../../../shared/nsh-sdk/index";
import {
  RELAY_COMMANDS,
  WAN_POLICY_COMMANDS,
  effectiveAllowWan,
  isProbeReport,
  partitionWanRows,
  probeErrorKey,
  splitWireError,
  toStoredRelay,
  type RelayProbeFailure,
  type RelayProbeReport,
  type WanPolicyRow,
} from "./logic";
import {
  isRelayConfigShare,
  parseRelayConfigShare,
  relayImportFromShare,
} from "./relay/relayShare";
import { parseRelayImport, resolvePeerIdentity, type RelayImport } from "./relay/relayImport";
import { createTranslator, normalizeLocale, type NetConfigLocale, type Translate } from "./i18n";
import type {
  HostPluginInfo,
  RelayConfigView,
  StoredRelaySettings,
  WanPolicy,
  WanPolicyPruneResult,
} from "./types";

export interface ImportError {
  key: string;
  detail?: string;
}

export interface NetConfigStore {
  bridge: HostBridge;
  locale: Signal<NetConfigLocale>;
  active: Signal<boolean>;
  t: Translate;

  config: Accessor<StoredRelaySettings | null>;
  relayLoaded: Accessor<boolean>;
  relayError: Accessor<string | null>;
  relayBusy: Accessor<boolean>;
  relayCleared: Signal<boolean>;
  importError: Signal<ImportError | null>;
  importOk: Signal<boolean>;
  loadRelay: () => Promise<void>;
  saveRelay: (imported: RelayImport) => Promise<boolean>;
  clearRelay: () => Promise<boolean>;
  submitImport: (text: string) => Promise<boolean>;
  removeConfig: () => Promise<void>;

  probeRunning: Accessor<boolean>;
  probeReport: Accessor<RelayProbeReport | null>;
  probeFailure: Accessor<RelayProbeFailure | null>;
  runProbe: () => Promise<void>;
  resetProbe: () => void;

  wanRows: Accessor<WanPolicyRow[]>;
  wanOrphanRows: Accessor<WanPolicyRow[]>;
  wanHostsError: Accessor<string | null>;
  wanError: Signal<string | null>;
  wanBusy: Accessor<boolean>;
  wanClearedCount: Signal<number>;
  loadWan: () => Promise<void>;
  setWan: (pluginId: string, allowWan: boolean) => Promise<void>;
  pruneOrphans: () => Promise<void>;

  allowedWanCount: Accessor<number>;
  configuredButWanOff: Accessor<boolean>;
  probeUnsupported: Accessor<boolean>;
  refresh: () => Promise<void>;
  start: () => void;
  stop: () => void;
}

function messageOf(error: unknown): string {
  return describeHostError(error);
}

export function createNetConfigStore(bridge: HostBridge = createHostBridge()): NetConfigStore {
  const locale = signal<NetConfigLocale>(normalizeLocale(bridge.params.locale));
  const active = signal<boolean>(true);
  const t = createTranslator(() => locale());

  // ==================== relay ====================
  const config = signal<StoredRelaySettings | null>(null);
  const relayLoaded = signal(false);
  const relayError = signal<string | null>(null);
  const relayBusy = signal(false);
  const relayCleared = signal(false);
  const importError = signal<ImportError | null>(null);
  const importOk = signal(false);

  async function loadRelay(): Promise<void> {
    relayError.set(null);
    try {
      const payload = await bridge.appInvoke<RelayConfigView>(RELAY_COMMANDS.get);
      if (!payload || typeof payload !== "object" || typeof payload.configured !== "boolean") {
        throw new Error("unexpected payload from net-config.relay.get");
      }
      const next = payload.config ?? null;
      if (next) {
        // 存储内容也可能被手工改过：指纹必须能从 PeerId 本地复算且一致，
        // 否则「已本地复算校验」就是假标。
        const identity = await resolvePeerIdentity(next.peerId);
        if (!identity || identity.fingerprint !== next.peerIdSha256) {
          throw new Error("relay fingerprint does not match the stored PeerId");
        }
      }
      config.set(next);
    } catch (error) {
      // 保留上一次成功数据（若有）并上屏原因，不清成空表。
      relayError.set(messageOf(error));
    } finally {
      relayLoaded.set(true);
    }
  }

  async function saveRelay(imported: RelayImport): Promise<boolean> {
    if (relayBusy()) return false;
    relayBusy.set(true);
    try {
      const saved = await bridge.appInvoke<StoredRelaySettings>(RELAY_COMMANDS.save, {
        config: toStoredRelay(imported),
      });
      config.set(saved);
      relayError.set(null);
      relayLoaded.set(true);
      relayCleared.set(false);
      return true;
    } catch {
      return false;
    } finally {
      relayBusy.set(false);
    }
  }

  async function clearRelay(): Promise<boolean> {
    if (relayBusy()) return false;
    relayBusy.set(true);
    try {
      await bridge.appInvoke(RELAY_COMMANDS.clear);
      config.set(null);
      relayError.set(null);
      relayLoaded.set(true);
      relayCleared.set(true);
      return true;
    } catch {
      return false;
    } finally {
      relayBusy.set(false);
    }
  }

  async function submitImport(text: string): Promise<boolean> {
    if (relayBusy()) return false;
    importError.set(null);
    importOk.set(false);
    relayCleared.set(false);

    if (isRelayConfigShare(text.trim())) {
      const parsedShare = parseRelayConfigShare(text);
      if (!parsedShare.ok) {
        importError.set({
          key: parsedShare.reason === "version-unsupported" ? "scan.version" : "scan.parseFailed",
        });
        return false;
      }
      const imported = await relayImportFromShare(parsedShare.share);
      if (!imported) {
        importError.set({ key: "scan.parseFailed" });
        return false;
      }
      const saved = await saveRelay(imported);
      if (!saved) {
        importError.set({ key: "relay.import.saveFailed" });
        return false;
      }
      importOk.set(true);
      resetProbe();
      return true;
    }

    const result = await parseRelayImport(text);
    if (!result.ok) {
      importError.set({ key: result.errorKey, detail: result.detail });
      return false;
    }
    const saved = await saveRelay(result.value);
    if (!saved) {
      importError.set({ key: "relay.import.saveFailed" });
      return false;
    }
    importOk.set(true);
    // 地址变了：上一轮探测结论不再指代当前配置。
    resetProbe();
    return true;
  }

  async function removeConfig(): Promise<void> {
    if (relayBusy()) return;
    importOk.set(false);
    importError.set(null);
    const cleared = await clearRelay();
    if (!cleared) {
      importError.set({ key: "relay.import.clearFailed" });
      return;
    }
    resetProbe();
  }

  // ==================== probe ====================
  const probeRunning = signal(false);
  const probeReport = signal<RelayProbeReport | null>(null);
  const probeFailure = signal<RelayProbeFailure | null>(null);

  function resetProbe(): void {
    probeReport.set(null);
    probeFailure.set(null);
  }

  function failureOf(error: unknown): RelayProbeFailure {
    const parsed = parseHostError(error);
    if (parsed.code === "ERR_PERMISSION_DENIED") {
      return { key: probeErrorKey("permission"), code: "permission", detail: "" };
    }
    const { code, detail } = splitWireError(messageOf(error));
    return { key: probeErrorKey(code), code, detail };
  }

  async function runProbe(): Promise<void> {
    if (probeRunning()) return;
    probeRunning.set(true);
    // 新一轮开始即清掉上一轮结论：不让旧「成功」与新一轮失败同屏。
    resetProbe();
    try {
      const payload = await bridge.appInvoke<RelayProbeReport>(RELAY_COMMANDS.probe);
      if (!isProbeReport(payload)) {
        throw new Error("unexpected payload from net-config.relay.probe");
      }
      probeReport.set(payload);
    } catch (error) {
      probeFailure.set(failureOf(error));
    } finally {
      probeRunning.set(false);
    }
  }

  // ==================== WAN registry ====================
  const policy = signal<WanPolicy | null>(null);
  const hosts = signal<HostPluginInfo[]>([]);
  const hostsLoaded = signal(false);
  const wanHostsError = signal<string | null>(null);
  const wanError = signal<string | null>(null);
  const wanBusy = signal(false);
  const wanClearedCount = signal(0);

  const partition = computed(() =>
    partitionWanRows(policy()?.apps ?? {}, hosts(), hostsLoaded()),
  );
  const wanRows = computed(() => partition().rows);
  const wanOrphanRows = computed(() => partition().orphans);

  async function loadWan(): Promise<void> {
    wanError.set(null);
    wanClearedCount.set(0);
    // 先取宿主清单，保证注册表首次上屏就按安装态分桶（避免失效条目闪进业务列表）。
    // 清单只用于判定安装态与补显示名：读不到时**不过滤**。
    wanHostsError.set(null);
    try {
      const list = await bridge.hostCall<HostPluginInfo[]>("host.plugin_list_loaded", {});
      if (!Array.isArray(list)) {
        throw new Error("unexpected payload from host.plugin_list_loaded");
      }
      hosts.set(list);
      hostsLoaded.set(true);
    } catch (error) {
      hostsLoaded.set(false);
      wanHostsError.set(messageOf(error));
    }
    try {
      const next = await bridge.appInvoke<WanPolicy>(WAN_POLICY_COMMANDS.get);
      if (!next || typeof next !== "object" || typeof next.apps !== "object") {
        throw new Error("unexpected payload from net-config.wan-policy.get");
      }
      policy.set(next);
    } catch (error) {
      wanError.set(messageOf(error));
    }
  }

  async function setWan(pluginId: string, allowWan: boolean): Promise<void> {
    if (wanBusy()) return;
    wanBusy.set(true);
    try {
      const next = await bridge.appInvoke<WanPolicy>(WAN_POLICY_COMMANDS.set, {
        pluginId,
        allowWan,
      });
      if (next && typeof next === "object" && typeof next.apps === "object") {
        policy.set(next);
      }
      wanError.set(null);
    } catch (error) {
      wanError.set(messageOf(error));
    } finally {
      wanBusy.set(false);
    }
  }

  async function pruneOrphans(): Promise<void> {
    const pluginIds = wanOrphanRows().map((row) => row.pluginId);
    if (pluginIds.length === 0 || wanBusy()) return;
    wanBusy.set(true);
    try {
      const result = await bridge.appInvoke<WanPolicyPruneResult>(WAN_POLICY_COMMANDS.prune, {
        pluginIds,
      });
      if (
        !result ||
        typeof result !== "object" ||
        typeof result.removed !== "number" ||
        typeof result.policy?.apps !== "object"
      ) {
        throw new Error("unexpected payload from net-config.wan-policy.prune");
      }
      policy.set(result.policy);
      wanClearedCount.set(result.removed);
      wanError.set(null);
    } catch (error) {
      wanError.set(messageOf(error));
    } finally {
      wanBusy.set(false);
    }
  }

  // ==================== derived ====================
  const allowedWanCount = computed(
    () => wanRows().filter((row) => effectiveAllowWan(row.entry)).length,
  );
  /** 已配置地址但所有业务都关着外网：状态必须区分「未配置」与「配置了但关闭」 */
  const configuredButWanOff = computed(() => config() !== null && allowedWanCount() === 0);
  const probeUnsupported = computed(() => probeFailure()?.code === "tunnel-unavailable");

  async function refresh(): Promise<void> {
    await Promise.all([loadRelay(), loadWan()]);
  }

  function start(): void {
    void refresh();
  }

  function stop(): void {
    active.set(false);
  }

  return {
    bridge,
    locale,
    active,
    t,
    config,
    relayLoaded,
    relayError,
    relayBusy,
    relayCleared,
    importError,
    importOk,
    loadRelay,
    saveRelay,
    clearRelay,
    submitImport,
    removeConfig,
    probeRunning,
    probeReport,
    probeFailure,
    runProbe,
    resetProbe,
    wanRows,
    wanOrphanRows,
    wanHostsError,
    wanError,
    wanBusy,
    wanClearedCount,
    loadWan,
    setWan,
    pruneOrphans,
    allowedWanCount,
    configuredButWanOff,
    probeUnsupported,
    refresh,
    start,
    stop,
  };
}
