/**
 * Agent 展示清单：后端 `agent.list-agents` 优先，失败时回退内置注册表。
 *
 * 后端注册表是顺序与能力的唯一真源；内置表只在前端提供品牌展示名与
 * 「后端不可用」时的可见降级清单（不渲染空列表）。
 */
import type { AgentCapabilities, AgentDescriptor } from "./types";

const CAPABILITY_KEYS = ["install", "provider", "skills", "usage"] as const;

function parseCapabilities(raw: unknown): AgentCapabilities | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const out = {} as AgentCapabilities;
  for (const key of CAPABILITY_KEYS) {
    if (typeof obj[key] !== "boolean") return null;
    out[key] = obj[key] as boolean;
  }
  return out;
}

/**
 * 校验 `list-agents` 载荷（纯函数）。
 *
 * 形状不合法 / 空清单 → null（调用方回退内置注册表）；重复 id 只保留首个。
 * 未知 id 是正常数据（后端有、前端没登记品牌名），不得过滤。
 */
export function parseAgentList(payload: unknown): AgentDescriptor[] | null {
  if (!payload || typeof payload !== "object") return null;
  const raw = (payload as { agents?: unknown }).agents;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: AgentDescriptor[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const entry = item as Record<string, unknown>;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const displayName =
      typeof entry.displayName === "string" ? entry.displayName.trim() : "";
    const capabilities = parseCapabilities(entry.capabilities);
    if (!id || !displayName || !capabilities) return null;
    if (seen.has(id)) continue;
    seen.add(id);
    const binary =
      typeof entry.binary === "string" && entry.binary.trim() ? entry.binary.trim() : id;
    out.push({ id, displayName, binary, capabilities });
  }
  return out.length > 0 ? out : null;
}

/** 内置回退清单（顺序 = 当前适配器注册顺序）。 */
export const BUILTIN_AGENTS: readonly AgentDescriptor[] = [
  {
    id: "pi",
    displayName: "Pi",
    binary: "pi",
    capabilities: { install: true, provider: true, skills: true, usage: true },
  },
  {
    id: "opencode",
    displayName: "OpenCode",
    binary: "opencode",
    capabilities: { install: true, provider: true, skills: false, usage: true },
  },
  {
    id: "codex",
    displayName: "Codex CLI",
    binary: "codex",
    capabilities: { install: true, provider: true, skills: false, usage: true },
  },
  {
    id: "claude",
    displayName: "Claude Code",
    binary: "claude",
    capabilities: { install: true, provider: true, skills: true, usage: true },
  },
];

export function fallbackAgents(): AgentDescriptor[] {
  return BUILTIN_AGENTS.map((agent) => ({ ...agent, capabilities: { ...agent.capabilities } }));
}

/** 品牌色槽（仅用于头像色，不用于文案）。 */
const BRAND_COLORS: Record<string, string> = {
  pi: "bg-info-light text-info-ink",
  opencode: "bg-success-light text-success-ink",
  codex: "bg-warning-light text-warning-ink",
  claude: "bg-accent text-accent-foreground",
};

export function agentAvatarClass(id: string): string {
  return BRAND_COLORS[id] ?? "bg-muted text-muted-foreground";
}

export function agentInitial(id: string, displayName: string): string {
  const source = displayName.trim() || id;
  return source.slice(0, 1).toUpperCase();
}

/** 供应商默认目标：优先 pi，否则第一个支持 provider 的 agent。 */
export function preferredProviderTarget(providerIds: string[]): string | null {
  if (providerIds.includes("pi")) return "pi";
  return providerIds[0] ?? null;
}

/** 供应商写入是否需要至少一个模型（未知 agent 默认 true，先警告）。 */
export function providerWritesModels(id: string): boolean {
  return id !== "claude";
}

export function providerConfigHint(id: string): string {
  switch (id) {
    case "pi":
      return "~/.pi/agent/{models.json, auth.json}";
    case "opencode":
      return "~/.config/opencode/opencode.json";
    case "codex":
      return "~/.codex/config.toml";
    case "claude":
      return "~/.claude/settings.json";
    default:
      return "";
  }
}