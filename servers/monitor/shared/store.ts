/**
 * Monitor state: polling, host manifest merge, alert engine and KV settings.
 *
 * One store per app surface. Signals are created in the root component body;
 * polling is started there and stopped with `cleanup`.
 *
 * Every poll produces a new normalized snapshot, but derived values keep their
 * previous identity when unchanged (`deepEqual`). That keeps the per-second
 * refresh from re-rendering untouched ledger rows and sections; only the
 * fields that actually changed reach the view tree.
 */
import { batch, computed, lifecycle, signal, type Accessor, type Signal } from "nsh";
import {
  createHostBridge,
  describeHostError,
  type HostBridge,
} from "../../../shared/nsh-sdk/index";
import {
  ALERT_SETTINGS_KEY,
  DEFAULT_ALERT_SETTINGS,
  alertMessage,
  countAlerts,
  createAlertState,
  evaluateAlerts,
  normalizeAlertSettings,
  severityRank,
  sortAlerts,
} from "./alerts";
import {
  collectSystemSections,
  deepEqual,
  describeError,
  mergePluginRows,
  normalizeSnapshot,
  summarize,
} from "./format";
import { createTranslator, normalizeLocale, type MonitorLocale, type Translate } from "./i18n";
import { platformTotals, taskCountersOf, topMemoryConsumers } from "./platform";
import { hostProcessOf } from "./process";
import type {
  Alert,
  AlertSettings,
  AlertTransition,
  HostPluginInfo,
  MemoryConsumer,
  MetricsSnapshot,
  PlatformTotals,
  PluginRow,
  ResolvedAlert,
  RuntimeSample,
  SystemSection,
} from "./types";

const HISTORY_LIMIT = 60;
const RESOLVED_LIMIT = 5;
const MAX_NOTIFY_PER_EVALUATION = 3;

export type LedgerFilter = "all" | "services" | "apps";

export interface FilterOption {
  id: LedgerFilter;
  label: string;
  count: number;
  testID: string;
}

