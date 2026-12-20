/**
 * 桌面端语音共享载荷解析
 *
 * 二维码原文形如 `wasmnest://speech-remote/v2/<base64url(JSON)>`。v2 同时支持
 * OpenAI 兼容与讯飞实时语音转写，v1 旧载荷只含 OpenAI 兼容配置。解析层只认
 * 语音服务自己的载荷，其它码交给扫码面板继续扫；字段口径与移动端设置一致。
 * 凭据只在内存中解析，不写日志、不落草稿。
 */
import { LANGUAGES, MAX_CONTEXT_PROMPT_CHARS, endpointProblem, validateApiKey } from './validation'

/** 分享链接前缀（版本在路径中） */
export const SPEECH_SHARE_PREFIX_V2 = 'wasmnest://speech-remote/v2/'
/** v1 分享链接前缀（历史版本） */
export const SPEECH_SHARE_PREFIX_V1 = 'wasmnest://speech-remote/v1/'
/** 当前分享链接前缀 */
export const SPEECH_SHARE_PREFIX = SPEECH_SHARE_PREFIX_V2

/** 只认语音服务自己的载荷前缀（用于区分「不是本应用的码」与「版本不支持」） */
export const SPEECH_SHARE_ORIGIN = 'wasmnest://speech-remote/'

/** 当前载荷版本 */
export const SPEECH_SHARE_VERSION = 2

/** 解析后的远端配置 */
export interface SpeechRemoteShare {
  provider: 'openai-compatible' | 'xfyun-rtasr'
  endpoint: string
  adapter: 'openai-compatible' | 'custom'
  model: string
  language: string
  contextPrompt: string
  apiKey: string
  appId: string
  allowInsecure: boolean
  generatedAt: number
}

/** 解析失败分类 */
export type ShareParseReason = 'not-speech-share' | 'unsupported-version' | 'malformed' | 'invalid'

/** 解析结果 */
export type ShareParseResult =
  { ok: true; share: SpeechRemoteShare } | { ok: false; reason: ShareParseReason }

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

function validLanguage(value: string): boolean {
  return LANGUAGES.includes(value as (typeof LANGUAGES)[number])
}

function xfyunEndpointProblem(endpoint: string): string | null {
  const value = endpoint.trim()
  if (value === '') return 'validation.endpointRequired'
  if (!/^ws:\/\//i.test(value)) return 'validation.xfyunEndpointScheme'
  const rest = value.slice('ws://'.length)
  const authority = rest.split(/[/?#]/)[0]
  if (authority === '' || authority.includes('@')) return 'validation.endpointInvalid'
  return null
}

function parsePayload(text: string, version: 1 | 2): ShareParseResult {
  const value = JSON.parse(text) as unknown
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: 'malformed' }
  }
  const payload = value as Record<string, unknown>
  if (payload.v !== version) {
    return { ok: false, reason: 'unsupported-version' }
  }
  const provider = stringField(payload.provider)
  if (version === 1) {
    if (provider !== 'openai-compatible') return { ok: false, reason: 'invalid' }
  } else if (provider !== 'openai-compatible' && provider !== 'xfyun-rtasr') {
    return { ok: false, reason: 'invalid' }
  }
  const adapter = stringField(payload.adapter)
  if (adapter !== 'openai-compatible' && adapter !== 'custom') {
    return { ok: false, reason: 'invalid' }
  }
  const endpoint = stringField(payload.endpoint)?.trim() ?? ''
  const model = stringField(payload.model)?.trim() ?? ''
  if (!endpoint || !model) {
    return { ok: false, reason: 'invalid' }
  }
  const language = stringField(payload.language)?.trim().toLowerCase() ?? 'auto'
  if (!validLanguage(language)) {
    return { ok: false, reason: 'invalid' }
  }
  const contextPrompt = stringField(payload.contextPrompt)?.trim() ?? ''
  if (contextPrompt.length > MAX_CONTEXT_PROMPT_CHARS) {
    return { ok: false, reason: 'invalid' }
  }
  const apiKey = stringField(payload.apiKey)?.trim() ?? ''
  if (validateApiKey(apiKey)) {
    return { ok: false, reason: 'invalid' }
  }
  const appId = stringField(payload.appId)?.trim() ?? ''
  const allowInsecure = payload.allowInsecure === true
  if (provider === 'xfyun-rtasr') {
    if (version < 2) return { ok: false, reason: 'invalid' }
    if (xfyunEndpointProblem(endpoint)) return { ok: false, reason: 'invalid' }
    if (appId !== '' && appId.length !== 8) return { ok: false, reason: 'invalid' }
    if (apiKey !== '' && apiKey.length !== 32) return { ok: false, reason: 'invalid' }
  } else {
    if (endpointProblem(endpoint, allowInsecure)) {
      return { ok: false, reason: 'invalid' }
    }
  }
  const generatedAt =
    typeof payload.generatedAt === 'number' && Number.isFinite(payload.generatedAt)
      ? payload.generatedAt
      : 0
  return {
    ok: true,
    share: {
      provider,
      endpoint,
      adapter,
      model,
      language,
      contextPrompt,
      apiKey,
      appId,
      allowInsecure,
      generatedAt,
    },
  }
}

/**
 * 解析扫码原文。
 *
 * 非本应用的二维码返回 `not-speech-share`，调用方应继续扫描；本应用但版本或
 * 字段不合法的载荷显性失败，绝不按默认值导入。
 */
export function parseSpeechShare(text: string): ShareParseResult {
  const raw = text.trim()
  if (!raw.startsWith(SPEECH_SHARE_ORIGIN)) {
    return { ok: false, reason: 'not-speech-share' }
  }
  const version: 0 | 1 | 2 = raw.startsWith(SPEECH_SHARE_PREFIX_V2)
    ? 2
    : raw.startsWith(SPEECH_SHARE_PREFIX_V1)
      ? 1
      : 0
  if (version === 0) {
    return { ok: false, reason: 'unsupported-version' }
  }
  const prefix = version === 2 ? SPEECH_SHARE_PREFIX_V2 : SPEECH_SHARE_PREFIX_V1
  const decoded = decodeBase64Url(raw.slice(prefix.length))
  if (decoded === null) {
    return { ok: false, reason: 'malformed' }
  }
  try {
    return parsePayload(decoded, version)
  } catch {
    return { ok: false, reason: 'malformed' }
  }
}
