import { expect, open, test } from "nsh/test";
import { invokes, makeBackend, openParams, type FakeBackend } from "../../shared/__tests__/fakeHost";

async function openTerminal(backend: FakeBackend) {
  const app = await open("../App.tsx", {
    host: {
      params: openParams("linux", { initialRoute: "/terminal-window/run-1" }),
      handlers: backend.handlers,
    },
    width: 1280,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:bedcode-root");
  await app.waitFor("id:bedcode-terminal");
  return app;
}

test("终端页：会话标题栏 / 状态 / 运行时长可见", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-status-label");
  await app.waitFor("id:terminal-uptime");
  expect(app.texts().join(" ")).toContain("运行中");
  expect(app.texts().join(" ")).toContain("Pi");
});

test("终端页：连接状态显示已连接", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-connection-state");
  await app.waitUntil(() => app.texts().join(" ").includes("已连接"));
});

test("终端页：输出拉取失败显示重连 / 拉取失败提示", async () => {
  const backend = makeBackend({ failCommands: { "session.output.pull": "ERR_INTERNAL" } });
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-pull-warning", { timeout: 4000 });
  expect(app.texts().join(" ")).toContain("拉取失败");
});

test("终端页：设置面板展示可用项，主题与背景图显式不可用", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-settings-open");
  await app.press("id:terminal-settings-open");
  await app.waitFor("id:terminal-settings-panel");

  expect(app.shows("id:terminal-font-family-select")).toBe(true);
  expect(app.shows("id:terminal-font-size-select")).toBe(true);
  expect(app.shows("id:terminal-line-height-select")).toBe(true);
  expect(app.shows("id:terminal-cursor-select")).toBe(true);

  const text = app.texts().join(" ");
  expect(text).toContain("字体");
  expect(text).toContain("行距");
  expect(text).toContain("光标");

  await app.waitFor("id:terminal-theme-unavailable");
  expect(app.texts().join(" ")).toContain("不支持切换主题");
  await app.waitFor("id:terminal-bg-unavailable");

  await app.press("id:terminal-settings-panel-close");
  await app.waitUntil(() => !app.shows("id:terminal-settings-panel"));
});

test("终端页：独立终端窗口入口显式禁用（A2）", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-open-window");
  expect(app.enabled("id:terminal-open-window")).toBe(false);
  await app.waitFor("id:terminal-window-unavailable");
  expect(app.texts().join(" ")).toContain("独立终端窗口");
});

test("终端页：任务队列弹窗展示队列 / 预设 / 定时任务并可添加", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);
  await app.waitFor("id:terminal-open-tasks");
  await app.press("id:terminal-open-tasks");
  await app.waitFor("id:task-queue-modal");
  await app.waitFor("id:task-modal-row-task-1");

  const text = app.texts().join(" ");
  expect(text).toContain("排队任务A");
  expect(text).toContain("预设任务");
  await app.waitFor("id:task-modal-scheduled-row-job-1");
  expect(app.texts().join(" ")).toContain("每日巡检");

  await app.type("id:task-modal-prompt", "新任务");
  await app.press("id:task-modal-add");
  const calls = invokes(app, "task.queue-add");
  expect(calls.length).toBeGreaterThan(0);
  const last = calls[calls.length - 1];
  expect(last.session_id).toBe("run-1");
  expect(last.prompt).toBe("新任务");
});