/**
 * 表单校验与视图派生纯函数（可单测）。
 *
 * 判据与后端 `commands` / `quota` 模块保持一致；前端校验只为即时反馈，
 * 服务端仍会再校验一次。所有函数不依赖宿主，便于无头测试直接覆盖。
 */
import {
  DEFAULT_QUOTA_SETTINGS,
  QUOTA_FIELD_RANGES,
  type QuotaField,
  type QuotaSettings,
} from './types'
import { clampWeight } from './format'

export interface SourceDraft {
  id?: string
  name: string
  kind: string
  url: string
  circleId?: string | null
  weight: number
  enabled?: boolean
  authId?: string | null
}

export interface CircleDraft {
  id?: string
  name: string
  weight: number
}

export interface CredentialDraft {
  id?: string
  kind: string
  label: string
  cookie?: string
  bearer?: string
  csrfToken?: string
}

export interface ValidationFailure {
  /** i18n key（不带命名空间前缀）。 */
  key: string
  params?: Record<string, unknown>
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: ValidationFailure }

export function looksLikeUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim())
}

/** 归一化 URL 用于重复判定（去掉末尾斜杠）。 */
export function normalizeUrlForCompare(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

/** 校验并生成源提交草稿。 */
export function validateSourceDraft(
  draft: SourceDraft,
  existingUrls: string[],
  needsCredential: boolean,
): ValidationResult<SourceDraft> {
  const name = draft.name.trim()
  const url = draft.url.trim()
  if (!name) return { ok: false, error: { key: 'news.settings.sourceForm.nameRequired' } }
  if (!url) return { ok: false, error: { key: 'news.settings.sourceForm.urlRequired' } }
  if (!looksLikeUrl(url)) {
    return { ok: false, error: { key: 'news.settings.sourceForm.invalidUrl' } }
  }
  const normalized = normalizeUrlForCompare(url)
  const duplicate = existingUrls.some(
    (existing) =>
      normalizeUrlForCompare(existing) === normalized && existing !== draft.url,
  )
  if (duplicate) {
    return { ok: false, error: { key: 'news.settings.sourceForm.duplicateUrl' } }
  }
  if (needsCredential && !draft.authId) {
    return { ok: false, error: { key: 'news.settings.sourceForm.authRequired' } }
  }
  return {
    ok: true,
    value: {
      id: draft.id,
      name,
      kind: draft.kind,
      url,
      circleId: draft.circleId || null,
      weight: clampWeight(Number(draft.weight)),
      enabled: draft.enabled ?? true,
      authId: draft.authId || null,
    },
  }
}

/** 校验并生成圈子提交草稿。 */
export function validateCircleDraft(
  draft: CircleDraft,
  existingNames: string[],
  initialName: string,
): ValidationResult<CircleDraft> {
  const name = draft.name.trim()
  if (!name) return { ok: false, error: { key: 'news.settings.circles.nameRequired' } }
  const duplicate = existingNames.some(
    (existing) => existing.toLowerCase() === name.toLowerCase() && existing !== initialName,
  )
  if (duplicate) return { ok: false, error: { key: 'news.settings.circles.duplicate' } }
  return {
    ok: true,
    value: { id: draft.id, name, weight: clampWeight(Number(draft.weight)) },
  }
}

const COOKIE_ONLY_KINDS = ['weibo', 'douyin', 'xiaohongshu', 'youtube']

/** 校验凭据表单（Cookie / Bearer 至少一项；部分平台只认 Cookie）。 */
export function validateCredentialDraft(
  draft: CredentialDraft,
): ValidationResult<CredentialDraft> {
  const label = draft.label.trim()
  if (!label) return { ok: false, error: { key: 'news.settings.sourceForm.nameRequired' } }
  const cookie = draft.cookie?.trim() ?? ''
  const bearer = draft.bearer?.trim() ?? ''
  if (!cookie && !bearer) {
    return { ok: false, error: { key: 'news.settings.credentials.secretRequired' } }
  }
  if (COOKIE_ONLY_KINDS.includes(draft.kind) && !cookie) {
    return { ok: false, error: { key: 'news.settings.credentials.cookieRequired' } }
  }
  return {
    ok: true,
    value: {
      id: draft.id,
      kind: draft.kind,
      label,
      cookie: draft.cookie ?? '',
      bearer: draft.bearer ?? '',
      csrfToken: draft.csrfToken ?? '',
    },
  }
}

/** 配额草稿读取：把输入值截断为整数（与旧表单一致）。 */
export function readQuotaDraft(draft: QuotaSettings): QuotaSettings {
  return {
    ingestDailyLimit: Math.trunc(Number(draft.ingestDailyLimit)),
    todayTotalLimit: Math.trunc(Number(draft.todayTotalLimit)),
    perCircleLimit: Math.trunc(Number(draft.perCircleLimit)),
    perSourceLimit: Math.trunc(Number(draft.perSourceLimit)),
  }
}

/** 校验配额；返回第一个越界字段。 */
export function validateQuota(quota: QuotaSettings): ValidationResult<QuotaSettings> {
  const fields = Object.keys(QUOTA_FIELD_RANGES) as QuotaField[]
  for (const field of fields) {
    const { min, max } = QUOTA_FIELD_RANGES[field]
    const value = quota[field]
    if (!Number.isInteger(value) || value < min || value > max) {
      return {
        ok: false,
        error: { key: 'news.settings.quota.invalid', params: { field, min, max } },
      }
    }
  }
  return { ok: true, value: quota }
}

/** 合并后端配额设置（缺字段回落到默认值）。 */
export function normalizeQuota(quota: QuotaSettings | undefined | null): QuotaSettings {
  return { ...DEFAULT_QUOTA_SETTINGS, ...(quota ?? {}) }
}

/** 自动抓取间隔标签：< 60 分钟用分钟档，其余按小时。 */
export function refreshIntervalLabel(minutes: number): { key: string; params: Record<string, number> } {
  return minutes < 60
    ? { key: 'news.settings.refresh.minutes', params: { count: minutes } }
    : { key: 'news.settings.refresh.hours', params: { hours: minutes / 60 } }
}

/** 列表上「当前标题」的判定（今日 / 未分组 / 圈子）。 */
export function currentFeedTitle(
  saved: boolean,
  circleId: string | null,
  circles: Array<{ id: string; name: string }>,
  ungroupedId: string,
  t: (key: string) => string,
): string {
  if (saved) return t('news.view.saved')
  if (!circleId) return t('news.view.today')
  if (circleId === ungroupedId) return t('news.view.ungrouped')
  return circles.find((circle) => circle.id === circleId)?.name ?? t('news.view.today')
}