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