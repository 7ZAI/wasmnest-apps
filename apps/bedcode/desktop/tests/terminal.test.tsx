import { expect, open, test } from "nsh/test";
import { invokes, makeBackend, openParams, type FakeBackend } from "../../shared/__tests__/fakeHost";

async function openTerminal(backend: FakeBackend) {
  const app = await open("../App.tsx", {
    host: { params: openParams("linux", { initialRoute: "/terminal-window/run-1" }), handlers: backend.handlers },
    width: 1280,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:bedcode-root");
  await app.waitFor("id:bedcode-terminal");
  return app;
}

test("终端页：加载会话并轮询输出", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-surface");
  await app.waitUntil(() => invokes(app, "session.output.pull").length > 0, { timeout: 2000 });
  const pull = invokes(app, "session.output.pull")[0];
  expect(pull.sessionId).toBe("run-1");
  expect(pull.fromOffset).toBe(0);
  expect(pull.maxBytes).toBe(16 * 1024);
});

test("终端页：停止会话发 session.close", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-stop");
  await app.press("id:terminal-stop");
  await app.waitUntil(() => invokes(app, "session.close").length > 0, { timeout: 2000 });
  expect(invokes(app, "session.close")[0]).toEqual({ sessionId: "run-1" });
});