import { describe, expect, test } from "nsh/test";
import {
  alertMessage,
  createAlertState,
  DEFAULT_ALERT_SETTINGS,
  evaluateAlerts,
  normalizeAlertSettings,
  resolvedMessage,
} from "../../../shared/alerts";
import {
  collectSystemSections,
  deepEqual,
  formatBytes,
  formatDurationUs,
  formatNumber,
  formatPercent,
  formatRatio,
  kindOfInfo,
  mergePluginRows,
  normalizeSnapshot,
  displayStateOf,
  summarize,
} from "../../../shared/format";
import { createTranslator, MESSAGES, normalizeLocale, translate } from "../../../shared/i18n";
import { platformTotals, topMemoryConsumers } from "../../../shared/platform";
import { buildSignalModel } from "../../../shared/signal";
import { hostProcessOf } from "../../../shared/process";
import { info, metrics, snapshot } from "../../../shared/__tests__/fixtures";

const MIB = 1024 * 1024;

describe("monitor pure logic", () => {
  test("normalizeSnapshot validates shape and accepts JSON strings", () => {
    const snap = snapshot({ a: metrics() });
    expect(normalizeSnapshot(snap)).toBe(snap);
    expect(Object.keys(normalizeSnapshot(JSON.stringify(snap)).plugins)).toEqual(["a"]);
    expect(() => normalizeSnapshot(null)).toThrow(/non-object/);
    expect(() => normalizeSnapshot({ task: {} })).toThrow(/missing the plugins section/);
    expect(() => normalizeSnapshot({ plugins: { bad: null } })).toThrow(
      /plugin metrics for "bad" is not an object/,
    );
  });

  test("host state and kind mapping covers NSH and legacy shapes", () => {
    expect(displayStateOf("active")).toBe("running");
    expect(displayStateOf("needs_approval")).toBe("approval");
    expect(displayStateOf("enabled")).toBe("dormant");
    expect(displayStateOf("activated")).toBe("running");
    expect(displayStateOf("whatever")).toBe("unknown");

    expect(kindOfInfo(info({ service: true, has_backend: true }))).toBe("internal-business");
    expect(kindOfInfo(info({ service: true, has_backend: false }))).toBe("basic-service");
    expect(kindOfInfo(info({ service: false }))).toBe("business-app");
    expect(kindOfInfo(info({ service: undefined, kind: "business-app" }))).toBe("business-app");
  });

  test("mergePluginRows merges metrics and host rows, including error-only services", () => {
    const rows = mergePluginRows(snapshot({ app: metrics() }), [
      info({ id: "app", name: "App" }),
      info({
        id: "broken",
        name: "Broken",
        service: true,
        state: "error",
      }),
      info({ id: "idle", name: "Idle", state: "disabled" }),
      info({ id: "ui", name: "UI", has_backend: false, state: "error" }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(["app", "broken"]);
    expect(rows[1]).toMatchObject({
      state: "error",
      metricsAvailable: false,
      kind: "internal-business",
    });
    expect(rows[1].metrics.calls_total).toBe(0);
  });

  test("mergePluginRows and collectSystemSections reuse unchanged identities", () => {
    const infos = [info({ id: "a", name: "A" }), info({ id: "b", name: "B" })];
    const firstSnapshot = snapshot(
      { a: metrics({ calls_total: 1 }), b: metrics() },
      { task: { poolThreads: 4 } },
    );
    const first = mergePluginRows(firstSnapshot, infos);
    const nextSnapshot = snapshot(
      { a: metrics({ calls_total: 2 }), b: metrics() },
      { task: { poolThreads: 4 } },
    );
    const second = mergePluginRows(nextSnapshot, infos, first);
    expect(second.find((row) => row.id === "a")).not.toBe(first.find((row) => row.id === "a"));
    expect(second.find((row) => row.id === "b")).toBe(first.find((row) => row.id === "b"));
    const third = mergePluginRows(
      snapshot({ a: metrics({ calls_total: 2 }), b: metrics() }, { task: { poolThreads: 4 } }),
      infos,
      second,
    );
    expect(third.find((row) => row.id === "a")).toBe(second.find((row) => row.id === "a"));

    const sections = collectSystemSections(firstSnapshot);
    const nextSections = collectSystemSections(nextSnapshot, { previous: sections });
    expect(nextSections[0]).toBe(sections[0]);
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe(false);
  });

  test("runtime signal model keeps points inside the plot and breaks on gaps", () => {
    const sample = (at: number, calls: number) => ({
      at,
      callsTotal: calls,
      callsInFlight: 0,
      trapsTotal: 0,
    });
    const model = buildSignalModel([
      sample(0, 10),
      sample(1000, 20),
      sample(2000, 40),
      sample(3000, 50),
      sample(4000, 50),
    ]);
    expect(model.currentRate).toBe(0);
    expect(model.peakRate).toBe(20);
    expect(model.spanMs).toBe(4000);
    expect(model.segments).toHaveLength(1);
    const points = model.segments[0];
    expect(points).toHaveLength(4);
    for (const point of points) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(1);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(1);
    }
    expect(points[1].y).toBeLessThan(0.1);
    expect(points[3].y).toBeGreaterThan(0.8);

    const gapped = buildSignalModel(
      [sample(0, 10), sample(1000, 20), sample(10000, 60), sample(11000, 70)],
      1000,
    );
    expect(gapped.segments.map((segment) => segment.length)).toEqual([1, 1]);
  });

  test("formatting keeps missing values honest", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(null)).toBe("—");
    expect(formatBytes(1024)).toBe("1.00 KiB");
    expect(formatBytes(2 * MIB)).toBe("2.00 MiB");
    expect(formatDurationUs(1500)).toBe("1.50 ms");
    expect(formatPercent(0.4)).toBe("0.4%");
    expect(formatRatio(0.5)).toBe("50.0%");
    expect(formatRatio(null)).toBe("—");
  });

  test("platform totals and top consumers follow snapshot sums", () => {
    const snap = snapshot({
      a: metrics({
        memory_current_bytes: 600,
        memory_peak_bytes: 800,
        quota: { memory_bytes: 1000 },
        calls_total: 3,
        calls_in_flight: 1,
        fuel_consumed_total: 120,
        trap_reasons: { fuel_exhausted: 1 },
      }),
      b: metrics({
        memory_current_bytes: 400,
        memory_peak_bytes: 500,
        quota: { memory_bytes: 1000 },
        calls_total: 2,
        fuel_consumed_total: 80,
        trap_reasons: { other: 2 },
      }),
    });
    const totals = platformTotals(snap);
    expect(totals.pluginCount).toBe(2);
    expect(totals.memoryCurrentBytes).toBe(1000);
    expect(totals.memoryQuotaBytes).toBe(2000);
    expect(totals.memoryRatio).toBe(0.5);
    expect(totals.callsTotal).toBe(5);
    expect(totals.trapsTotal).toBe(3);
    expect(summarize(snap).trapsTotal).toBe(3);

    const rows = mergePluginRows(snap, [
      info({ id: "a", name: "A" }),
      info({ id: "b", name: "B" }),
    ]);
    const top = topMemoryConsumers(rows, 2, 1000);
    expect(top.map((item) => item.id)).toEqual(["a", "b"]);
    expect(top[0].share).toBe(0.6);
  });

  test("hostProcessOf preserves missing semantics", () => {
    expect(hostProcessOf(null)).toBeNull();
    expect(
      hostProcessOf(snapshot({ a: metrics() }, { process: { available: false, reason: "no-pid" } })),
    ).toEqual({ available: false, reason: "no-pid" });
    const parsed = hostProcessOf(
      snapshot(
        { a: metrics() },
        {
          process: {
            available: true,
            cores: 8,
            cpuWindowMs: null,
            self: { pid: 10, name: "host", role: "host", rssBytes: 100, pssBytes: null, cpuPercent: null },
            webview: { present: false, processes: [{ name: "nameless" }] },
            tree: { processCount: 1, rssBytes: 100, pssBytes: null, cpuPercent: null },
          },
        },
      ),
    );
    expect(parsed?.available).toBe(true);
    expect(parsed?.self?.pssBytes).toBeNull();
    expect(parsed?.cpuWindowMs).toBeNull();
    expect(parsed?.webview?.present).toBe(false);
    expect(parsed?.webview?.processes).toEqual([]);
  });

  test("alert engine debounces level alerts and resolves after healthy samples", () => {
    const settings = normalizeAlertSettings({ ...DEFAULT_ALERT_SETTINGS, breachSamples: 2, recoverSamples: 2 });
    const breaching = snapshot({
      a: metrics({ memory_current_bytes: 300 * MIB, quota: { memory_bytes: 4096 * MIB } }),
    });
    const healthy = snapshot({
      a: metrics({ memory_current_bytes: 10 * MIB, quota: { memory_bytes: 4096 * MIB } }),
    });
    const input = (now: number, snap: typeof breaching) => ({
      now,
      totals: platformTotals(snap),
      rows: mergePluginRows(snap, []),
      samples: [],
    });
    let result = evaluateAlerts(createAlertState(), input(1000, breaching), settings);
    expect(result.transitions).toEqual([]);
    result = evaluateAlerts(result.state, input(2000, breaching), settings);
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].type).toBe("open");
    expect(result.transitions[0].alert.id).toBe("platform-memory:-");
    result = evaluateAlerts(result.state, input(3000, healthy), settings);
    expect(result.transitions).toEqual([]);
    result = evaluateAlerts(result.state, input(4000, healthy), settings);
    expect(result.transitions.map((t) => t.type)).toEqual(["resolve"]);

    const message = resolvedMessage(result.transitions[0].alert, {
      t: (key, params) => translate("zh-CN", key, params),
      nameOf: (id) => id,
    }, 4000);
    expect(message.title).toBe("预警已解除");
  });

  test("alert settings normalize malformed values and critical stays above warn", () => {
    expect(normalizeAlertSettings(null)).toEqual(DEFAULT_ALERT_SETTINGS);
    const parsed = normalizeAlertSettings({
      platformMemoryWarnBytes: 1000,
      platformMemoryCriticalBytes: 800,
      pluginMemoryWarn: -1,
      breachSamples: 99,
      enabled: "yes",
    });
    expect(parsed.platformMemoryCriticalBytes).toBe(1001);
    expect(parsed.pluginMemoryWarn).toBe(0.05);
    expect(parsed.breachSamples).toBe(20);
    expect(parsed.enabled).toBe(DEFAULT_ALERT_SETTINGS.enabled);
  });

  test("i18n catalogues keep zh-CN and en keys in sync and interpolate params", () => {
    const zh = Object.keys(MESSAGES["zh-CN"]).sort();
    const en = Object.keys(MESSAGES.en).sort();
    expect(zh).toEqual(en);
    for (const key of zh) {
      expect((MESSAGES["zh-CN"] as Record<string, string>)[key].length).toBeGreaterThan(0);
      expect((MESSAGES.en as Record<string, string>)[key].length).toBeGreaterThan(0);
    }
    expect(translate("zh-CN", "monitor.updated", { time: "12:00:00" })).toBe("更新于 12:00:00");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(createTranslator(() => "en")("monitor.title")).toBe("Monitor");
  });
});
