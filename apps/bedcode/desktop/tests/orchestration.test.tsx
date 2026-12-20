import { expect, open, test } from "nsh/test";
import { invokes, makeBackend, openParams, type FakeBackend } from "../../shared/__tests__/fakeHost";

async function openAt(backend: FakeBackend, route: string) {
  const app = await open("../App.tsx", {
    host: { params: openParams("linux", { initialRoute: route }), handlers: backend.handlers },
    width: 1280,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:bedcode-root");
  return app;
}

test("编排列表：模板与任务分区、状态与进度", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/orchestrations");
  await app.waitFor("id:bedcode-orchestrations");
  await app.waitFor("id:orchestration-row-orch-1");
  expect(app.texts().join(" ")).toContain("示例编排");
  expect(app.texts().join(" ")).toContain("待批准");
  await app.press("id:orchestration-tab-tasks");
  await app.waitFor("id:orchestration-row-task-1");
  expect(app.texts().join(" ")).toContain("示例任务");
});

test("编排：创建表单提交参数并跳转详情", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/orchestrations");
  await app.waitFor("id:orchestration-create");
  await app.press("id:orchestration-create");
  await app.waitFor("id:orchestration-create-form");
  await app.press("id:orchestration-create-project-trigger");
  await app.press("text:Demo 项目");
  await app.type("id:orchestration-create-title", "新编排");
  await app.type("id:orchestration-create-goal", "目标");
  await app.press("id:orchestration-create-submit");
  await app.waitUntil(() => invokes(app, "orchestration.create").length === 1);
  expect(invokes(app, "orchestration.create")[0]).toMatchObject({
    projectId: "p1",
    title: "新编排",
    goal: "目标",
    mode: "manual",
    requireApproval: true,
  });
  await app.waitFor("id:bedcode-orchestration-detail");
});

test("编排详情：计划节点、动作、证据与门控", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/orchestrations/orch-1");
  await app.waitFor("id:bedcode-orchestration-detail");
  await app.waitFor("id:orchestration-node-n1");
  expect(app.texts().join(" ")).toContain("实现登录");
  expect(app.texts().join(" ")).toContain("等待批准");

  await app.press("id:orchestration-approve");
  await app.waitUntil(() => invokes(app, "orchestration.approve").length === 1);

  await app.waitFor("id:orchestration-gate-gate-1");
  await app.press("id:orchestration-gate-option-gate-1-yes");
  await app.waitUntil(() => invokes(app, "orchestration.gate-answer").length === 1);
  expect(invokes(app, "orchestration.gate-answer")[0]).toMatchObject({
    id: "orch-1",
    gateId: "gate-1",
    option: "yes",
  });
});

test("编排列表：删除可删除编排", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/orchestrations");
  await app.waitFor("id:orchestration-delete-orch-1");
  await app.press("id:orchestration-delete-orch-1");
  await app.waitFor("id:orchestration-delete-confirm");
  await app.press("id:orchestration-delete-confirm-ok");
  await app.waitUntil(() => invokes(app, "orchestration.delete").length === 1);
  expect(invokes(app, "orchestration.delete")[0]).toEqual({ id: "orch-1" });
});
