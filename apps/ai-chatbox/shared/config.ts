/**
 * 供应商配置 / 应用配置归一化（纯函数）
 *
 * storage 里的旧数据可能缺项、类型不符或沿用旧枚举，读取侧必须逐字段归一化；
 * 非法值一律回退默认值，避免坏数据流入请求构建。
 */
import {
  CODE_FONT_SIZE_MAX,
  CODE_FONT_SIZE_MIN,
  CODE_LINE_HEIGHT_MAX,
  CODE_LINE_HEIGHT_MIN,
  DEFAULT_CODE_LINE_HEIGHT,
  DEFAULT_PLUGIN_CONFIG,
  RATE_LIMIT_INITIAL_DELAY_MS_MAX,
  RATE_LIMIT_INITIAL_DELAY_MS_MIN,
  RATE_LIMIT_MAX_DELAY_MS_MAX,
  RATE_LIMIT_MAX_DELAY_MS_MIN,
  RATE_LIMIT_MAX_RETRIES_MAX,
  RATE_LIMIT_MAX_RETRIES_MIN,
  generateId,
  type ApiProvider,
  type ApiStyle,
  type CodeTheme,
  type PluginConfig,
  type ReasoningEffort,
  type ThinkingMode,
} from "./types";

const THINKING_MODES: ThinkingMode[] = ["default", "enabled", "disabled"];
const REASONING_EFFORTS: ReasoningEffort[] = ["low", "high", "max"];
const CODE_THEMES: CodeTheme[] = ["auto", "light", "dark", "github-light", "github-dark", "dracula"];

/** 旧版行距枚举 → 数字（历史数据平滑迁移） */
const LEGACY_LINE_HEIGHTS: Record<string, number> = {
  compact: 1.35,
  normal: 1.6,
  relaxed: 1.8,
};

function normalizeEnum<T extends string>(
  value: unknown,
  whitelist: readonly T[],
  fallback: T,
): T {
  return whitelist.includes(value as T) ? (value as T) : fallback;
}

function normalizeInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(Math.max(value, min), max));
}

function normalizeFontSize(value: unknown): number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= CODE_FONT_SIZE_MIN &&
    value <= CODE_FONT_SIZE_MAX
    ? value
    : DEFAULT_PLUGIN_CONFIG.codeFontSize;
}

function normalizeLineHeight(value: unknown): number {
  if (typeof value === "string") {
    const mapped = LEGACY_LINE_HEIGHTS[value];
    return mapped !== undefined ? mapped : DEFAULT_CODE_LINE_HEIGHT;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return (
      Math.round(Math.min(Math.max(value, CODE_LINE_HEIGHT_MIN), CODE_LINE_HEIGHT_MAX) * 10) / 10
    );
  }
  return DEFAULT_CODE_LINE_HEIGHT;
}

/** 合并默认值并归一化插件级配置；非对象 / 缺项均回退默认 */
export function normalizePluginConfig(raw: unknown): PluginConfig {
  const saved = raw && typeof raw === "object" ? (raw as Partial<PluginConfig>) : {};
  return {
    thinkingMode: normalizeEnum(
      saved.thinkingMode,
      THINKING_MODES,
      DEFAULT_PLUGIN_CONFIG.thinkingMode,
    ),
    reasoningEffort: normalizeEnum(
      saved.reasoningEffort,
      REASONING_EFFORTS,
      DEFAULT_PLUGIN_CONFIG.reasoningEffort,
    ),
    showReasoning:
      typeof saved.showReasoning === "boolean"
        ? saved.showReasoning
        : DEFAULT_PLUGIN_CONFIG.showReasoning,
    codeLineHeight: normalizeLineHeight(saved.codeLineHeight),
    codeFontSize: normalizeFontSize(saved.codeFontSize),
    codeTheme: normalizeEnum(saved.codeTheme, CODE_THEMES, DEFAULT_PLUGIN_CONFIG.codeTheme),
    rateLimitMaxRetries: normalizeInt(
      saved.rateLimitMaxRetries,
      RATE_LIMIT_MAX_RETRIES_MIN,
      RATE_LIMIT_MAX_RETRIES_MAX,
      DEFAULT_PLUGIN_CONFIG.rateLimitMaxRetries,
    ),
    rateLimitInitialDelayMs: normalizeInt(
      saved.rateLimitInitialDelayMs,
      RATE_LIMIT_INITIAL_DELAY_MS_MIN,
      RATE_LIMIT_INITIAL_DELAY_MS_MAX,
      DEFAULT_PLUGIN_CONFIG.rateLimitInitialDelayMs,
    ),
    rateLimitMaxDelayMs: normalizeInt(
      saved.rateLimitMaxDelayMs,
      RATE_LIMIT_MAX_DELAY_MS_MIN,
      RATE_LIMIT_MAX_DELAY_MS_MAX,
      DEFAULT_PLUGIN_CONFIG.rateLimitMaxDelayMs,
    ),
  };
}

/** 旧数据 apiFormat 键映射到 apiStyle；缺失 / 未知按 openai */
export function normalizeApiStyle(raw: unknown, legacyFormat?: unknown): ApiStyle {
  const value = raw ?? legacyFormat;
  return value === "anthropic" || value === "gemini" || value === "custom" ? value : "openai";
}

export function normalizeProvider(p: Partial<ApiProvider> & { apiFormat?: unknown }): ApiProvider {
  const models = Array.isArray(p.models)
    ? p.models.filter((m): m is string => typeof m === "string")
    : [];
  const activeModel =
    typeof p.activeModel === "string" && p.activeModel
      ? p.activeModel
      : (models[0] ?? "");
  return {
    id: typeof p.id === "string" && p.id ? p.id : generateId(),
    name: typeof p.name === "string" && p.name ? p.name : "Unnamed",
    apiKey: typeof p.apiKey === "string" ? p.apiKey : "",
    baseUrl: typeof p.baseUrl === "string" ? p.baseUrl : "",
    apiStyle: normalizeApiStyle(p.apiStyle, p.apiFormat),
    models,
    activeModel,
    presetId: typeof p.presetId === "string" ? p.presetId : undefined,
  };
}

const MODEL_KEY_SEP = "::";

/** 跨供应商模型选择键 `${providerId}::${model}` */
export function modelKey(providerId: string, model: string): string {
  return providerId + MODEL_KEY_SEP + model;
}

export function parseModelKey(key: string): { providerId: string; model: string } | null {
  const idx = key.indexOf(MODEL_KEY_SEP);
  if (idx <= 0 || idx + MODEL_KEY_SEP.length >= key.length) return null;
  return {
    providerId: key.slice(0, idx),
    model: key.slice(idx + MODEL_KEY_SEP.length),
  };
}

/** 从 storage 读到的供应商列表（旧版本可能存 JSON 字符串） */
export function parseStoredProviders(raw: unknown): ApiProvider[] {
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is Partial<ApiProvider> => !!item && typeof item === "object")
    .map(normalizeProvider);
}

/** 代码块字号与行距（TextView 的 codeBlockCode 样式消费；行距 = 字号 × 倍数） */
export function codeBlockTextStyle(
  config: Pick<PluginConfig, "codeFontSize" | "codeLineHeight">,
): { fontSize: number; lineHeight: number } {
  return {
    fontSize: config.codeFontSize,
    lineHeight: Math.round(config.codeFontSize * config.codeLineHeight),
  };
}
