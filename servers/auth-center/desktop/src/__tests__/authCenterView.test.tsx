import { expect, open, test } from "nsh/test";
import { centerStatus, makeAuthHost } from "./fixtures";

test("registered status shows owner and available methods", async () => {
  const { host } = makeAuthHost({
    status: centerStatus({
      state: "registered",
      reason: null,
      owner: "com.wasmnest.auth-center",
      centerId: "authc-1",
      methods: [
        { id: "pairing_code", available: true },
        { id: "qr", available: false },
      ],
    }),
  });
  const app = await open("../../App.tsx", { host, width: 1000, height: 800, platform: "linux" });
  await app.waitFor("id:auth-center-state");
  expect(app.texts()).toContain("已就位");
  expect(app.texts()).toContain("com.wasmnest.auth-center");
  await app.waitFor("id:auth-center-method-pairing_code");
  expect(app.texts()).toContain("配对码");
  expect(app.texts()).toContain("可用");
  await app.waitFor("id:auth-center-method-qr");
  expect(app.texts()).toContain("不可用");
  expect(
    app.host.calls().some((call: any) => call.name === "app.invoke" && call.data?.command === "auth-center.status"),
  ).toBe(true);
  expect(
    app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/"),
  ).toBe(true);
});

test("not_ready keeps its reason and does not enable declared methods", async () => {
  const { host } = makeAuthHost();
  const app = await open("../../App.tsx", { host, width: 1000, height: 800, platform: "linux" });
  await app.waitFor("id:auth-center-state");
  expect(app.texts()).toContain("确知未就位");
  expect(app.texts()).toContain("registration denied by host");
  expect(app.texts()).toContain("不可用");
  expect(app.texts()).not.toContain("可用。");
});

test("status failure shows the envelope code and retry recovers", async () => {
  const { state, host } = makeAuthHost({
    failStatusOnce: true,
    status: centerStatus({ state: "registered", reason: null, owner: "com.wasmnest.auth-center" }),
  });
  const app = await open("../../App.tsx", { host, width: 1000, height: 800, platform: "linux" });
  await app.waitFor("id:auth-center-error");
  expect(app.texts().some((text) => text.includes("ERR_PERMISSION_DENIED"))).toBe(true);
  expect(app.texts()).toContain("读不到状态");
  state.failStatusOnce = false;
  await app.press("id:auth-center-retry");
  await app.waitFor("text:已就位");
  expect(app.shows("id:auth-center-error")).toBe(false);
});

test("missing fields render an em dash and empty methods stay visible", async () => {
  const { host } = makeAuthHost({
    status: centerStatus({ state: "registered", reason: null, owner: null, methods: [] }),
  });
  const app = await open("../../App.tsx", { host, width: 1000, height: 800, platform: "linux" });
  await app.waitFor("id:auth-center-state");
  await app.waitFor("id:auth-center-methods-empty");
  expect(app.texts()).toContain("—");
  expect(app.shows("id:auth-center-method-pairing_code")).toBe(false);
});

test("consumer card maps host states, missing apps and degradation errors", async () => {
  const { host } = makeAuthHost({
    infos: [
      { id: "com.wasmnest.bedcode", state: "active" },
      { id: "com.wasmnest.file-transfer", state: { state: "degraded", error: "peer engine down" } },
    ],
  });
  const app = await open("../../App.tsx", { host, width: 1000, height: 800, platform: "linux" });
  await app.waitFor("id:auth-center-consumer-com.wasmnest.bedcode");
  expect(app.texts()).toContain("已激活");
  expect(app.texts()).toContain("已降级");
  expect(app.texts()).toContain("peer engine down");
  expect(app.texts()).toContain("首连确认");
});

test("host manifest failure is visible and reports consumers unknown, not missing", async () => {
  const { host } = makeAuthHost({ failInfos: true });
  const app = await open("../../App.tsx", { host, width: 1000, height: 800, platform: "linux" });
  await app.waitFor("id:auth-center-consumers-error");
  expect(app.texts().some((text) => text.includes("ERR_PERMISSION_DENIED"))).toBe(true);
  expect(app.texts()).toContain("状态读不到");
  expect(app.texts()).not.toContain("未安装");
});

