import { expect, open, test } from "nsh/test";
import {
  DESKTOP_INFOS,
  DESKTOP_PARAMS,
  DESKTOP_SNAPSHOT,
  metrics,
  snapshot,
} from "../../../shared/__tests__/fixtures";

interface HostState {
  snapshot: unknown;
  infos: unknown;
  failSnapshot: boolean;
  failInfos: boolean;
  storage: Record<string, unknown>;
  notifyCalls: unknown[];
}

function makeHost(overrides: Partial<HostState> = {}) {
  const state: HostState = {
    snapshot: DESKTOP_SNAPSHOT,
    infos: DESKTOP_INFOS,
    failSnapshot: false,
    failInfos: false,
    storage: {},
    notifyCalls: [],
    ...overrides,
  };
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "app.storage.get": (data: any) => state.storage[data.key] ?? null,
    "app.storage.set": (data: any) => {
      state.storage[data.key] = data.value;
      return { ok: true };
    },
    "app.storage.delete": (data: any) => {
      delete state.storage[data.key];
      return { ok: true };
    },
    "host.plugin_list_loaded": () => {
      if (state.failInfos) {
        throw Object.assign(
          new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "r-info" })),
          { code: "ERR_NSH_HOST_ERROR" },
        );
      }
      return state.infos;
    },
    "app.invoke": (data: any) => {
      if (data.command === "monitor.snapshot") {
        if (state.failSnapshot) {
          throw Object.assign(
            new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "r-snap" })),
            { code: "ERR_NSH_HOST_ERROR" },
          );
        }
        return state.snapshot;
      }
      if (data.command === "monitor.notify") {
        state.notifyCalls.push(data.args);
        return { delivered: true };
      }
      throw Object.assign(new Error(JSON.stringify({ code: "ERR_UNKNOWN_COMMAND" })), {
        code: "ERR_NSH_HOST_ERROR",
      });
    },
  };
  return { state, host: { params: DESKTOP_PARAMS, handlers } };
}

test("renders snapshot KPIs, ledger, inspector and follows locale events", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:monitor-kpi-calls");
  expect(app.texts()).toContain("运行监控");
  expect(app.texts()).toContain("1,234");
  expect(app.texts()).toContain("监控");
  expect(app.texts()).toContain("Other App");
  expect(app.texts()).toContain("Broken Service");

  const calls = app.host.calls();
  expect(
    calls.some(
      (call: any) => call.name === "app.invoke" && call.data?.command === "monitor.snapshot",
    ),
  ).toBe(true);
  expect(calls.some((call: any) => call.name === "host.plugin_list_loaded")).toBe(true);
  expect(
    app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/"),
  ).toBe(true);

  await app.host.send("locale", { locale: "en" });
  await app.waitFor("text:Monitor");
  expect(app.texts()).toContain("Monitor");
});

test("filters the ledger by role and switches the inspector selection", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:monitor-plugin-list");

  await app.press("id:monitor-filter-services");
  await app.waitUntil(() => !app.shows("id:monitor-plugin-com.wasmnest.other"));
  expect(app.shows("id:monitor-plugin-com.wasmnest.monitor")).toBe(true);
  expect(app.shows("id:monitor-plugin-com.wasmnest.broken")).toBe(true);

  await app.press("id:monitor-filter-apps");
  await app.waitFor("id:monitor-plugin-com.wasmnest.other");
  expect(app.shows("id:monitor-plugin-com.wasmnest.broken")).toBe(false);
  expect(app.shows("id:monitor-plugin-com.wasmnest.monitor")).toBe(false);

  await app.press("id:monitor-filter-all");
  await app.waitFor("id:monitor-plugin-com.wasmnest.broken");
  await app.press("id:monitor-plugin-com.wasmnest.other");
  await app.waitFor("id:monitor-memory-ratio-com.wasmnest.other");
  await app.waitFor("id:monitor-inflight-com.wasmnest.other");
});

test("shows an explicit error and recovers after retry", async () => {
  const { state, host } = makeHost({ failSnapshot: true });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:monitor-error");
  expect(app.texts().some((text) => text.includes("ERR_PERMISSION_DENIED"))).toBe(true);
  expect(app.shows("id:monitor-plugin-list")).toBe(false);

  state.failSnapshot = false;
  await app.press("id:monitor-error-retry");
  await app.waitFor("id:monitor-kpi-calls");
  expect(app.texts()).toContain("Other App");
});

