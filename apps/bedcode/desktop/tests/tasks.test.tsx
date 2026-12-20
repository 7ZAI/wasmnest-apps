import { expect, open, test } from "nsh/test";
import { invokes, makeBackend, openParams, type FakeBackend } from "../../shared/__tests__/fakeHost";

async function openTasks(backend: FakeBackend) {
  const app = await open("../App.tsx", {
    host: { params: openParams("linux", { initialRoute: "/tasks" }), handlers: backend.handlers },
    width: 1280,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:bedcode-root");
  await app.waitFor("id:bedcode-tasks");
  return app;
}

test("任务队列：自动选中活跃运行并展示队列", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.waitFor("id:task-row-task-1");
  expect(app.texts().join(" ")).toContain("排队任务A");
  expect(app.texts().join(" ")).toContain("预设任务");
});

test("任务队列：添加任务命令与参数", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.waitFor("id:task-row-task-1");
  await app.waitFor("id:task-prompt");
  await app.type("id:task-prompt", "新任务");
  await app.press("id:task-add");
  const calls = invokes(app, "task.queue-add");
  expect(calls.length).toBe(1);
  expect(calls[0].session_id).toBe("run-1");
  expect(calls[0].prompt).toBe("新任务");
});

test("任务队列：自动模式开关", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.waitFor("id:task-row-task-1");
  await app.waitFor("id:task-auto-execute");
  await app.press("id:task-auto-execute");
  const calls = invokes(app, "task.set-auto-mode");
  expect(calls.length).toBe(1);
  expect(calls[0]).toEqual({ session_id: "run-1", auto_execute: true });
});

test("任务历史与定时任务分区", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.waitFor("id:task-row-task-1");
  await app.waitFor("id:tasks-tab-history");
  await app.press("id:tasks-tab-history");
  expect(app.texts().join(" ")).toContain("已完成任务");

  await app.press("id:tasks-tab-scheduled");
  await app.waitFor("id:scheduled-row-job-1");
  expect(app.texts().join(" ")).toContain("每日巡检");
  await app.press("id:scheduled-create-open");
  await app.waitFor("id:scheduled-create");
});