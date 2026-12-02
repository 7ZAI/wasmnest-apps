/**
 * 供应商配置分享载荷（桌面端 → 移动端）
 *
 * 二维码原文形如 `wasmnest://assistant-provider/v1/<base64url(JSON)>`。
 * 载荷只包含一个供应商（桌面端当前默认供应商）及其 API Key；API Key 只用于
 * 扫码导入，不写日志、不落草稿，也不出现在任何展示摘要里。
 */
import type { ProviderApiStyle, ProviderRecord } from './types'

/** 分享链接前缀（版本号在路径里，载荷里另带 `v` 用于二次校验） */
export const ASSISTANT_SHARE_PREFIX = 'wasmnest://assistant-provider/v1/'

/** 只认本应用的载荷前缀（用于区分「不是本应用的码」与「版本不支持」） */
export const ASSISTANT_SHARE_ORIGIN = 'wasmnest://assistant-provider/'

/** 载荷版本 */
export const ASSISTANT_SHARE_VERSION = 1

/** API Key 最大字符数（防止异常载荷撑爆界面 / 存储） */
export const SHARE_API_KEY_MAX_CHARS = 4096

/** 供应商字段长度上限（与本地表单的最基本约束一致，防止异常载荷写爆存储） */
const PROVIDER_NAME_MAX_CHARS = 100
const PROVIDER_URL_MAX_CHARS = 2048
const PROVIDER_MODEL_MAX_CHARS = 200

/** 供应商 id 只允许安全字符：id 会进入本地库的默认标记更新路径 */
const PROVIDER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** 载荷内的供应商字段（不含默认标记：导入后即在移动端生效为默认供应商） */
export interface SharedProviderConfig {
  id: string
  name: string
  apiStyle: ProviderApiStyle
  baseUrl: string
  model: string
}

/** 解析后的分享载荷 */
export interface AssistantProviderShare {
  provider: SharedProviderConfig
  apiKey: string
  generatedAt: number
}

/** 解析失败分类 */
export type ProviderShareParseReason =
  'not-assistant-share' | 'unsupported-version' | 'malformed' | 'invalid'

/** 解析结果 */
export type ProviderShareParseResult =
  { ok: true; share: AssistantProviderShare } | { ok: false; reason: ProviderShareParseReason }

const API_STYLES: ProviderApiStyle[] = ['openai-compatible', 'anthropic', 'gemini']

export function isProviderApiStyle(value: unknown): value is ProviderApiStyle {
  return typeof value === 'string' && API_STYLES.includes(value as ProviderApiStyle)
}

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeBase64Url(input: string): string | null {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  try {
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function stringField(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function hasControlChars(value: string): boolean {
  return Array.from(value).some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.host.length > 0
  } catch {
    return false
  }
}

/**
 * 构建分享载荷。
 *
 * 供应商字段不完整或 API Key 含控制字符时显性抛错，不生成半截配置。
 */
export function encodeProviderShare(
  provider: ProviderRecord,
  apiKey: string,
  generatedAt = Date.now(),
): string {
  const normalized = normalizeProvider(provider)
  const key = apiKey.trim()
  if (key.length > SHARE_API_KEY_MAX_CHARS || hasControlChars(key)) {
    throw new Error('provider share api key is invalid')
  }
  const payload: AssistantProviderShare = {
    provider: normalized,
    apiKey: key,
    generatedAt,
  }
  return `${ASSISTANT_SHARE_PREFIX}${encodeBase64Url(JSON.stringify({ v: ASSISTANT_SHARE_VERSION, ...payload }))}`
}

function normalizeProvider(provider: ProviderRecord): SharedProviderConfig {
  const id = provider.id.trim()
  if (!PROVIDER_ID_PATTERN.test(id)) throw new Error('provider share id is invalid')
  const name = provider.name.trim()
  if (!name || name.length > PROVIDER_NAME_MAX_CHARS)
    throw new Error('provider share name is invalid')
  if (!isProviderApiStyle(provider.apiStyle)) {
    throw new Error(`provider share api style is unsupported: ${String(provider.apiStyle)}`)
  }
  const baseUrl = provider.baseUrl.trim()
  if (!baseUrl || baseUrl.length > PROVIDER_URL_MAX_CHARS || !isHttpUrl(baseUrl)) {
    throw new Error('provider share base url must be an http(s) url')
  }
  const model = provider.model.trim()
  if (!model || model.length > PROVIDER_MODEL_MAX_CHARS)
    throw new Error('provider share model is invalid')
  return { id, name, apiStyle: provider.apiStyle, baseUrl, model }
}

function parsePayload(text: string): ProviderShareParseResult {
  const value = JSON.parse(text) as unknown
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: 'malformed' }
  }
  const payload = value as Record<string, unknown>
  if (payload.v !== ASSISTANT_SHARE_VERSION) {
    return { ok: false, reason: 'unsupported-version' }
  }
  const rawProvider = payload.provider
  if (!rawProvider || typeof rawProvider !== 'object' || Array.isArray(rawProvider)) {
    return { ok: false, reason: 'invalid' }
  }
  const p = rawProvider as Record<string, unknown>
  const id = stringField(p.id)?.trim() ?? ''
  const name = stringField(p.name)?.trim() ?? ''
  const apiStyle = p.apiStyle
  const baseUrl = stringField(p.baseUrl)?.trim() ?? ''
  const model = stringField(p.model)?.trim() ?? ''
  if (
    !PROVIDER_ID_PATTERN.test(id) ||
    !name ||
    name.length > PROVIDER_NAME_MAX_CHARS ||
    !isProviderApiStyle(apiStyle) ||
    !model ||
    model.length > PROVIDER_MODEL_MAX_CHARS ||
    baseUrl.length > PROVIDER_URL_MAX_CHARS ||
    !isHttpUrl(baseUrl)
  ) {
    return { ok: false, reason: 'invalid' }
  }
  const apiKey = stringField(payload.apiKey)?.trim() ?? ''
  if (apiKey.length > SHARE_API_KEY_MAX_CHARS || hasControlChars(apiKey)) {
    return { ok: false, reason: 'invalid' }
  }
  const generatedAt =
    typeof payload.generatedAt === 'number' && Number.isFinite(payload.generatedAt)
      ? payload.generatedAt
      : 0
  return {
    ok: true,
    share: {
      provider: { id, name, apiStyle: apiStyle as ProviderApiStyle, baseUrl, model },
      apiKey,
      generatedAt,
    },
  }
}

/**
 * 解析扫码原文。
 *
 * 非本应用的二维码返回 `not-assistant-share`，调用方应继续扫描；本应用但版本或
 * 字段不合法的载荷显性失败，绝不按默认值导入。
 */
export function parseProviderShare(text: string): ProviderShareParseResult {
  const raw = text.trim()
  if (!raw.startsWith(ASSISTANT_SHARE_ORIGIN)) {
    return { ok: false, reason: 'not-assistant-share' }
  }
  if (!raw.startsWith(ASSISTANT_SHARE_PREFIX)) {
    return { ok: false, reason: 'unsupported-version' }
  }
  const decoded = decodeBase64Url(raw.slice(ASSISTANT_SHARE_PREFIX.length))
  if (decoded === null) {
    return { ok: false, reason: 'malformed' }
  }
  try {
    return parsePayload(decoded)
  } catch {
    return { ok: false, reason: 'malformed' }
  }
}
