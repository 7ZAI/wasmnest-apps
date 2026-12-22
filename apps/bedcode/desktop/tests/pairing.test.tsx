import { expect, open, test } from "nsh/test";
import { makeBackend, openParams, type FakeBackend } from "../../shared/__tests__/fakeHost";

async function openAt(backend: FakeBackend, route: string) {
  const app = await open("../App.tsx", {
    host: { params: openParams("linux", { initialRoute: route }), handlers: backend.handlers },
    width: 1200,
    height: 820,
    platform: "linux",
  });
  await app.waitFor("id:bedcode-root");
  return app;
}

test("设备配对页：网络信息 + 配对码生成/倒计时", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/pairing");
  await app.waitFor("id:bedcode-pairing");

  await app.waitFor("id:pairing-network");
  expect(app.texts().join(" ")).toContain("192.168.1.10");
  expect(app.texts().join(" ")).toContain("8765");

  await app.press("id:pairing-generate-code");
  await app.waitFor("id:pairing-code-value");
  expect(app.texts().join(" ")).toContain("482913");
  expect(app.texts().join(" ")).toContain("120 秒");
});

test("设备配对页：已配对设备列表展示并可打开历史", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/pairing");
  await app.waitFor("id:bedcode-pairing");

  await app.press("id:pairing-tab-devices");
  await app.waitFor("id:pairing-device-name");
  expect(app.texts().join(" ")).toContain("Pixel 9");
  await app.press("id:pairing-device-history-d1");
  await app.waitFor("id:bedcode-history");
  expect(app.texts().join(" ")).toContain("配对码");
  expect(app.texts().join(" ")).toContain("成功");
});

test("连接历史：统计与清空确认", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/pairing");
  await app.waitFor("id:bedcode-pairing");
  await app.press("id:pairing-tab-devices");
  await app.waitFor("id:pairing-device-name");
  await app.press("id:pairing-device-history-d1");
  await app.waitFor("id:bedcode-history");

  expect(app.texts().join(" ")).toContain("1 total");
  await app.press("id:history-clear");
  await app.waitFor("id:history-clear-confirm");
  await app.press("id:history-clear-confirm-ok");
  await app.waitFor("id:history-empty");
  expect(app.texts().join(" ")).toContain("暂无连接历史");
});

test("配对页：生成二维码、倒计时与复制连接串", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/pairing");
  await app.waitFor("id:bedcode-pairing");

  await app.waitFor("id:pairing-qr");
  await app.press("id:pairing-qr-generate");
  await app.waitFor("id:pairing-qr-canvas");
  expect(app.texts().join(" ")).toContain("120 秒");
  await app.waitFor("id:pairing-qr-uri");
  expect(app.texts().join(" ")).toContain("wasmnest://pair/");

  await app.press("id:pairing-qr-copy");
  await app.waitUntil(() =>
    app.host.calls().some((call: any) => call.name === "host.clipboard_write"),
  );
});

test("配对页：二维码生成后可取消关闭回到占位", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/pairing");
  await app.waitFor("id:bedcode-pairing");

  await app.press("id:pairing-qr-generate");
  await app.waitFor("id:pairing-qr-canvas");
  await app.press("id:pairing-qr-clear");
  await app.waitUntil(() => app.texts().join(" ").includes("点击下方按钮生成二维码"));
});

test("配对页：顶层页签在设备配对与设备列表间切换", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/pairing");
  await app.waitFor("id:bedcode-pairing");

  await app.waitFor("id:pairing-code");
  await app.press("id:pairing-tab-devices");
  await app.waitFor("id:pairing-devices-panel");
  await app.press("id:pairing-tab-pairing");
  await app.waitFor("id:pairing-code");
});

test("配对页：LAN/WAN 切换与隧道状态", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/pairing");
  await app.waitFor("id:pairing-qr-tab-wan");
  await app.press("id:pairing-qr-tab-wan");
  await app.waitFor("id:pairing-tunnel-mode");
  expect(app.texts().join(" ")).toContain("内网直连");
});

test("设备列表：在线/离线分区行卡与移除确认", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/pairing");
  await app.waitFor("id:bedcode-pairing");
  await app.press("id:pairing-tab-devices");
  await app.waitFor("id:pairing-device-name");

  await app.press("id:pairing-device-remove-d1");
  await app.waitFor("id:pairing-remove-confirm");
  await app.press("id:pairing-remove-confirm-ok");
  await app.waitUntil(() => !app.texts().join(" ").includes("Pixel 9"));
});
