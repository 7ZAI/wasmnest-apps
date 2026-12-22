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

test("移动终端：设置面板展示可用项，主题显式不可用，命令仍走 bedcode.*", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-settings-open");
  await app.press("id:terminal-settings-open");
  await app.waitFor("id:terminal-settings-panel");

  const text = app.texts().join(" ");
  expect(text).toContain("字体");
  expect(text).toContain("行距");
  expect(text).toContain("光标");
  await app.waitFor("id:terminal-theme-unavailable");
  expect(app.texts().join(" ")).toContain("不支持切换主题");
  expect(app.enabled("id:terminal-open-window")).toBe(false);
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动终端：任务队列弹窗以移动命令加载并可添加", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-open-tasks");
  await app.press("id:terminal-open-tasks");
  await app.waitFor("id:task-queue-modal");
  await app.waitFor("id:task-modal-row-task-1");
  expect(app.texts().join(" ")).toContain("排队任务A");

  await app.type("id:task-modal-prompt", "移动新任务");
  await app.press("id:task-modal-add");
  await app.waitUntil(() => invokes(app, "bedcode.task-queue-add").length > 0);
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动终端：共享终端控件触控目标 ≥ 44pt", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:mobile-terminal-send");
  const send = app.layout("id:mobile-terminal-send");
  const settings = app.layout("id:terminal-settings-open");
  expect(send?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(settings?.height ?? 0).toBeGreaterThanOrEqual(44);
});