import { expect, open, test } from "nsh/test";
import {
  invokedCommands,
  makeBackend,
  openParams,
  type FakeBackend,
} from "../../shared/__tests__/fakeHost";

async function openMobile(backend: FakeBackend, route = "/pairing") {
  const app = await open("../App.tsx", {
    host: { params: openParams("android", { initialRoute: route }), handlers: backend.handlers },
    width: 420,
    height: 900,
    platform: "android",
  });
  await app.waitFor("id:bedcode-root");
  return app;
}

test("移动外壳：底部四项导航与连接页", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);

  await app.waitFor("id:bedcode-mobile-nav");
  expect(app.shows("id:mobile-nav-connection")).toBe(true);
  expect(app.shows("id:mobile-nav-projects")).toBe(true);
  expect(app.shows("id:mobile-nav-tasks")).toBe(true);
  expect(app.shows("id:mobile-nav-settings")).toBe(true);
  await app.waitFor("id:mobile-connection");
});

test("移动外壳：设置页六组齐全", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend, "/settings");
  await app.waitFor("id:bedcode-settings");
  for (const id of [
    "settings-section-appearance",
    "settings-section-pairing",
    "settings-section-link-crypto",
    "settings-section-voice",
    "settings-section-session",
    "settings-section-update",
  ]) {
    expect(app.shows(`id:${id}`)).toBe(true);
  }
  expect(app.shows("id:settings-section-relay")).toBe(false);
});

test("移动路由回报：切页经 host.post(route) 上报", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);

  await app.press("id:mobile-nav-projects");
  await app.waitFor("id:bedcode-projects");
  await app.waitUntil(() =>
    backend.state.routeReports.some((report: any) => report.route === "/projects"),
  );
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});
test("移动编排面：桌面专属能力，按平台不可用显式说明", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend, "/orchestrations");
  await app.waitFor("id:bedcode-mobile-unavailable");
  expect(app.texts().join(" ")).toContain("Agent 编排");
});