test("keys show generations, rotate refreshes them and failure keeps the old generation", async () => {
  const { state, host } = makeAuthHost();
  const app = await open("../../App.tsx", { host, width: 1000, height: 800, platform: "linux" });
  await app.waitFor("id:auth-center-keys-kid");
  expect(app.texts()).toContain("g1");
  await app.press("id:auth-center-keys-rotate");
  await app.waitFor("id:auth-center-keys-notice");
  expect(app.texts()).toContain("已轮换到 g2");
  expect(app.texts()).toContain("g2");
  expect(app.texts()).toContain("g1");

  state.rotated = false;
  state.failRotate = true;
  await app.press("id:auth-center-keys-rotate");
  await app.waitFor("id:auth-center-keys-error");
  expect(app.texts().some((text) => text.includes("ERR_HOST_ERROR"))).toBe(true);
  expect(app.texts()).toContain("g1");
});

test("locale events switch the interface copy", async () => {
  const { host } = makeAuthHost();
  const app = await open("../../App.tsx", { host, width: 1000, height: 800, platform: "linux" });
  await app.waitFor("text:认证中心");
  await app.host.send("locale", { locale: "en" });
  await app.waitFor("text:Auth Center");
  expect(app.texts()).toContain("Placement");
});

test("methods grid lays out four columns on desktop and one column at 390pt", async () => {
  const { host } = makeAuthHost({
    status: centerStatus({ state: "registered", reason: null, owner: "com.wasmnest.auth-center" }),
  });
  const app = await open("../../App.tsx", {
    host,
    width: 1280,
    height: 800,
    platform: "linux",
  });
  await app.waitFor("id:auth-center-method-jwt");
  const ids = ["pairing_code", "qr", "biometric", "jwt"];
  await app.waitUntil(() => {
    const boxes = ids.map((id) => app.layout(`id:auth-center-method-${id}`));
    return boxes.every(Boolean) && boxes.every((box) => Math.abs(box!.y - boxes[0]!.y) < 1);
  });
  const desktop = ids.map((id) => app.layout(`id:auth-center-method-${id}`)!);
  for (let i = 1; i < desktop.length; i += 1) {
    expect(desktop[i].x).toBeGreaterThan(desktop[i - 1].x);
    expect(desktop[i].x + desktop[i].width).toBeLessThanOrEqual(1280);
  }
  expect(desktop[0].clipped).toBe(false);

  await app.setViewport(390, 844);
  await app.waitUntil(() => {
    const boxes = ids.map((id) => app.layout(`id:auth-center-method-${id}`));
    return (
      boxes.every(Boolean) &&
      boxes[1]!.y > boxes[0]!.y + 1 &&
      boxes[2]!.y > boxes[1]!.y + 1 &&
      boxes[3]!.y > boxes[2]!.y + 1
    );
  });
  const narrow = ids.map((id) => app.layout(`id:auth-center-method-${id}`)!);
  for (const box of narrow) {
    expect(box.x).toBeGreaterThanOrEqual(18);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.clipped).toBe(false);
  }
});

test("page content caps at 1080pt, narrows its gutter to 18pt and wraps the subtitle", async () => {
  const { host } = makeAuthHost({
    status: centerStatus({ state: "registered", reason: null, owner: "com.wasmnest.auth-center" }),
  });
  const app = await open("../../App.tsx", {
    host,
    width: 1440,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:auth-center-status");
  const wide = app.layout("id:auth-center-status")!;
  expect(wide.x).toBeGreaterThan(200);
  expect(wide.width).toBeLessThanOrEqual(1016 + 1);
  expect(wide.clipped).toBe(false);

  await app.setViewport(1280, 800);
  await app.waitUntil(() => {
    const box = app.layout("id:auth-center-status");
    return !!box && Math.abs(box.x - 132) < 2;
  });

  await app.setViewport(390, 844);
  await app.waitUntil(() => {
    const box = app.layout("id:auth-center-status");
    return !!box && box.x <= 19;
  });
  const narrow = app.layout("id:auth-center-status")!;
  expect(narrow.x).toBeGreaterThanOrEqual(17);
  expect(narrow.x + narrow.width).toBeLessThanOrEqual(390);
  expect(narrow.clipped).toBe(false);

  const subtitle = app.layout("text:本机入站连接的唯一裁决者：谁被放行、谁被拒绝、凭什么。");
  expect(subtitle).toBeTruthy();
  expect(subtitle!.clipped).toBe(false);
  expect(subtitle!.x + subtitle!.width).toBeLessThanOrEqual(390 - 18);
  // 标题栏在图标 + 间距之后给副标题留出的列宽（390 - 两侧 18 - 卡片 20×2 - 图标 34 - 间距 12）
  expect(subtitle!.width).toBeLessThanOrEqual(308 + 1);
});
