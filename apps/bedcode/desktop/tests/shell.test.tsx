import { expect, open, test } from "nsh/test";
import {
  invokes,
  makeBackend,
  openParams,
  type FakeBackend,
} from "../../shared/__tests__/fakeHost";

async function openDesktop(
  backend: FakeBackend,
  platform = "linux",
  overrides: Record<string, unknown> = {},
) {
  const app = await open("../App.tsx", {
    host: { params: openParams(platform, overrides), handlers: backend.handlers },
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

test("导航到设置：六组齐全，说明小字与服务器设置已移除", async () => {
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
    "settings-section-link-crypto",
    "settings-section-voice",
    "settings-section-session",
    "settings-section-update",
  ]) {
    expect(app.shows(`id:${id}`)).toBe(true);
  }
  expect(app.shows("id:settings-section-relay")).toBe(false);
  expect(app.shows("id:settings-open-server")).toBe(false);
  expect(app.shows("id:settings-session-port")).toBe(false);

  // 数字步进器横向排布（不再竖排减号 / 数值 / 加号）
  const qrField = app.layout("id:settings-qr-ttl");
  expect(qrField?.width ?? 0).toBeGreaterThan(100);
  expect(qrField?.height ?? 0).toBeLessThan(44);

  // 语音开关同宽右对齐且未选中态可见
  const voiceToggle = app.layout("id:settings-voice-toggle");
  const autoInsertToggle = app.layout("id:settings-voice-auto-insert");
  expect(voiceToggle?.width).toBe(36);
  expect(autoInsertToggle?.width).toBe(36);
  expect(voiceToggle?.x).toBe(autoInsertToggle?.x);
  for (const removed of [
    "中转服务器",
    "服务器管理",
    "默认端口",
    "在终端状态栏显示麦克风按钮",
    "识别成功后直接插入终端输入框",
    "本应用固定强制链路加密",
    "中转地址已统一",
  ]) {
    expect(texts).not.toContain(removed);
  }

  // 链路加密：初始 off → 出现「立即启用强制加密」
  await app.waitFor("id:settings-section-link-crypto");
  expect(app.shows("id:link-crypto-enforce")).toBe(true);
  await app.press("id:link-crypto-enforce");
  await app.waitUntil(() => backend.state.linkCryptoMode === "required");
  expect(backend.state.linkCryptoMode).toBe("required");
});

test("外观色板：色块预览可见，切换即时生效并写入 storage", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend, "linux", { initialRoute: "/settings" });

  await app.waitFor("id:bedcode-settings");
  const rootBg = () => (app.viewStyle("id:bedcode-root")?.backgroundColor ?? "").toLowerCase();
  const before = rootBg();
  expect((app.viewStyle("id:settings-palette-ocean-swatch-page")?.backgroundColor ?? "").toLowerCase()).toBe(
    "#f2f7f9ff",
  );
  expect(
    (app.viewStyle("id:settings-palette-ocean-swatch-primary")?.backgroundColor ?? "").toLowerCase(),
  ).toBe("#0e7490ff");

  await app.press("id:settings-palette-ocean");
  await app.waitUntil(() => backend.state.storage["appearance.palette"] === "ocean");
  await app.waitUntil(() => rootBg() !== before);
  expect(rootBg()).toBe("#f2f7f9ff");

  await app.host.send("theme", { preset: "default", mode: "dark", resolved: "dark" });
  await app.waitUntil(() => rootBg() === "#0b1620ff");
  await app.host.send("theme", { preset: "default", mode: "light", resolved: "light" });
  await app.waitUntil(() => rootBg() === "#f2f7f9ff");

  await app.press("id:settings-palette-warm");
  await app.waitUntil(() => rootBg() === before);
  expect(backend.state.storage["appearance.palette"]).toBe("warm");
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
  const app = await openDesktop(backend, "linux", { initialRoute: "/server" });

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

test("侧边栏折叠：收起态图标不压边框并保留菜单名提示", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);

  await app.waitFor("id:sidebar-toggle");
  expect(app.texts()).toContain("导航");
  const expandedWidth = app.layout("id:bedcode-sidebar")?.width ?? 0;
  expect(expandedWidth).toBeGreaterThan(56);

  await app.press("id:sidebar-toggle");
  await app.waitUntil(() => (app.layout("id:bedcode-sidebar")?.width ?? 0) === 56);
  expect(app.texts()).not.toContain("导航");

  const nav = app.layout("id:nav-settings");
  expect(nav).not.toBeNull();
  expect(nav?.width).toBeGreaterThanOrEqual(36);
  expect(nav?.clipped).toBe(false);
  expect(app.accessibility("id:nav-settings")?.name).toBe("设置");

  // 收起态图标需与侧栏中线对齐（避免继续按展开态的起始对齐渲染）
  const sidebar = app.layout("id:bedcode-sidebar");
  const glyph = app.layout("id:nav-glyph-settings");
  const toggle = app.layout("id:sidebar-toggle");
  expect(sidebar).not.toBeNull();
  expect(glyph).not.toBeNull();
  expect(toggle).not.toBeNull();
  const centerX = (box: { x: number; width: number } | null) =>
    box ? box.x + box.width / 2 : Number.NaN;
  const railCenter = centerX(sidebar);
  expect(Math.abs(centerX(glyph) - railCenter)).toBeLessThanOrEqual(1);
  expect(Math.abs(centerX(toggle) - railCenter)).toBeLessThanOrEqual(1);

  const beforeHover = app.texts().filter((text) => text === "设置").length;
  await app.hover("id:nav-settings");
  await app.wait(600);
  expect(app.texts().filter((text) => text === "设置").length).toBeGreaterThan(beforeHover);

  await app.press("id:sidebar-toggle");
  await app.waitUntil(() => (app.layout("id:bedcode-sidebar")?.width ?? 0) === expandedWidth);
  expect(app.texts()).toContain("导航");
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