test("host manifest failure is soft and keeps metric rows visible", async () => {
  const { host } = makeHost({ failInfos: true });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:monitor-host-warning");
  expect(app.texts()).toContain("com.wasmnest.other");
  expect(app.texts().some((text) => text.includes("— / 2"))).toBe(true);
});

test("alert settings persist through app storage and disable alerts", async () => {
  const { state, host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:monitor-alerts-settings-summary");
  expect(app.shows("id:monitor-alert-enabled")).toBe(false);
  await app.press("id:monitor-alerts-settings-summary");
  await app.waitFor("id:monitor-alert-enabled");
  await app.press("id:monitor-alert-enabled");
  await app.waitUntil(() => {
    const saved = state.storage["monitor.alertSettings.v1"] as any;
    return !!saved && saved.enabled === false;
  });
  expect((state.storage["monitor.alertSettings.v1"] as any).enabled).toBe(false);
  await app.waitFor("text:预警已关闭（可在下方设置中开启）。");
});

test("wide and narrow widths follow the Tauri grids and stacked sections", async () => {
  const wideHost = makeHost();
  const wide = await open("../../App.tsx", {
    host: wideHost.host,
    width: 1440,
    height: 900,
    platform: "linux",
  });
  await wide.waitFor("id:monitor-kpi-calls");
  const vitalFirst = wide.layout("id:monitor-kpi-plugins")!;
  const vitalLast = wide.layout("id:monitor-kpi-memory")!;
  expect(vitalLast.y).toBe(vitalFirst.y);
  expect(vitalLast.x).toBeGreaterThan(vitalFirst.x);
  const overviewFirst = wide.layout("id:monitor-overview-memory")!;
  const overviewLast = wide.layout("id:monitor-overview-calls")!;
  expect(overviewLast.y).toBe(overviewFirst.y);
  expect(overviewLast.x).toBeGreaterThan(overviewFirst.x);
  await wide.waitFor("id:monitor-plugin-com.wasmnest.other");
  const ledgerRow = wide.layout("id:monitor-plugin-com.wasmnest.other")!;
  const inspector = wide.layout("id:monitor-inspector")!;
  expect(inspector.x).toBeGreaterThan(ledgerRow.x);
  expect(inspector.y).toBeLessThan(ledgerRow.y + 200);
  expect(wide.shows("id:monitor-alert-enabled")).toBe(false);

  const narrowHost = makeHost();
  const narrow = await open("../../App.tsx", {
    host: narrowHost.host,
    width: 390,
    height: 844,
    platform: "linux",
  });
  await narrow.waitFor("id:monitor-kpi-calls");
  const nFirst = narrow.layout("id:monitor-kpi-plugins")!;
  const nSecond = narrow.layout("id:monitor-kpi-calls")!;
  expect(nSecond.y).toBe(nFirst.y);
  expect(nSecond.x).toBeGreaterThan(nFirst.x);
  const nOverviewFirst = narrow.layout("id:monitor-overview-memory")!;
  const nOverviewSecond = narrow.layout("id:monitor-overview-peak")!;
  expect(nOverviewSecond.y).toBeGreaterThan(nOverviewFirst.y);
  await narrow.waitFor("id:monitor-plugin-com.wasmnest.other");
  const nRow = narrow.layout("id:monitor-plugin-com.wasmnest.other")!;
  const nInspector = narrow.layout("id:monitor-inspector")!;
  expect(nInspector.y).toBeGreaterThan(nRow.y + nRow.height);
});

test("polls on the one-second cadence and shows newer metrics", async () => {
  const { state, host } = makeHost();
  const app = await open("../../App.tsx", {
    host,
    width: 1100,
    height: 900,
    platform: "linux",
    clock: {},
  });
  await app.waitFor("id:monitor-kpi-calls");
  expect(app.texts()).toContain("1,234");

  state.snapshot = snapshot({
    "com.wasmnest.monitor": metrics({
      memory_current_bytes: 1024 * 1024,
      calls_total: 4321,
    }),
  });
  await app.clock!.runFor(1000);
  await app.waitUntil(() => app.texts().includes("4,321"));
  expect(app.texts()).toContain("4,321");
});
