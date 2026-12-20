import { expect, open, test } from "nsh/test";
import { invokes, makeBackend, openParams, type FakeBackend } from "../../shared/__tests__/fakeHost";

async function openAgents(backend: FakeBackend, route = "/agents") {
  const app = await open("../App.tsx", {
    host: { params: openParams("linux", { initialRoute: route }), handlers: backend.handlers },
    width: 1280,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:bedcode-root");
  await app.waitFor("id:bedcode-agents");
  return app;
}

test("Agent 概览：环境信息与 CLI 卡片渲染", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.waitFor("id:overview-env");
  const text = app.texts().join(" ");
  expect(text).toContain("v22.11.0");
  expect(text).toContain("Pi");
  expect(text).toContain("0.42.0");
  expect(app.host.calls().some((call: any) => call.name === "app.invoke" && call.data?.command === "agent.get-state")).toBe(true);
});

test("Agent 概览：探测无结论的卡片只给重试并触发 detect", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.waitFor("id:agent-card-claude");
  await app.press("id:agent-retry-claude");
  expect(invokes(app, "agent.detect").length).toBeGreaterThan(0);
});

test("安装页：测速与安装命令参数", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-install");
  await app.waitFor("id:panel-install");
  await app.press("id:inst-speed-test");
  expect(invokes(app, "agent.speed-test").length).toBe(1);

  await app.waitFor("id:inst-action-codex");
  await app.press("id:inst-action-codex");
  const calls = invokes(app, "agent.install");
  expect(calls.length).toBe(1);
  expect(calls[0]).toEqual({ cli: "codex", mirror: true });
});

test("Skills 页：列表、编辑装载与保存", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-skills");
  await app.waitFor("id:panel-skills");
  await app.waitFor("id:skill-row-demo-skill");
  expect(app.texts().join(" ")).toContain("演示技能");

  await app.press("id:skill-edit-demo-skill");
  await app.waitFor("id:skills-editor");
  expect(invokes(app, "agent.read-skill")[0]).toEqual({ dir: "demo-skill" });
  await app.press("id:skills-editor-save");
  expect(invokes(app, "agent.save-skill").length).toBe(1);
});

test("供应商页：预设展示与应用目标", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-providers");
  await app.waitFor("id:panel-providers");
  await app.waitFor("id:preset-row-demo");
  expect(app.texts().join(" ")).toContain("https://api.example.com/v1");

  await app.press("id:apply-demo");
  await app.waitFor("id:preset-apply");
  await app.press("id:preset-apply-run");
  const calls = invokes(app, "agent.apply-provider");
  expect(calls.length).toBe(1);
  expect(calls[0].id).toBe(1);
  expect(calls[0].targets).toEqual(["pi"]);
});

test("统计页：时间窗切换重新拉取", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-stats");
  await app.waitFor("id:panel-stats");
  await app.waitFor("id:stats-trend");
  await app.press("id:stats-window-7");
  const calls = invokes(app, "agent.get-usage-stats");
  expect(calls.some((call: any) => call.days === 7)).toBe(true);
});

test("日志页：会话列表与详情", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-logs");
  await app.waitFor("id:panel-logs");
  await app.waitFor("id:log-row-7");
  expect(app.texts().join(" ")).toContain("修复登录");

  await app.press("id:log-open-7");
  await app.waitFor("id:log-detail");
  expect(app.texts().join(" ")).toContain("你好！");
});