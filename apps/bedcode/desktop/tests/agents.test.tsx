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
  if (!/^\/agents\/logs\/\d+$/.test(route)) await app.waitFor("id:bedcode-agents");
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

test("Skills 页：列表、点击条目进入 Markdown 预览二级页并返回列表", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-skills");
  await app.waitFor("id:panel-skills");
  await app.waitFor("id:skill-row-demo-skill");
  expect(app.texts().join(" ")).toContain("演示技能");

  await app.press("id:skill-open-demo-skill");
  await app.waitFor("id:skill-preview");
  await app.waitFor("id:skill-preview-body");
  expect(invokes(app, "agent.read-skill")[0]).toEqual({ dir: "demo-skill" });
  expect(app.texts().join(" ")).toContain("Demo");

  await app.press("id:skill-preview-close");
  await app.waitFor("id:skill-row-demo-skill");
});

test("Skills 编辑二级页：装载、diff 预览、二次确认保存", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-skills");
  await app.waitFor("id:skill-row-demo-skill");

  await app.press("id:edit-demo-skill");
  await app.waitFor("id:skill-editor");
  expect(invokes(app, "agent.read-skill")[0]).toEqual({ dir: "demo-skill" });
  await app.type("id:skills-editor-content", "\n## Added\n");
  await app.press("id:skill-save");
  await app.waitFor("id:preview-diff");
  await app.press("id:skills-editor-save");
  expect(invokes(app, "agent.save-skill").length).toBe(1);
});

test("Skills 分页：超过 10 条时仅渲染当前页并可翻页", async () => {
  const many = Array.from({ length: 12 }, (_, index) => ({
    dir: `skill-${index + 1}`,
    path: `/home/user/.bedcode/skills/skill-${index + 1}`,
    name: `skill-${index + 1}`,
    description: `描述 ${index + 1}`,
    allowedTools: null,
    files: [{ path: "SKILL.md", hash: "abc" }],
    hash: "abc",
    error: null,
    distribution: { pi: { status: "distributed", missingFiles: [], staleFiles: [] } },
  }));
  const backend = makeBackend({ skills: many });

  const app = await openAgents(backend);
  await app.press("id:hub-tab-skills");
  await app.waitFor("id:skill-row-skill-1");
  expect(app.texts().join(" ")).toContain("第 1–10 条 / 共 12 条");
  expect(app.texts().join(" ")).not.toContain("skill-11");

  await app.press("id:skills-pager-next");
  await app.waitFor("id:skill-row-skill-11");
  expect(app.texts().join(" ")).toContain("第 11–12 条 / 共 12 条");
  expect(app.texts().join(" ")).not.toContain("skill-1 ");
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

test("日志页：点击会话行进入二级页查看对话记录并返回日志列表", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-logs");
  await app.waitFor("id:panel-logs");
  await app.waitFor("id:log-row-7");
  expect(app.texts().join(" ")).toContain("修复登录");

  await app.press("id:log-open-7");
  await app.waitFor("id:log-detail-head");
  await app.waitFor("id:log-detail-messages");
  expect(invokes(app, "agent.read-usage-session")[0]).toEqual({ id: 7 });
  expect(app.texts().join(" ")).toContain("修复登录");
  expect(backend.state.routeReports.some((report: any) => report.route === "/agents/logs/7")).toBe(true);
  // 倒序对话记录：最新回复在最上面
  const texts = app.texts();
  expect(texts.findIndex((text: string) => text === "你好！")).toBeLessThan(
    texts.findIndex((text: string) => text === "你好"),
  );
  expect(texts.join(" ")).toContain("用户");
  expect(texts.join(" ")).toContain("助手");

  await app.press("id:log-detail-back");
  await app.waitFor("id:panel-logs");
  await app.waitFor("id:log-row-7");
});

test("日志详情二级页：工具卡 / 折叠 / 截断提示与原始 JSONL 页签", async () => {
  const longAssistant = "这是很长的助手回复。".repeat(80);
  const backend = makeBackend({
    sessionDetail: {
      session: {
        id: 7,
        adapter: "pi",
        cli_session_id: "s-7",
        project: "/home/user/project",
        title: "修复登录",
        started_at: Date.now() - 60000,
        ended_at: Date.now(),
        duration_ms: 60000,
        model: "gpt-4o",
        tokens_in: 1200,
        tokens_out: 340,
        tokens_cache_read: 500,
        tokens_cache_write: 0,
        tokens_reasoning: 0,
        cost_total: null,
        source_path: "/home/user/.pi/sessions/s-7.jsonl",
      },
      events: [
        { ts: 1000, role: "user", text: "请检查登录", model: null, tokens: null },
        { ts: 2000, role: "tool", text: "tool_use · Bash · npm test", model: null, tokens: null },
        { ts: 3000, role: "assistant", text: longAssistant, model: "gpt-4o", tokens: { input: 1200, output: 340, cacheRead: 500, cacheWrite: 0, reasoning: 0 } },
        { ts: 4000, role: "thinking", text: "先确认失败用例", model: null, tokens: null },
      ],
      eventsTruncated: false,
      raw: ['{"type":"session_meta"}', '{"type":"message","content":"' + "x".repeat(1200) + '"}'],
      rawTruncated: false,
      skippedLines: 0,
    },
  });
  const app = await openAgents(backend, "/agents/logs/7");
  await app.waitFor("id:log-detail-messages");
  const texts = app.texts().join(" ");
  expect(texts).toContain("工具");
  expect(texts).toContain("tool_use · Bash");
  expect(texts).toContain("思考");
  expect(texts).toContain("展开");
  expect(texts).toContain("1.2k");

  await app.press("id:log-detail-tab-raw");
  await app.waitFor("id:log-detail-raw-lines");
  expect(app.texts().join(" ")).toContain('{"type":"session_meta"}');
  expect(app.texts().join(" ")).toContain("展开");
});

test("日志页：日志来源折叠区展示来源并可立即扫描", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-logs");
  await app.waitFor("id:panel-logs");

  await app.press("id:logs-sources-toggle");
  await app.waitFor("id:logs-sources-panel");
  const text = app.texts().join(" ");
  expect(text).toContain("日志来源");
  expect(text).toContain("尚未扫描");

  await app.press("id:logs-scan");
  expect(invokes(app, "agent.scan-usage").length).toBeGreaterThan(0);
});
test("统计页：KPI 六卡 / 节奏热力 / CLI 占比环与空态", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-stats");
  await app.waitFor("id:panel-stats");

  await app.waitFor("id:stats-kpi-row");
  const text = app.texts().join(" ");
  expect(text).toContain("会话数");

  await app.waitFor("id:stats-heatmap");
  expect(app.texts().join(" ")).toContain("所选时间窗内没有数据。");

  await app.waitFor("id:stats-donut");
  expect(app.texts().join(" ")).toContain("pi");
});

