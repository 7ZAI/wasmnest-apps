/**
 * News 表单校验与 URL 归一化（纯函数；与 Rust 侧校验同一判据的不同实现，
 * 前端只为即时反馈）。
 */
import {
  DEFAULT_QUOTA_SETTINGS,
  EXPERIMENTAL_KINDS,
  QUOTA_FIELD_RANGES,
  type QuotaField,
  type QuotaSettings,
} from "./types";

/** http(s) 完整地址（与旧 SourceForm.vue 的 looksLikeUrl 一致）。 */
export function looksLikeUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

/** URL 用于重复判定：去首尾空白与末尾斜杠。 */
export function normalizeUrlForCompare(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export interface SourceDraftLike {
  id?: string;
  name: string;
  kind: string;
  url: string;
  authId?: string | null;
}

/** 返回 i18n key；null 表示通过。`originalUrl` = 编辑时原本的 URL（排除自身）。 */
export function validateSourceForm(
  draft: SourceDraftLike,
  existingUrls: string[],
  originalUrl?: string,
): string | null {
  const name = draft.name.trim();
  const url = draft.url.trim();
  if (!name) return "news.settings.sourceForm.nameRequired";
  if (!url) return "news.settings.sourceForm.urlRequired";
  if (!looksLikeUrl(url)) return "news.settings.sourceForm.invalidUrl";
  const normalized = normalizeUrlForCompare(url);
  const duplicate = existingUrls.some(
    (existing) =>
      normalizeUrlForCompare(existing) === normalized &&
      normalizeUrlForCompare(existing) !== normalizeUrlForCompare(originalUrl ?? "\u0000"),
  );
  if (duplicate) return "news.settings.sourceForm.duplicateUrl";
  if ((EXPERIMENTAL_KINDS as readonly string[]).includes(draft.kind) && !draft.authId) {
    return "news.settings.sourceForm.authRequired";
  }
  return null;
}

/** 圈子表单：名称必填、同名拒绝（大小写不敏感，编辑时排除自身）。 */
export function validateCircleForm(
  name: string,
  existingNames: string[],
  originalName?: string,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "news.settings.circles.nameRequired";
  const duplicate = existingNames.some(
    (existing) =>
      existing.toLowerCase() === trimmed.toLowerCase() && existing !== originalName,
  );
  if (duplicate) return "news.settings.circles.duplicate";
  return null;
}

export interface CredentialDraftLike {
  kind: string;
  label: string;
  cookie?: string;
  bearer?: string;
}

const COOKIE_ONLY_KINDS = ["weibo", "douyin", "xiaohongshu", "youtube"];

/** 凭据表单：标签必填、至少 Cookie 或 Bearer、Cookie-only 平台必须有 Cookie。 */
export function validateCredentialForm(draft: CredentialDraftLike): string | null {
  if (!draft.label.trim()) return "news.settings.sourceForm.nameRequired";
  const cookie = draft.cookie?.trim() ?? "";
  const bearer = draft.bearer?.trim() ?? "";
  if (!cookie && !bearer) return "news.settings.credentials.secretRequired";
  if (COOKIE_ONLY_KINDS.includes(draft.kind) && !cookie) {
    return "news.settings.credentials.cookieRequired";
  }
  return null;
}

const QUOTA_FIELD_KEYS: Record<QuotaField, string> = {
  ingestDailyLimit: "news.settings.quota.ingestDaily",
  todayTotalLimit: "news.settings.quota.todayTotal",
  perCircleLimit: "news.settings.quota.perCircle",
  perSourceLimit: "news.settings.quota.perSource",
};

export interface QuotaFieldViolation {
  field: QuotaField;
  labelKey: string;
  min: number;
  max: number;
}

/** 配额草稿校验：非整数或越界返回首个违规字段（界面按字段名给出行内提示）。 */
export function validateQuotaForm(
  draft: Partial<Record<QuotaField, number | null>>,
): QuotaFieldViolation | null {
  for (const field of Object.keys(QUOTA_FIELD_RANGES) as QuotaField[]) {
    const range = QUOTA_FIELD_RANGES[field];
    const value = draft[field];
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      !Number.isInteger(value) ||
      value < range.min ||
      value > range.max
    ) {
      return { field, labelKey: QUOTA_FIELD_KEYS[field], min: range.min, max: range.max };
    }
  }
  return null;
}

/** 设置里的配额缺字段时按默认值补齐（旧后端兼容）。 */
export function quotaFromSettings(settings: { quota?: Partial<QuotaSettings> } | null): QuotaSettings {
  const raw = settings?.quota ?? {};
  return {
    ingestDailyLimit: raw.ingestDailyLimit ?? DEFAULT_QUOTA_SETTINGS.ingestDailyLimit,
    todayTotalLimit: raw.todayTotalLimit ?? DEFAULT_QUOTA_SETTINGS.todayTotalLimit,
    perCircleLimit: raw.perCircleLimit ?? DEFAULT_QUOTA_SETTINGS.perCircleLimit,
    perSourceLimit: raw.perSourceLimit ?? DEFAULT_QUOTA_SETTINGS.perSourceLimit,
  };
}

/** 字节数展示（阅读缓存占用）：B / KiB / MiB。 */
export function bytesLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
