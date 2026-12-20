import type {
  HostPluginInfo,
  MetricsSnapshot,
  PluginMetricsSnapshot,
} from "../types";

export function metrics(overrides: Partial<PluginMetricsSnapshot> = {}): PluginMetricsSnapshot {
  return {
    memory_current_bytes: 0,
    memory_peak_bytes: 0,
    calls_total: 0,
    calls_in_flight: 0,
    fuel_consumed_total: 0,
    call_duration_us_total: 0,
    call_duration_us_max: 0,
    call_duration_buckets: [0, 0, 0, 0, 0, 0],
    lifecycle: {},
    lifecycle_last_unix: {},
    trap_reasons: {},
    memory_grow_denied_total: 0,
    table_grow_denied_total: 0,
    activation_us_total: 0,
    activation_us_max: 0,
    quota: {},
    authz: {},
    bus: {},
    ...overrides,
  };
}

export function snapshot(
  plugins: Record<string, PluginMetricsSnapshot>,
  extra: Record<string, unknown> = {},
): MetricsSnapshot {
  return { plugins, ...extra };
}

export function info(overrides: Partial<HostPluginInfo> = {}): HostPluginInfo {
  return {
    id: "com.wasmnest.a",
    name: "App A",
    version: "0.0.1",
    has_backend: true,
    service: false,
    state: "active",
    ...overrides,
  };
}

export const DESKTOP_SNAPSHOT = snapshot(
  {
    "com.wasmnest.monitor": metrics({
      memory_current_bytes: 4 * 1024 * 1024,
      memory_peak_bytes: 6 * 1024 * 1024,
      calls_total: 1200,
      calls_in_flight: 1,
      fuel_consumed_total: 50000,
      call_duration_us_total: 24000,
      call_duration_us_max: 5000,
      call_duration_buckets: [10, 20, 5, 1, 0, 0],
      lifecycle: { instantiate: 1, activate_ok: 1 },
      lifecycle_last_unix: { activate_ok: 1700000000 },
      trap_reasons: {},
      quota: { memory_bytes: 64 * 1024 * 1024, fuel_per_call: 100000 },
      authz: { allow: 3, deny: 0, require_approval: 1, records_dropped: 0 },
      bus: { dropped: 0, format_rejected: 0 },
    }),
    "com.wasmnest.other": metrics({
      memory_current_bytes: 2 * 1024 * 1024,
      memory_peak_bytes: 3 * 1024 * 1024,
      calls_total: 34,
      calls_in_flight: 0,
      fuel_consumed_total: 900,
      call_duration_us_total: 3400,
      call_duration_us_max: 800,
      call_duration_buckets: [30, 4, 0, 0, 0, 0],
      trap_reasons: { fuel_exhausted: 2 },
      quota: { memory_bytes: 64 * 1024 * 1024 },
      authz: {},
      bus: {},
    }),
  },
  {
    task: {
      jobsSubmittedTotal: 12,
      jobsActive: 1,
      jobsRejectedTotal: 0,
      unitsCompletedTotal: 11,
      concurrentUnitsPeak: 2,
      eventsDroppedTotal: 0,
      poolThreads: 4,
    },
  },
);

export const DESKTOP_INFOS: HostPluginInfo[] = [
  info({
    id: "com.wasmnest.monitor",
    name: "监控",
    version: "0.0.2",
    service: true,
    state: "active",
  }),
  info({
    id: "com.wasmnest.other",
    name: "Other App",
    version: "0.1.0",
    service: false,
    state: "active",
  }),
  info({
    id: "com.wasmnest.broken",
    name: "Broken Service",
    version: "0.1.0",
    service: true,
    state: "error",
  }),
];

export const DESKTOP_PARAMS = {
  appId: "com.wasmnest.monitor",
  uiContract: "nsh-ui/1",
  initialRoute: "/",
  locale: "zh-CN",
  theme: { preset: "default", mode: "system", resolved: "light" },
  platform: "linux",
  surface: "main",
  contribution: false,
  appsControl: false,
  assets: ["icon.svg"],
};
