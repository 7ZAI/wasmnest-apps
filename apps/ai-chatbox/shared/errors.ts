/**
 * 错误解析与文案映射（纯函数）
 *
 * 后端命令错误可能是带 `{code, request_id, params}` 的宿主信封，也可能是普通
 * Error / 字符串。分类只用来判断可提示场景；界面永远只显示本地化文案，不直接
 * 输出技术详情或信封 JSON。
 */
import { parseHostError } from "../../../shared/nsh-sdk/index";

export type KnownErrorKey =
  | "pleaseConfigure"
  | "apiKeyRequired"
  | "baseUrlInvalid"
  | "contextLimitExceeded"
  | "authRevoked"
  | "rateLimitExhausted"
  | "rateLimitAborted"
  | "requestFailed"
  | "storageFailed";

const KNOWN_ERROR_KEYS: ReadonlySet<string> = new Set<string>([
  "pleaseConfigure",
  "apiKeyRequired",
  "baseUrlInvalid",
  "contextLimitExceeded",
  "authRevoked",
  "rateLimitExhausted",
  "rateLimitAborted",
  "requestFailed",
  "storageFailed",
]);

export function isKnownErrorKey(value: string): value is KnownErrorKey {
  return KNOWN_ERROR_KEYS.has(value);
}

export type ErrorClass = "contextLimitExceeded" | "authRevoked";

export function classifyError(message: string): ErrorClass | null {
  const m = message.toLowerCase();
  if (/context.*length|maximum context|token.*(limit|exceeded)|context_length/i.test(m)) {
    return "contextLimitExceeded";
  }
  if (/permission|authorization|access denied|not authorized/i.test(m)) {
    return "authRevoked";
  }
  return null;
}

/** 提取错误里的可读技术文本（仅用于分类与日志，不直接进 UI 主文案） */
export function rawErrorText(error: unknown): string {
  if (error instanceof Error) {
    const parsed = parseHostError(error);
    // 宿主信封的 message 可能是 JSON：尽量把 params 里的原因拼回可分类文本
    const parts: string[] = [];
    if (parsed.code) parts.push(parsed.code);
    if (parsed.params) {
      for (const key of ["message", "detail", "reason", "upstream_code", "name"]) {
        const value = parsed.params[key];
        if (typeof value === "string" && value) parts.push(value);
      }
    }
    if (parts.length === 0) parts.push(error.message);
    return parts.join(" ");
  }
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error ?? "");
  } catch {
    return String(error ?? "");
  }
}

/** 从错误文本解析 HTTP 状态码（流式非 2xx 文本形如 "API error 429: ..."） */
export function parseErrorStatus(message: string): number | null {
  const m = /API error (\d{3}):/.exec(message);
  return m ? Number(m[1]) : null;
}

/** 限流判定：429 / 503 / 529，或错误文本明确提及 rate limit */
export function isRateLimitError(message: string): boolean {
  const status = parseErrorStatus(message);
  if (status === 429 || status === 503 || status === 529) return true;
  return /rate.?limit|too many requests/i.test(message);
}

/**
 * 解析 lastError → 界面文案。
 *
 * lastError 可能是短 i18n key（如 `apiKeyRequired`）或原始错误文本。已知 key 直接
 * 翻译；原始文本先做固定分类，仍未命中则落通用兜底 `requestFailed`。
 */
export function errorDisplayText(
  t: (key: string, params?: Record<string, unknown>) => string,
  lastError: string,
): string {
  if (!lastError) return "";
  if (isKnownErrorKey(lastError)) return t(lastError);
  const classified = classifyError(lastError);
  if (classified) return t(classified);
  return t("requestFailed");
}

/** 把失败转成 lastError 值：可分类场景存短 key，其余存原始文本（界面仍落兜底） */
export function lastErrorFrom(error: unknown): string {
  const text = rawErrorText(error);
  return classifyError(text) ?? text;
}
