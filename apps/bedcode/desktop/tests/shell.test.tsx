import { expect, open, test } from "nsh/test";
import {
  invokes,
  makeBackend,
  openParams,
  type FakeBackend,
} from "../../shared/__tests__/fakeHost";

async function openDesktop(backend: FakeBackend, platform = "linux") {
  const app = await open("../App.tsx", {
    host: { params: openParams(platform), handlers: backend.handlers },
    width: 1200,
    height: 820,
    platform,
  });
  await app.waitFor("id:bedcode-root");
  return app;
}

test("桌面外壳：六项导航可见，默认落地 Agent Hub", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);

  await app.waitFor("id:bedcode-sidebar");
  const texts = app.texts().join(" ");
  expect(texts).toContain("Agent Hub");
  expect(texts).toContain("项目");
  expect(texts).toContain("Agent 编排");
  expect(texts).toContain("Agent任务");
  expect(texts).toContain("设备配对");
  expect(texts).toContain("设置");

  await app.waitFor("id:bedcode-agents");
});

test("导航到设置：外观 / 链路加密 / 版本更新基础面可见", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);

  await app.waitFor("id:nav-settings");
  await app.press("id:nav-settings");
  await app.waitFor("id:bedcode-settings");
  const texts = app.texts().join(" ");
  expect(texts).toContain("设置");
  expect(texts).toContain("外观");
  expect(texts).toContain("链路加密");
  expect(texts).toContain("版本更新");

  for (const id of [
    "settings-section-appearance",
    "settings-section-pairing",
    "settings-section-relay",
    "settings-section-link-crypto",
    "settings-section-voice",
    "settings-section-session",
    "settings-section-update",
  ]) {
    expect(app.shows(`id:${id}`)).toBe(true);
  }

  // 外观：六档色板可选并写入 storage
  await app.press("id:settings-palette-ocean");
  await app.waitUntil(() => backend.state.storage["appearance.palette"] === "ocean");

  // 链路加密：初始 off → 出现「立即启用强制加密」
  await app.waitFor("id:settings-section-link-crypto");
  expect(app.shows("id:link-crypto-enforce")).toBe(true);
  await app.press("id:link-crypto-enforce");
  await app.waitUntil(() => backend.state.linkCryptoMode === "required");
  expect(backend.state.linkCryptoMode).toBe("required");
});

test("版本更新检查：命令成功并展示状态", async () => {
  const backend = makeBackend({ updateAvailable: { version: "0.0.9" } });
  const app = await openDesktop(backend);

  await app.press("id:nav-settings");
  await app.waitFor("id:settings-check-update");
  await app.press("id:settings-check-update");
  await app.waitUntil(() => backend.state.updateChecks === 1);
  await app.waitUntil(() => app.texts().join(" ").includes("0.0.9"));
  expect(app.texts().join(" ")).toContain("发现新版本");
});

test("服务状态：诊断页展示端口与本地地址", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);

  await app.press("id:nav-settings");
  await app.waitFor("id:settings-open-server");
  await app.press("id:settings-open-server");
  await app.waitFor("id:bedcode-server");
  await app.waitFor("id:server-port-value");
  expect(app.texts().join(" ")).toContain("8765");
  expect(app.texts().join(" ")).toContain("192.168.1.10");
  expect(invokes(app, "session.network.info").length).toBeGreaterThan(0);
});

test("移动外壳：底部四项导航 + 设置页", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend, "android");

  await app.waitFor("id:bedcode-mobile-nav");
  expect(app.shows("id:mobile-nav-connection")).toBe(true);
  expect(app.shows("id:mobile-nav-projects")).toBe(true);
  expect(app.shows("id:mobile-nav-tasks")).toBe(true);
  expect(app.shows("id:mobile-nav-settings")).toBe(true);

  await app.press("id:mobile-nav-settings");
  await app.waitFor("id:bedcode-settings");
  expect(app.texts().join(" ")).toContain("外观");
});

test("路由回报：切页经 host.post(route) 上报", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);

  await app.press("id:nav-projects");
  await app.waitFor("id:bedcode-projects");
  await app.waitUntil(() =>
    backend.state.routeReports.some((report: any) => report.route === "/projects"),
  );
  const routePosts = app.host.posts().filter((post: any) => post.name === "route");
  expect(routePosts.length).toBeGreaterThan(0);
});