import { expect, open, test } from "nsh/test";
import {
  invokes,
  invokedCommands,
  makeBackend,
  openParams,
  type FakeBackend,
} from "../../shared/__tests__/fakeHost";

async function openConnection(backend: FakeBackend) {
  const app = await open("../App.tsx", {
    host: { params: openParams("android", { initialRoute: "/pairing" }), handlers: backend.handlers },
    width: 420,
    height: 900,
    platform: "android",
  });
  await app.waitFor("id:bedcode-root");
  await app.waitFor("id:mobile-connection");
  return app;
}

test("移动连接页：请求配对并验证配对码", async () => {
  const backend = makeBackend();
  const app = await openConnection(backend);

  await app.press("id:mobile-pairing-request");
  await app.waitUntil(() => invokes(app, "bedcode.request-pairing").length === 1);

  await app.type("id:mobile-pairing-code-input", "482913");
  await app.press("id:mobile-pairing-code-verify");
  await app.waitUntil(() => invokes(app, "bedcode.verify-pairing-code").length === 1);
  expect(invokes(app, "bedcode.verify-pairing-code")[0]).toEqual({ code: "482913" });
  await app.waitUntil(() => app.texts().join(" ").includes("配对成功"));

  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动连接页：二维码 token 与生物识别认证", async () => {
  const backend = makeBackend();
  const app = await openConnection(backend);

  await app.type("id:mobile-qr-token-input", "qr-token");
  await app.press("id:mobile-qr-verify");
  await app.waitUntil(() => invokes(app, "bedcode.authenticate-with-qr").length === 1);

  await app.press("id:mobile-biometric-auth");
  await app.waitUntil(() => invokes(app, "bedcode.authenticate-with-biometric").length === 1);
  expect(app.texts().join(" ")).toContain("未接入相机");
});

test("移动连接页：隧道状态与外网开关", async () => {
  const backend = makeBackend();
  const app = await openConnection(backend);

  await app.waitFor("id:mobile-tunnel-mode");
  expect(app.texts().join(" ")).toContain("内网直连");
  await app.press("id:mobile-tunnel-allow-wan");
  await app.waitUntil(() => invokes(app, "bedcode.set-allow-wan").length === 1);
  expect(invokes(app, "bedcode.set-allow-wan")[0]).toEqual({ allowWan: false });
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动连接页：地址显式不可用与扫码降级说明", async () => {
  const backend = makeBackend();
  const app = await openConnection(backend);

  await app.waitFor("id:mobile-pairing-address");
  expect(app.texts().join(" ")).toContain("不支持手动填写地址");
  await app.waitFor("id:mobile-scan-unavailable");
  expect(app.texts().join(" ")).toContain("未接入相机");
  await app.waitFor("id:mobile-biometric-hint");
});

test("移动连接页：连接历史底部弹层可打开", async () => {
  const backend = makeBackend();
  const app = await openConnection(backend);

  await app.waitFor("id:mobile-history-open");
  await app.press("id:mobile-history-open");
  await app.waitFor("id:mobile-history-sheet");
});
