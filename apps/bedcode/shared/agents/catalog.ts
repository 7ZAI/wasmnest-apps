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

/** 品牌色槽（仅用于未知 agent 的字母回退头像，不用于文案）。 */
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

/**
 * 四家 CLI 的官方品牌标（与 Tauri 版概览图标同一份 path 数据）。
 *
 * claude / codex / opencode 的单色路径取自 simple-icons（CC0）；
 * pi 为 4×4 三色像素标（coral / blue / yellow）。品牌色与芯片底色是标识色，
 * 不随主题切换，也不承载文字。
 */
interface BrandGlyph {
  viewBox: string;
  color: string;
  chipBg: string;
  paths: { d: string; fill?: string; rule?: string }[];
}

const BRAND_GLYPHS: Record<string, BrandGlyph> = {
  claude: {
    viewBox: "0 0 24 24",
    color: "#d97757",
    chipBg: "rgba(217, 119, 87, 0.16)",
    paths: [
      {
        d: "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z",
      },
    ],
  },
  codex: {
    viewBox: "0 0 24 24",
    color: "#63a8f8",
    chipBg: "rgba(99, 168, 248, 0.16)",
    paths: [
      {
        d: "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z",
      },
    ],
  },
  opencode: {
    viewBox: "0 0 24 24",
    color: "#fab283",
    chipBg: "rgba(250, 178, 131, 0.16)",
    paths: [{ d: "M22 24H2V0h20zM17 4.8H7v14.4h10z" }],
  },
  pi: {
    viewBox: "0 0 4 4",
    color: "#e48a7a",
    chipBg: "rgba(245, 158, 11, 0.16)",
    paths: [
      { d: "M0 0H3V2H2V1H0Z", fill: "#e48a7a" },
      { d: "M0 1H1V4H0Z M1 2H2V3H1Z", fill: "#4f8eb3" },
      { d: "M3 2H4V4H3Z", fill: "#eab55d" },
    ],
  },
};

export function agentBrandGlyph(id: string): BrandGlyph | null {
  return BRAND_GLYPHS[id] ?? null;
}

/** 将品牌标序列化为 NSH Image 可用的 SVG data URI；未登记 id 返回 null。 */
export function agentIconSrc(id: string): string | null {
  const glyph = agentBrandGlyph(id);
  if (!glyph) return null;
  const paths = glyph.paths
    .map((p) => `<path d="${p.d}" fill="${p.fill ?? glyph.color}"${p.rule ? ` fill-rule="${p.rule}"` : ""}/>`)
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${glyph.viewBox}">${paths}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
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