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
test("编排列表：筛选控件、Agent 池分区与空态", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/orchestrations");
  await app.waitFor("id:bedcode-orchestrations");
  await app.waitFor("id:orchestration-filter-project");
  await app.waitFor("id:orchestration-filter-status");
  await app.press("id:orchestration-tab-pool");
  await app.waitFor("id:orchestration-pool");
  await app.waitFor("id:orchestration-pool-card");
  await app.press("id:orchestration-tab-list");
  await app.waitFor("id:orchestration-row-orch-1");

  const empty = makeBackend({ orchestrations: [] });
  const emptyApp = await openAt(empty, "/orchestrations");
  await emptyApp.waitFor("id:orchestration-empty");
  await emptyApp.press("id:orchestration-tab-tasks");
  await emptyApp.waitFor("id:task-empty");
});

test("编排详情：预算 / 检查点 / 工作流图 / 流水线 / 时间线 / 证据可见", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/orchestrations/orch-1");
  await app.waitFor("id:bedcode-orchestration-detail");
  await app.waitFor("id:orchestration-budget");
  await app.waitFor("id:orchestration-checkpoint");
  await app.waitFor("id:orchestration-workflow");
  await app.waitFor("id:orchestration-workflow-node");
  await app.waitFor("id:orchestration-pipeline");
  await app.waitFor("id:orchestration-timeline");
  await app.waitFor("id:orchestration-evidence");
  expect(app.texts().join(" ")).toContain("3600");
});

test("编排详情：门控策略升到全部放行需二次确认后提交", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/orchestrations/orch-1");
  await app.waitFor("id:orchestration-gate-policy");
  await app.press("id:orchestration-gate-policy-all");
  await app.waitFor("id:orchestration-gate-policy-confirm");
  await app.press("id:orchestration-gate-policy-confirm-yes");
  await app.waitUntil(() => invokes(app, "orchestration.set-gate-policy").length === 1);
  expect(invokes(app, "orchestration.set-gate-policy")[0]).toMatchObject({
    id: "orch-1",
    policy: "all",
    confirm: "enable-all-auto-approve",
  });
});

test("编排详情：选中节点显示解释面板 + 门控自定义答复", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/orchestrations/orch-1");
  await app.waitFor("id:orchestration-node-n1");
  await app.press("id:orchestration-node-n1");
  await app.waitFor("id:orchestration-explain");
  await app.type("id:orchestration-gate-custom", "继续执行");
  await app.waitFor("id:orchestration-gate-answer");
  await app.press("id:orchestration-gate-answer");
  await app.waitUntil(() => invokes(app, "orchestration.gate-answer").length === 1);
  expect(invokes(app, "orchestration.gate-answer")[0]).toMatchObject({
    id: "orch-1",
    gateId: "gate-1",
    option: "继续执行",
  });
});
