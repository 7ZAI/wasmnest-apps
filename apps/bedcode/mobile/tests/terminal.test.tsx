import { expect, open, test } from "nsh/test";
import {
  invokes,
  invokedCommands,
  makeBackend,
  openParams,
  type FakeBackend,
} from "../../shared/__tests__/fakeHost";

async function openTerminal(backend: FakeBackend) {
  const app = await open("../App.tsx", {
    host: {
      params: openParams("android", { initialRoute: "/terminal-window/run-1" }),
      handlers: backend.handlers,
    },
    width: 420,
    height: 900,
    platform: "android",
  });
  await app.waitFor("id:bedcode-root");
  await app.waitFor("id:bedcode-terminal");
  return app;
}

test("移动终端：会话来自移动命令并建立订阅", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitUntil(() => invokes(app, "bedcode.list-sessions").length > 0);
  await app.waitUntil(() => invokes(app, "bedcode.subscribe").length > 0);
  expect(app.texts().join(" ")).toContain("Pi 运行");
  await app.waitFor("id:mobile-terminal-status");
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动终端：输入与特殊键走移动命令", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:mobile-terminal-input");
  await app.type("id:mobile-terminal-input", "ls");
  await app.press("id:mobile-terminal-send");
  await app.waitUntil(() => invokes(app, "bedcode.send-input").length === 1);
  expect(invokes(app, "bedcode.send-input")[0]).toEqual({ sessionId: "run-1", data: "ls" });

  await app.press("id:mobile-terminal-ctrl-c");
  await app.waitUntil(() => invokes(app, "bedcode.send-input").length === 2);
  expect(invokes(app, "bedcode.send-input")[1]).toEqual({
    sessionId: "run-1",
    data: "",
    specialKey: "ctrl_c",
  });
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动终端：停止会话走移动命令并退订", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-stop");
  await app.press("id:terminal-stop");
  await app.waitUntil(() => invokes(app, "bedcode.stop-session").length > 0);
  expect(invokes(app, "bedcode.stop-session")[0]).toEqual({ sessionId: "run-1" });
  await app.waitUntil(() => invokes(app, "bedcode.unsubscribe").length > 0);
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});
