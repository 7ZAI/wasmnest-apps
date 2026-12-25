import { describe, expect, test } from "nsh/test";
import {
  fallbackAgents,
  parseAgentList,
  preferredProviderTarget,
  providerWritesModels,
} from "../../shared/agents/catalog";
import {
  failedUninstallFromLast,
  formatDuration,
  formatTokens,
  usageSummary,
} from "../../shared/agents/store";
import { diffLines, diffStats } from "../../shared/agents/diff";
import {
  buildChatRows,
  buildRawRows,
  formatEventTime,
  looksTruncated,
  markdownPlainPreview,
  splitToolText,
  tokenMeta,
} from "../../shared/agents/transcript";
import {
  filterLocalSkills,
  formatInstalls,
  installCommand,
  isOfficialSource,
  stripFrontmatter,
  trustTier,
} from "../../shared/agents/skillText";
import type { SkillEntry } from "../../shared/agents/types";

describe("Agent 清单解析", () => {
  test("合法载荷保留顺序与二进制名", () => {
    const parsed = parseAgentList({
      agents: [
        {
          id: "pi",
          displayName: "Pi",
          binary: "pi",
          capabilities: { install: true, provider: true, skills: true, usage: true },
        },
        {
          id: "codex",
          displayName: "Codex CLI",
          capabilities: { install: true, provider: false, skills: false, usage: false },
        },
      ],
    });
    expect(parsed?.length).toBe(2);
    expect(parsed?.[0]?.id).toBe("pi");
    expect(parsed?.[1]?.binary).toBe("codex");
    expect(parsed?.[1]?.capabilities.provider).toBe(false);
  });

  test("缺字段 / 空清单 / 非数组一律拒绝", () => {
    expect(parseAgentList(null)).toBe(null);
    expect(parseAgentList({ agents: [] })).toBe(null);
    expect(parseAgentList({ agents: "x" })).toBe(null);
    expect(parseAgentList({ agents: [{ id: "pi" }] })).toBe(null);
    expect(
      parseAgentList({
        agents: [
          {
            id: "pi",
            displayName: "Pi",
            capabilities: { install: true, provider: true, skills: true },
          },
        ],
      }),
    ).toBe(null);
  });

  test("重复 id 只保留首个", () => {
    const parsed = parseAgentList({
      agents: [
        {
          id: "pi",
          displayName: "Pi",
          capabilities: { install: true, provider: true, skills: true, usage: true },
        },
        {
          id: "pi",
          displayName: "Pi 2",
          capabilities: { install: true, provider: true, skills: true, usage: true },
        },
      ],
    });
    expect(parsed?.length).toBe(1);
    expect(parsed?.[0]?.displayName).toBe("Pi");
  });

  test("回退清单保持四家与顺序", () => {
    const fallback = fallbackAgents();
    expect(fallback.map((agent) => agent.id)).toEqual(["pi", "opencode", "codex", "claude"]);
    expect(fallback[0]?.capabilities.skills).toBe(true);
    expect(fallback[1]?.capabilities.skills).toBe(false);
  });
});

describe("供应商目标派生", () => {
  test("默认目标优先 pi，否则第一个", () => {
    expect(preferredProviderTarget(["claude", "pi"])).toBe("pi");
    expect(preferredProviderTarget(["claude", "codex"])).toBe("claude");
    expect(preferredProviderTarget([])).toBe(null);
  });

  test("claude 不写模型，未知 agent 先警告", () => {
    expect(providerWritesModels("claude")).toBe(false);
    expect(providerWritesModels("pi")).toBe(true);
    expect(providerWritesModels("unknown")).toBe(true);
  });
});

describe("安装失败归因", () => {
  const base = {
    cli: "pi",
    action: "uninstall" as const,
    command: null,
    ok: false,
    cancelled: false,
    exitCode: 1,
    timedOut: false,
    error: "x",
    output: null,
    finishedAt: 1,
  };

  test("卸载失败且非取消才上屏", () => {
    expect(failedUninstallFromLast(base)).toBe("pi");
    expect(failedUninstallFromLast({ ...base, ok: true })).toBe(null);
    expect(failedUninstallFromLast({ ...base, cancelled: true })).toBe(null);
    expect(failedUninstallFromLast({ ...base, action: "install" })).toBe(null);
    expect(failedUninstallFromLast(null)).toBe(null);
  });
});

describe("使用统计格式化", () => {
  test("汇总只累加五类 token，不含推理", () => {
    const summary = usageSummary({
      window: { days: 30, now: 1 },
      total: {
        sessions: 2,
        tokens_in: 10,
        tokens_out: 20,
        tokens_cache_read: 3,
        tokens_cache_write: 4,
        tokens_reasoning: 99,
        duration_ms: 120000,
        cost_total: 0.5,
        active_days: 1,
        projects: 1,
        models: 1,
        first_at: null,
        last_at: null,
      },
      byDay: [],
      byCli: [],
      byProject: [],
      byModel: [],
      byHour: [],
    });
    expect(summary.tokens).toBe(37);
    expect(summary.sessions).toBe(2);
    expect(formatTokens(1500)).toBe("1.5k");
    expect(formatTokens(-123)).toBe("0");
    expect(formatTokens(2_500_000_000)).toBe("2.5G");
    expect(formatTokens(15_000_000_000)).toBe("15G");
    expect(formatDuration(90_000)).toBe("1.5m");
  });

  test("空统计返回零值", () => {
    expect(usageSummary(null).tokens).toBe(0);
  });
});

