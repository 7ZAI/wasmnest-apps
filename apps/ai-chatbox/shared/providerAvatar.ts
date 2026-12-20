/**
 * 供应商头像（数据取色 + 名称首字；不依赖图片资源）
 */
import type { PresetId } from "./types";

const AVATAR_PALETTE = [
  "#4f46e5",
  "#0ea5e9",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#db2777",
  "#0891b2",
];

/** 预设立场色（品牌色，数据颜色而非界面主题色） */
const BRAND_COLOR: Partial<Record<PresetId, string>> = {
  deepseek: "#4D6BFE",
  qwen: "#615CED",
  anthropic: "#D97757",
};

/** 预设显示字母（避免代理对 / 长名称截断后不成词） */
const PRESET_INITIAL: Record<PresetId, string> = {
  deepseek: "D",
  qwen: "Q",
  openai: "O",
  anthropic: "A",
};

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function providerAvatarColor(name: string): string {
  if (!name.trim()) return AVATAR_PALETTE[0];
  return AVATAR_PALETTE[hashString(name.trim()) % AVATAR_PALETTE.length];
}

export function providerInitial(name: string, presetId?: string): string {
  if (presetId && presetId in PRESET_INITIAL) {
    return PRESET_INITIAL[presetId as PresetId];
  }
  return Array.from(name.trim())[0] ?? "?";
}

export function providerAvatarTone(name: string, presetId?: string): string {
  if (presetId && presetId in BRAND_COLOR) {
    return BRAND_COLOR[presetId as PresetId]!;
  }
  return providerAvatarColor(name);
}