test("统计页：水位 / 立即扫描 / 趋势图尺寸与模式切换", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);
  await app.press("id:hub-tab-stats");
  await app.waitFor("id:stats-head");

  const texts = app.texts().join(" ");
  expect(texts).toContain("增量水位：已解析 1 个条目");
  expect(texts).toContain("立即扫描");
  expect(texts).toContain("推理（输出内）");

  const plot = app.layout("id:stats-trend-plot");
  const trend = app.layout("id:stats-trend");
  expect(plot).not.toBeNull();
  expect(trend).not.toBeNull();
  expect(plot?.width ?? 0).toBeGreaterThan(100);
  expect(plot?.height ?? 0).toBeGreaterThan(100);
  // 左轴 / 下轴标签画在 Plot 外侧，容器需预留空间以免被裁切
  expect((plot?.x ?? 0) - (trend?.x ?? 0)).toBeGreaterThanOrEqual(48);
  expect((trend?.y ?? 0) + (trend?.height ?? 0) - ((plot?.y ?? 0) + (plot?.height ?? 0))).toBeGreaterThanOrEqual(16);

  await app.press("id:stats-scan");
  expect(invokes(app, "agent.scan-usage").length).toBeGreaterThan(0);

  await app.press("id:trend-mode-stack");
  await app.waitFor("id:stats-trend-plot");
  await app.press("id:trend-table-toggle");
  await app.waitFor("id:stats-trend-table");
  expect(app.texts().join(" ")).toContain("2026-12-20");
  await app.press("id:trend-table-toggle");
  await app.waitFor("id:stats-trend");
});

test("备份与还原：概览页 Agent 区域下方的双按钮卡片与弹窗", async () => {
  const backend = makeBackend();
  const app = await openAgents(backend);

  await app.waitFor("id:overview-config-actions");
  await app.waitFor("id:hub-backup-open");
  await app.waitFor("id:hub-restore-open");
  const clis = app.layout("id:overview-clis");
  const configCard = app.layout("id:overview-config-actions");
  expect(clis).not.toBeNull();
  expect(configCard).not.toBeNull();
  expect(configCard?.y ?? 0).toBeGreaterThanOrEqual((clis?.y ?? 0) + (clis?.height ?? 0));
  const text = app.texts().join(" ");
  expect(text).not.toContain("配置备份与还原");
  expect(text).not.toContain("打包为一个 tar.gz 归档");

  await app.press("id:hub-backup-open");
  await app.waitFor("id:backup-dialog");
  expect(app.texts().join(" ")).toContain("Pi");
  await app.press("id:backup-dialog-close");

  await app.press("id:hub-restore-open");
  await app.waitFor("id:restore-dialog");
});