describe("Skills 文本与 diff", () => {
  test("行级 diff 与统计", () => {
    const lines = diffLines("a\nb\nc", "a\nB\nc\nd");
    expect(lines.filter((line) => line.type === "del").map((line) => line.text)).toEqual(["b"]);
    expect(lines.filter((line) => line.type === "add").map((line) => line.text)).toEqual(["B", "d"]);
    expect(diffStats(lines)).toEqual({ added: 2, removed: 1 });
    expect(diffLines("", "")).toEqual([]);
  });

  test("frontmatter 剥离：闭合才剥，未闭合原样保留", () => {
    expect(stripFrontmatter("---\nname: demo\n---\n# Demo\n")).toBe("# Demo\n");
    expect(stripFrontmatter("---\nname: demo\n# Demo\n")).toBe("---\nname: demo\n# Demo\n");
    expect(stripFrontmatter("# Demo\n")).toBe("# Demo\n");
  });

  test("本地过滤多词 AND、信任档与安装命令", () => {
    const entries: SkillEntry[] = [
      {
        dir: "react-testing",
        path: "/lib/react-testing",
        name: "React Testing",
        description: "Component tests",
        allowedTools: null,
        files: [],
        hash: "a",
        error: null,
        distribution: {},
      },
      {
        dir: "git-flow",
        path: "/lib/git-flow",
        name: "Git Flow",
        description: "Branching",
        allowedTools: null,
        files: [],
        hash: "b",
        error: null,
        distribution: {},
      },
    ];
    expect(filterLocalSkills(entries, "react test").map((entry) => entry.dir)).toEqual(["react-testing"]);
    expect(filterLocalSkills(entries, "  ").length).toBe(2);
    expect(trustTier(1500)).toBe("high");
    expect(trustTier(500)).toBe("mid");
    expect(trustTier(50)).toBe("low");
    expect(isOfficialSource("anthropics/skills")).toBe(true);
    expect(isOfficialSource("random/skills")).toBe(false);
    expect(formatInstalls(1500)).toBe("1.5k");
    expect(installCommand({ id: "x", name: "x", source: "vercel-labs/skills", skillId: "demo", installs: 10, installable: true, install: "", url: "" })).toBe(
      "npx skills add vercel-labs/skills@demo",
    );
  });
});

describe("会话日志对话记录模型", () => {
  const t = (key: string, params?: Record<string, unknown>) =>
    params?.kind ? `[图片内容块 — 见原始 JSONL]` : key;

  test("聊天行倒序且折叠态按事件下标保持稳定", () => {
    const events = [
      { ts: 1000, role: "user" as const, text: "第一条", model: null, tokens: null },
      {
        ts: 2000,
        role: "assistant" as const,
        text: "正文 ".repeat(300),
        model: "gpt-4o",
        tokens: { input: 1200, output: 340, cacheRead: 500, cacheWrite: 0, reasoning: 40 },
      },
      { ts: 3000, role: "thinking" as const, text: "草稿推理", model: null, tokens: null },
    ];
    const collapsed = buildChatRows(events, new Set(), t);
    expect(collapsed.map((row) => row.index)).toEqual([2, 1, 0]);
    expect(collapsed[0]?.collapsed).toBe(true);
    expect(collapsed[1]?.collapsed).toBe(true);
    expect(collapsed[1]?.isMd).toBe(true);
    expect(collapsed[1]?.bodyText.startsWith("正文")).toBe(true);
    expect(collapsed[1]?.bodyText).not.toContain("**");
    expect(tokenMeta(collapsed[1]!.event, formatTokens)).toBe(
      "↑ 1.2k · ↓ 340 · ⚡ 500 · +0 · ◈ 40",
    );

    const expanded = buildChatRows(events, new Set([1, 2]), t);
    expect(expanded[1]?.collapsed).toBe(false);
    expect(expanded[1]?.bodyText).toBe("正文 ".repeat(300));
    expect(expanded[2]?.collapsed).toBe(false);
    expect(formatEventTime(3661000)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  test("工具卡切片、非文本占位与截断提示", () => {
    const card = splitToolText("tool_use · Bash · 输出 [non-text:image]", t);
    expect(card.head).toBe("tool_use · Bash");
    expect(card.body).toBe("输出 [图片内容块 — 见原始 JSONL]");
    expect(card.isError).toBe(false);
    expect(splitToolText("bash (error) · 失败", t).isError).toBe(true);
    expect(splitToolText("单行工具正文", t)).toEqual({
      head: "",
      body: "单行工具正文",
      isError: false,
    });
    expect(looksTruncated("普通省略号…")).toBe(false);
    expect(looksTruncated("结".repeat(200) + "…")).toBe(true);
    expect(markdownPlainPreview("## 标题\n- **加粗** [链接](https://x)")).toBe("标题\n加粗 链接");
  });

  test("原始行超阈值默认折叠并只渲染截断预览", () => {
    const long = "a".repeat(1200);
    const rows = buildRawRows(['{"type":"session_meta"}', long], new Set());
    expect(rows[0]?.long).toBe(false);
    expect(rows[0]?.collapsed).toBe(false);
    expect(rows[1]?.long).toBe(true);
    expect(rows[1]?.collapsed).toBe(true);
    expect(rows[1]?.text.length).toBe(1000);
    expect(buildRawRows([long], new Set([0]))[0]?.text.length).toBe(1200);
  });
});