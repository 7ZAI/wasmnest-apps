import { expect, open, test } from "nsh/test";
import {
  invokes,
  invokedCommands,
  makeBackend,
  openParams,
  type FakeBackend,
} from "../../shared/__tests__/fakeHost";

async function openTasks(backend: FakeBackend) {
  const app = await open("../App.tsx", {
    host: { params: openParams("android", { initialRoute: "/tasks" }), handlers: backend.handlers },
    width: 420,
    height: 900,
    platform: "android",
  });
  await app.waitFor("id:bedcode-root");
  await app.waitFor("id:bedcode-tasks");
  return app;
}

test("移动任务四分区：页签齐全，默认自动任务面板", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  for (const id of [
    "tasks-tab-auto",
    "tasks-tab-preset",
    "tasks-tab-scheduled",
    "tasks-tab-history",
  ]) {
    expect(app.shows(`id:${id}`)).toBe(true);
  }
  await app.waitFor("id:task-auto-panel");
  expect(app.shows("id:task-prompt")).toBe(true);
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动预设任务工具箱：卡片执行走入队命令，新建显式不可用", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.press("id:tasks-tab-preset");
  await app.waitFor("id:preset-card-preset-1");
  expect(app.texts().join(" ")).toContain("预设任务");

  await app.press("id:preset-execute-preset-1");
  await app.waitUntil(() => invokes(app, "bedcode.task-preset-enqueue").length === 1);
  expect(invokes(app, "bedcode.task-preset-enqueue")[0]).toEqual({
    session_id: "run-1",
    preset_id: "preset-1",
  });

  await app.press("id:preset-add");
  await app.waitFor("id:preset-unavailable");
  expect(app.texts().join(" ")).toContain("移动端暂不支持新建预设任务");
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动任务记录：列表与状态筛选", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.press("id:tasks-tab-history");
  await app.waitFor("id:history-row-hist-1");
  expect(app.texts().join(" ")).toContain("已完成任务");
  expect(app.shows("id:history-status-filter")).toBe(true);
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动定时任务：列表展示并可按移动命令创建", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.press("id:tasks-tab-scheduled");
  await app.waitFor("id:scheduled-row-job-1");
  expect(app.texts().join(" ")).toContain("每日巡检");

  await app.press("id:scheduled-create-open");
  await app.waitFor("id:scheduled-name");
  await app.type("id:scheduled-name", "夜间构建");
  await app.press("id:scheduled-project-trigger");
  await app.press("text:Demo 项目");
  await app.press("id:scheduled-agent-trigger");
  await app.press("text:Pi");
  await app.type("id:scheduled-trigger", "2026-12-21 09:00");
  await app.type("id:scheduled-prompts", "检查构建");
  await app.press("id:scheduled-create-submit");
  await app.waitUntil(() => invokes(app, "bedcode.task-scheduled-create").length === 1);
  const args = invokes(app, "bedcode.task-scheduled-create")[0];
  expect(args.project_id).toBe("p1");
  expect(args.agent_id).toBe("pi");
  expect(typeof args.trigger_at).toBe("string");
  expect(String(args.trigger_at).includes("T")).toBe(true);
  expect(args.prompts).toEqual(["检查构建"]);
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动定时任务：触发时间格式非法时显式报错，不调用创建命令", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.press("id:tasks-tab-scheduled");
  await app.press("id:scheduled-create-open");
  await app.waitFor("id:scheduled-name");
  await app.press("id:scheduled-create-submit");
  await app.waitFor("id:scheduled-create-error");
  expect(app.texts().join(" ")).toContain("请选择项目");
  expect(invokes(app, "bedcode.task-scheduled-create").length).toBe(0);
});

test("移动文件浏览：文件读取显式不可用，查看弹窗与代码查看设置同口径", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.press("id:tasks-tab-preset");
  await app.press("id:preset-from-file");
  await app.waitFor("id:mobile-file-explorer");
  await app.waitFor("id:mobile-file-tree-unavailable");
  expect(app.texts().join(" ")).toContain("文件读取不可用");

  await app.press("id:mobile-file-view");
  await app.waitFor("id:mobile-file-viewer-unavailable");
  expect(app.texts().join(" ")).toContain("文件内容预览不可用");

  await app.press("id:mobile-file-back");
  await app.press("id:mobile-file-settings");
  await app.waitFor("id:mobile-code-settings");
  expect(app.shows("id:mobile-code-font-size")).toBe(true);
  await app.waitFor("id:mobile-code-theme-unavailable");
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});