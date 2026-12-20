import { computed, signal, type Accessor, type Signal } from "nsh";
import type { HostBridge } from "../../../shared/nsh-sdk/index";
import { describeHostError } from "../../../shared/nsh-sdk/index";
import {
  AUTH_CENTER_CONSUMERS,
  consumerPresence,
  consumerStateError,
  type ConsumerPresence,
} from "./consumers";
import { createTranslator, normalizeLocale, type AuthLocale, type Translate } from "./i18n";
import type {
  AuthCenterConsumer,
  CenterState,
  CenterStatus,
  HostPluginInfo,
  KeyRotationView,
  KeyStatusView,
} from "./types";

export interface ConsumerRow {
  consumer: AuthCenterConsumer;
  presence: ConsumerPresence;
  stateError: string | null;
}

export interface AuthCenterStore {
  locale: Signal<AuthLocale>;
  t: Translate;
  status: Accessor<CenterStatus | null>;
  statusError: Accessor<string | null>;
  statusLoading: Accessor<boolean>;
  centerState: Accessor<CenterState>;
  methods: Accessor<CenterStatus["methods"]>;
  rows: Accessor<ConsumerRow[]>;
  infos: Accessor<HostPluginInfo[] | null>;
  infosError: Accessor<string | null>;
  infosLoading: Accessor<boolean>;
  keyStatus: Accessor<KeyStatusView | null>;
  keyError: Accessor<string | null>;
  keyNotice: Accessor<string | null>;
  keyBusy: Accessor<boolean>;
  loadStatus: () => Promise<void>;
  loadInfos: () => Promise<void>;
  loadKeys: () => Promise<void>;
  rotateKey: () => Promise<void>;
  start: () => void;
}

export function createAuthCenterStore(bridge: HostBridge): AuthCenterStore {
  const locale = signal<AuthLocale>(normalizeLocale(bridge.params.locale));
  const t = createTranslator(() => locale());

  const status = signal<CenterStatus | null>(null);
  const statusError = signal<string | null>(null);
  const statusLoading = signal(false);

  const infos = signal<HostPluginInfo[] | null>(null);
  const infosError = signal<string | null>(null);
  const infosLoading = signal(true);

  const keyStatus = signal<KeyStatusView | null>(null);
  const keyError = signal<string | null>(null);
  const keyNotice = signal<string | null>(null);
  const keyBusy = signal(false);

  const centerState = computed<CenterState>(() => {
    const raw = status()?.state;
    return raw === "registered" || raw === "not_ready" ? raw : "unknown";
  });
  const methods = computed(() => status()?.methods ?? []);
  const rows = computed<ConsumerRow[]>(() => {
    const list = infos();
    return AUTH_CENTER_CONSUMERS.map((consumer) => {
      const info = list?.find((entry) => entry.id === consumer.id);
      return {
        consumer,
        presence: list === null ? "unknown" : consumerPresence(info),
        stateError: consumerStateError(info),
      };
    });
  });

  async function loadStatus(): Promise<void> {
    statusLoading.set(true);
    statusError.set(null);
    try {
      const payload = await bridge.appInvoke<CenterStatus>("auth-center.status");
      if (!payload || typeof payload !== "object" || typeof payload.state !== "string") {
        throw new Error("unexpected payload from auth-center.status");
      }
      status.set(payload);
    } catch (e) {
      statusError.set(describeHostError(e));
    } finally {
      statusLoading.set(false);
    }
  }

  async function loadInfos(): Promise<void> {
    infosLoading.set(true);
    try {
      const payload = await bridge.hostCall<HostPluginInfo[]>("host.plugin_list_loaded", {});
      if (!Array.isArray(payload)) throw new Error("plugin_list_loaded returned a non-array");
      infos.set(payload);
      infosError.set(null);
    } catch (e) {
      infosError.set(describeHostError(e));
    } finally {
      infosLoading.set(false);
    }
  }

  async function loadKeys(): Promise<void> {
    try {
      const payload = await bridge.appInvoke<KeyStatusView>("auth-center.keys.status");
      keyStatus.set(payload && typeof payload === "object" ? payload : null);
      keyError.set(null);
    } catch (e) {
      keyError.set(describeHostError(e));
    }
  }

  async function rotateKey(): Promise<void> {
    keyBusy.set(true);
    keyNotice.set(null);
    try {
      const payload = await bridge.appInvoke<KeyRotationView>("auth-center.keys.rotate");
      keyNotice.set(t("keys.rotated", { kid: payload?.kid ?? t("status.none") }));
      await loadKeys();
    } catch (e) {
      keyError.set(describeHostError(e));
    } finally {
      keyBusy.set(false);
    }
  }

  function start(): void {
    void loadStatus();
    void loadInfos();
    void loadKeys();
  }

  return {
    locale,
    t,
    status,
    statusError,
    statusLoading,
    centerState,
    methods,
    rows,
    infos,
    infosError,
    infosLoading,
    keyStatus,
    keyError,
    keyNotice,
    keyBusy,
    loadStatus,
    loadInfos,
    loadKeys,
    rotateKey,
    start,
  };
}
