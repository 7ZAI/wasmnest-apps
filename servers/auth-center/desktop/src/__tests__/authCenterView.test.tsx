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
