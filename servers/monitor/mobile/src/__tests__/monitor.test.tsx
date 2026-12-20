import { expect, open, test } from "nsh/test";
import {
  DESKTOP_INFOS,
  DESKTOP_PARAMS,
  DESKTOP_SNAPSHOT,
} from "../../../shared/__tests__/fixtures";

function makeHost() {
  const storage: Record<string, unknown> = {};
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "app.storage.get": (data: any) => storage[data.key] ?? null,
    "app.storage.set": (data: any) => {
      storage[data.key] = data.value;
      return { ok: true };
    },
    "app.storage.delete": (data: any) => {
      delete storage[data.key];
      return { ok: true };
    },
    "host.plugin_list_loaded": () => DESKTOP_INFOS,
    "app.invoke": (data: any) => {
      if (data.command === "monitor.snapshot") return DESKTOP_SNAPSHOT;
      if (data.command === "monitor.notify") return { delivered: true };
      throw Object.assign(new Error(JSON.stringify({ code: "ERR_UNKNOWN_COMMAND" })), {
        code: "ERR_NSH_HOST_ERROR",
      });
    },
  };
  return {
    storage,
    host: {
      params: { ...DESKTOP_PARAMS, platform: "android" },
      handlers,
    },
  };
}

test("mobile surface renders the shared monitor dashboard", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", {
    host,
    width: 390,
    height: 844,
    platform: "android",
  });
  await app.waitFor("id:monitor-kpi-calls");
  expect(app.texts()).toContain("运行监控");
  expect(app.texts()).toContain("1,234");
  expect(app.shows("id:monitor-plugin-com.wasmnest.other")).toBe(true);

  await app.press("id:monitor-plugin-com.wasmnest.other");
  await app.waitFor("id:monitor-memory-ratio-com.wasmnest.other");
  expect(app.texts()).toContain("Other App");
});

test("mobile surface filters and persists alert settings", async () => {
  const { host, storage } = makeHost();
  const app = await open("../../App.tsx", {
    host,
    width: 390,
    height: 844,
    platform: "android",
  });
  await app.waitFor("id:monitor-filter-tabs");
  await app.press("id:monitor-filter-apps");
  await app.waitFor("id:monitor-plugin-com.wasmnest.other");
  expect(app.shows("id:monitor-plugin-com.wasmnest.broken")).toBe(false);

  await app.press("id:monitor-alerts-settings-summary");
  await app.waitFor("id:monitor-alert-enabled");
  await app.press("id:monitor-alert-enabled");
  await app.waitUntil(() => {
    const saved = storage["monitor.alertSettings.v1"] as any;
    return !!saved && saved.enabled === false;
  });
  await app.waitFor("text:预警已关闭（可在下方设置中开启）。");
});
