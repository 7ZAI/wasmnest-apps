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

test("移动任务队列：自动选中活跃运行并展示队列", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.waitFor("id:task-row-task-1");
  expect(app.texts().join(" ")).toContain("排队任务A");
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动任务队列：添加任务与自动模式走移动命令", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.waitFor("id:task-prompt");
  await app.type("id:task-prompt", "新任务");
  await app.press("id:task-add");
  await app.waitUntil(() => invokes(app, "bedcode.task-queue-add").length === 1);
  expect(invokes(app, "bedcode.task-queue-add")[0]).toEqual({
    session_id: "run-1",
    prompt: "新任务",
  });

  await app.waitFor("id:task-auto-execute");
  await app.press("id:task-auto-execute");
  await app.waitUntil(() => invokes(app, "bedcode.task-set-auto-mode").length === 1);
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动任务历史与定时任务分区", async () => {
  const backend = makeBackend();
  const app = await openTasks(backend);
  await app.waitFor("id:tasks-tab-history");
  await app.press("id:tasks-tab-history");
  expect(app.texts().join(" ")).toContain("已完成任务");

  await app.press("id:tasks-tab-scheduled");
  await app.waitFor("id:scheduled-row-job-1");
  expect(app.texts().join(" ")).toContain("每日巡检");
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});
