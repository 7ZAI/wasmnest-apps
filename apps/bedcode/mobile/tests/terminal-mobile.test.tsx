import { expect, open, test } from "nsh/test";
import {
  invokes,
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
  await app.waitFor("id:bedcode-terminal");
  await app.waitFor("id:mobile-quick-bar");
  return app;
}

test("移动终端快捷按键条：点按 Tab 走移动命令，执行补一个回车", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);

  await app.press("id:mobile-terminal-tab");
  await app.waitUntil(() =>
    invokes(app, "bedcode.send-input").some((args) => args.specialKey === "tab"),
  );

  await app.type("id:mobile-terminal-input", "ls");
  await app.press("id:mobile-terminal-execute");
  await app.waitUntil(() =>
    invokes(app, "bedcode.send-input").some(
      (args) => args.data === "ls" && args.specialKey === "enter",
    ),
  );
});

test("移动终端快捷键面板：添加自定义命令并持久化，/ 补全可回填", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);

  await app.press("id:mobile-terminal-shortcuts");
  await app.waitFor("id:mobile-shortcuts-panel");
  await app.waitFor("id:shortcut-key-ctrl_c");
  await app.type("id:mobile-command-input", "/deploy");
  await app.press("id:mobile-command-add");
  await app.waitUntil(() => Array.isArray(backend.state.storage["terminal.customCommands"]));
  await app.press("id:mobile-shortcuts-panel-close");
  await app.waitUntil(() => !app.shows("id:mobile-shortcuts-panel"));

  await app.type("id:mobile-terminal-input", "/");
  await app.waitFor("id:mobile-completion-panel");
  await app.press("id:mobile-completion-_deploy");
  expect(app.value("id:mobile-terminal-input")).toBe("/deploy");
});

test("移动终端首次引导：横幅进入分步引导，跳过即持久化", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);

  await app.waitFor("id:mobile-onboarding-banner");
  await app.press("id:mobile-onboarding-start");
  await app.waitFor("id:mobile-onboarding-tour");
  await app.press("id:mobile-onboarding-next");
  await app.press("id:mobile-onboarding-skip");
  await app.waitUntil(() => !app.shows("id:mobile-onboarding-tour"));
  await app.waitUntil(() => backend.state.storage["terminal.onboardingSeen"] === true);
});

test("移动终端设置 sheet：分段切换写入持久化，平台不可用项显式提示", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);

  await app.press("id:terminal-settings-open");
  await app.waitFor("id:terminal-settings-panel");
  expect(app.shows("id:terminal-theme-unavailable")).toBe(true);
  expect(app.shows("id:terminal-voice-unavailable")).toBe(true);
  expect(app.shows("id:terminal-window-unavailable")).toBe(true);
  expect(app.enabled("id:terminal-open-window")).toBe(false);

  await app.press("id:terminal-line-height-1.8");
  await app.waitUntil(() => backend.state.storage["terminal.lineHeightRatio"] === 1.8);
  await app.press("id:terminal-cursor-bar");
  await app.waitUntil(() => backend.state.storage["terminal.cursorShape"] === "bar");
});

test("移动终端预设任务：按后端预设列表执行到终端，编辑显式不可用", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);

  await app.press("id:mobile-terminal-task-picker");
  await app.waitFor("id:mobile-task-picker");
  await app.waitFor("id:mobile-task-execute-preset-1");
  expect(app.shows("id:mobile-task-edit-unavailable")).toBe(true);
  await app.press("id:mobile-task-execute-preset-1");
  await app.waitUntil(() =>
    invokes(app, "bedcode.send-input").some(
      (args) => args.data === "预设任务" && args.specialKey === "enter",
    ),
  );
});

test("移动终端语音：按 H3 显式不可用提示，不伪造入口", async () => {
  const backend = makeBackend();
  const app = await openTerminal(backend);

  await app.press("id:mobile-terminal-voice");
  await app.waitFor("id:app-toast");
  expect(app.texts().join(" ")).toContain("H3");
});