export interface MonitorStore {
  bridge: HostBridge;
  locale: Signal<MonitorLocale>;
  active: Signal<boolean>;
  t: Translate;
  snapshot: Accessor<MetricsSnapshot | null>;
  rows: Accessor<PluginRow[]>;
  systems: Accessor<SystemSection[]>;
  summary: Accessor<ReturnType<typeof summarize>>;
  platform: Accessor<PlatformTotals>;
  hostProcess: Accessor<ReturnType<typeof hostProcessOf>>;
  memoryConsumers: Accessor<MemoryConsumer[]>;
  error: Accessor<string | null>;
  hostInfoWarning: Accessor<string | null>;
  loading: Accessor<boolean>;
  manualRefreshing: Accessor<boolean>;
  lastUpdated: Accessor<number | null>;
  samples: Accessor<RuntimeSample[]>;
  initialLoading: Accessor<boolean>;
  filter: Signal<LedgerFilter>;
  filteredRows: Accessor<PluginRow[]>;
  selectedId: Signal<string | null>;
  selectedRow: Accessor<PluginRow | null>;
  filterOptions: Accessor<FilterOption[]>;
  serviceCount: Accessor<number>;
  appCount: Accessor<number>;
  unavailableCount: Accessor<number>;
  runningCount: Accessor<number>;
  statesKnown: Accessor<boolean>;
  attentionCount: Accessor<number>;
  alertSettings: Accessor<AlertSettings>;
  alertSettingsReady: Accessor<boolean>;
  alertSettingsWarning: Accessor<string | null>;
  activeAlerts: Accessor<Alert[]>;
  resolvedAlerts: Accessor<ResolvedAlert[]>;
  alertSummary: Accessor<{ warning: number; critical: number }>;
  notifyWarning: Accessor<string | null>;
  refresh: () => Promise<void>;
  manualRefresh: () => Promise<void>;
  start: () => void;
  stop: () => void;
  updateAlertSettings: (patch: Partial<AlertSettings>) => Promise<void>;
  resetAlertSettings: () => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameArrayRefs<T>(previous: readonly T[] | undefined, next: readonly T[]): boolean {
  if (!previous || previous.length !== next.length) return false;
  for (let i = 0; i < next.length; i++) {
    if (previous[i] !== next[i]) return false;
  }
  return true;
}

export function createMonitorStore(bridge: HostBridge = createHostBridge()): MonitorStore {
  const locale = signal<MonitorLocale>(normalizeLocale(bridge.params.locale));
  const active = signal<boolean>(true);
  const t = createTranslator(() => locale());

  const snapshot = signal<MetricsSnapshot | null>(null);
  const rows = signal<PluginRow[]>([]);
  const systems = signal<SystemSection[]>([]);
  const error = signal<string | null>(null);
  const hostInfoWarning = signal<string | null>(null);
  const loading = signal(false);
  const manualRefreshing = signal(false);
  const lastUpdated = signal<number | null>(null);
  const samples = signal<RuntimeSample[]>([]);
  const filter = signal<LedgerFilter>("all");
  const selectedId = signal<string | null>(null);

  const alertSettings = signal<AlertSettings>({ ...DEFAULT_ALERT_SETTINGS });
  const alertSettingsReady = signal(false);
  const alertSettingsWarning = signal<string | null>(null);
  const activeAlerts = signal<Alert[]>([]);
  const resolvedAlerts = signal<ResolvedAlert[]>([]);
  const notifyWarning = signal<string | null>(null);

  const summary = computed<ReturnType<typeof summarize>>((previous) => {
    const snap = snapshot();
    const next = snap
      ? summarize(snap)
      : {
          pluginCount: 0,
          callsTotal: 0,
          callsInFlight: 0,
          memoryPeakBytes: 0,
          memoryCurrentBytes: 0,
          fuelTotal: 0,
          trapsTotal: 0,
        };
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const platform = computed<PlatformTotals>((previous) => {
    const next = platformTotals(snapshot(), samples());
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const hostProcess = computed<ReturnType<typeof hostProcessOf>>((previous) => {
    const next = hostProcessOf(snapshot());
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const memoryConsumers = computed<MemoryConsumer[]>((previous) => {
    const next = topMemoryConsumers(rows(), 3, platform().memoryCurrentBytes);
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const initialLoading = computed(() => loading() && lastUpdated() === null);
  const serviceCount = computed(() =>
    rows().filter((row) => row.kind === "basic-service" || row.kind === "internal-business")
      .length,
  );
  const appCount = computed(() => rows().filter((row) => row.kind === "business-app").length);
  const unavailableCount = computed(() => rows().filter((row) => !row.metricsAvailable).length);
  const runningCount = computed(() => rows().filter((row) => row.state === "running").length);
  const statesKnown = computed(() => rows().some((row) => row.state !== "unknown"));
  const attentionCount = computed(
    () =>
      rows().filter((row) => {
        if (row.state === "degraded" || row.state === "error" || row.state === "approval") {
          return true;
        }
        return Object.values(row.metrics.trap_reasons ?? {}).some(
          (value) => typeof value === "number" && value > 0,
        );
      }).length,
  );
  const filteredRows = computed<PluginRow[]>((previous) => {
    const current = filter();
    const list = rows();
    const next =
      current === "services"
        ? list.filter((row) => row.kind === "basic-service" || row.kind === "internal-business")
        : current === "apps"
          ? list.filter((row) => row.kind === "business-app")
          : list;
    return previous && sameArrayRefs(previous, next) ? previous : next;
  });
  const selectedRow = computed(() => {
    const list = filteredRows();
    const id = selectedId();
    if (id) {
      const found = list.find((row) => row.id === id);
      if (found) return found;
    }
    return list[0] ?? null;
  });
  const filterOptions = computed<FilterOption[]>((previous) => {
    const next: FilterOption[] = [
      { id: "all", label: t("monitor.filter.all"), count: rows().length, testID: "monitor-filter-all" },
      {
        id: "services",
        label: t("monitor.filter.services"),
        count: serviceCount(),
        testID: "monitor-filter-services",
      },
      { id: "apps", label: t("monitor.filter.apps"), count: appCount(), testID: "monitor-filter-apps" },
    ];
    return previous && deepEqual(previous, next) ? previous : next;
  });
  const alertSummary = computed<{ warning: number; critical: number }>((previous) => {
    const next = countAlerts(activeAlerts());
    return previous && deepEqual(previous, next) ? previous : next;
  });

  let timer: ReturnType<typeof setInterval> | null = null;
  let inflight: Promise<void> | null = null;
  let engineState = createAlertState();
  const notifiedAt = new Map<string, number>();
  let dispatching = false;

  function nameOf(id: string): string {
    return rows().find((row) => row.id === id)?.name ?? id;
  }

  function pushResolved(alert: Alert, at: number): void {
    const next: ResolvedAlert = { ...alert, resolvedAt: at };
    resolvedAlerts.set([next, ...resolvedAlerts().filter((item) => item.id !== next.id)].slice(0, RESOLVED_LIMIT));
  }

  function resetAlertEngine(): void {
    engineState = createAlertState();
    activeAlerts.set([]);
    resolvedAlerts.set([]);
    notifiedAt.clear();
  }

  async function deliver(transition: AlertTransition, at: number): Promise<void> {
    const text = alertMessage(transition.alert, { t, nameOf });
    const title = t("monitor.alerts.notifyTitle");
    const body = t("monitor.alerts.notifyBody", { title: text.title, detail: text.body });
    try {
      const response = await bridge.appInvoke<unknown>("monitor.notify", { title, body });
      notifiedAt.set(transition.alert.id, at);
      if (isRecord(response) && response.delivered === false) {
        notifyWarning.set(
          response.reason === "permission"
            ? t("monitor.alerts.notifyDenied")
            : t("monitor.alerts.notifyFailed", { reason: String(response.reason ?? "") }),
        );
      } else {
        notifyWarning.set(null);
      }
    } catch (e) {
      notifyWarning.set(t("monitor.alerts.notifyFailed", { reason: describeError(e) }));
    }
  }

  async function dispatchNotifications(transitions: AlertTransition[]): Promise<void> {
    if (dispatching) return;
    const settings = alertSettings();
    if (!settings.enabled || !settings.notify) return;
    const candidates = transitions
      .filter((tr) => tr.type === "open" || tr.type === "escalate")
      .filter((tr) => {
        const last = notifiedAt.get(tr.alert.id);
        return last === undefined || tr.at - last >= settings.cooldownMs;
      })
      .sort((a, b) => severityRank(b.alert.level) - severityRank(a.alert.level))
      .slice(0, MAX_NOTIFY_PER_EVALUATION);
    if (candidates.length === 0) return;
    dispatching = true;
    try {
      for (const transition of candidates) {
        await deliver(transition, transition.at);
      }
    } finally {
      dispatching = false;
    }
  }

  function evaluate(now: number = Date.now()): void {
    if (!alertSettingsReady()) return;
    const result = evaluateAlerts(
      engineState,
      { now, totals: platform(), rows: rows(), samples: samples() },
      alertSettings(),
    );
    engineState = result.state;
    const nextActive = sortAlerts(
      Object.values(result.state.entries)
        .filter((entry) => entry.active)
        .map((entry) => entry.alert),
      rows(),
    );
    if (!deepEqual(activeAlerts(), nextActive)) activeAlerts.set(nextActive);
    for (const transition of result.transitions) {
      if (transition.type === "resolve") pushResolved(transition.alert, transition.at);
    }
    void dispatchNotifications(result.transitions);
  }

  async function loadHostInfos(): Promise<HostPluginInfo[] | null> {
    try {
      const infos = await bridge.hostCall<HostPluginInfo[]>("host.plugin_list_loaded", {});
      if (!Array.isArray(infos)) throw new Error("plugin_list_loaded returned a non-array");
      if (hostInfoWarning() !== null) hostInfoWarning.set(null);
      return infos;
    } catch (e) {
      const next = describeHostError(e);
      if (hostInfoWarning() !== next) hostInfoWarning.set(next);
      return null;
    }
  }

  function appendSample(
    now: number,
    totals: ReturnType<typeof summarize>,
    task: ReturnType<typeof taskCountersOf>,
  ): RuntimeSample[] {
    const next: RuntimeSample[] = [
      ...samples(),
      {
        at: now,
        callsTotal: totals.callsTotal,
        callsInFlight: totals.callsInFlight,
        trapsTotal: totals.trapsTotal,
        memoryCurrentBytes: totals.memoryCurrentBytes,
        memoryPeakBytes: totals.memoryPeakBytes,
        fuelTotal: totals.fuelTotal,
        taskRejectedTotal: task.rejectedTotal,
        taskDroppedTotal: task.droppedTotal,
      },
    ];
    return next.length > HISTORY_LIMIT ? next.slice(-HISTORY_LIMIT) : next;
  }

  async function runRefresh(): Promise<void> {
    loading.set(true);
    try {
      const [raw, infos] = await Promise.all([
        bridge.appInvoke<unknown>("monitor.snapshot"),
        loadHostInfos(),
      ]);
      const next = normalizeSnapshot(raw);
      const now = Date.now();
      const totals = summarize(next);
      const task = taskCountersOf(next);
      const previousSnapshot = snapshot();
      const snapshotChanged = !previousSnapshot || !deepEqual(previousSnapshot, next);
      const nextRows = mergePluginRows(next, infos, rows());
      const rowsChanged = !sameArrayRefs(rows(), nextRows);
      const nextSystems = collectSystemSections(next, { previous: systems() });
      const systemsChanged = !sameArrayRefs(systems(), nextSystems);
      const nextSamples = appendSample(now, totals, task);

      batch(() => {
        if (snapshotChanged) snapshot.set(next);
        if (rowsChanged) rows.set(nextRows);
        if (systemsChanged) systems.set(nextSystems);
        if (error() !== null) error.set(null);
        lastUpdated.set(now);
        samples.set(nextSamples);
      });
      evaluate(now);
    } catch (e) {
      const next = describeHostError(e);
      if (error() !== next) error.set(next);
    } finally {
      loading.set(false);
    }
  }

  function refresh(): Promise<void> {
    if (inflight) return inflight;
    const task = runRefresh();
    inflight = task;
    return task.finally(() => {
      if (inflight === task) inflight = null;
    });
  }

  async function manualRefresh(): Promise<void> {
    if (manualRefreshing()) return;
    manualRefreshing.set(true);
    try {
      await refresh();
    } finally {
      manualRefreshing.set(false);
    }
  }

  async function loadAlertSettings(): Promise<void> {
    try {
      const raw = await bridge.storageGet<unknown>(ALERT_SETTINGS_KEY);
      alertSettings.set(normalizeAlertSettings(raw));
      alertSettingsWarning.set(null);
    } catch (e) {
      alertSettings.set({ ...DEFAULT_ALERT_SETTINGS });
      alertSettingsWarning.set(describeHostError(e));
    } finally {
      alertSettingsReady.set(true);
      const updated = lastUpdated();
      if (updated !== null) evaluate(updated);
    }
  }

  async function updateAlertSettings(patch: Partial<AlertSettings>): Promise<void> {
    const next = normalizeAlertSettings({ ...alertSettings(), ...patch });
    alertSettings.set(next);
    if (!next.enabled) {
      resetAlertEngine();
      notifyWarning.set(null);
    }
    try {
      await bridge.storageSet(ALERT_SETTINGS_KEY, next);
      alertSettingsWarning.set(null);
    } catch (e) {
      alertSettingsWarning.set(describeHostError(e));
    }
  }

  async function resetAlertSettings(): Promise<void> {
    const next = { ...DEFAULT_ALERT_SETTINGS };
    alertSettings.set(next);
    notifyWarning.set(null);
    try {
      await bridge.storageSet(ALERT_SETTINGS_KEY, next);
      alertSettingsWarning.set(null);
    } catch (e) {
      alertSettingsWarning.set(describeHostError(e));
    }
  }

  function start(): void {
    if (timer !== null) return;
    void loadAlertSettings();
    void refresh();
    timer = setInterval(() => {
      // Keep sampling while the surface is visible but unfocused (matches the
      // Tauri dashboard); only pause when it is hidden/backgrounded or the
      // host explicitly marks it inactive.
      if (lifecycle() === "background" || !active()) return;
      void refresh();
    }, 1000);
  }

  function stop(): void {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    bridge,
    locale,
    active,
    t,
    snapshot,
    rows,
    systems,
    summary,
    platform,
    hostProcess,
    memoryConsumers,
    error,
    hostInfoWarning,
    loading,
    manualRefreshing,
    lastUpdated,
    samples,
    initialLoading,
    filter,
    filteredRows,
    selectedId,
    selectedRow,
    filterOptions,
    serviceCount,
    appCount,
    unavailableCount,
    runningCount,
    statesKnown,
    attentionCount,
    alertSettings,
    alertSettingsReady,
    alertSettingsWarning,
    activeAlerts,
    resolvedAlerts,
    alertSummary,
    notifyWarning,
    refresh,
    manualRefresh,
    start,
    stop,
    updateAlertSettings,
    resetAlertSettings,
  };
}
