/**
 * 设置表单的前端预校验
 *
 * 规则与后端一致：启用远端时端点与模型必填；https 必选，http 只允许回环 /
 * 私有网段并要求显式确认。这里只做用户体验校验，最终以后端校验为准。
 */

/** 后端接受的适配器 */
export const ADAPTERS = ['openai-compatible', 'custom'] as const
/** 语言选项 */
export const LANGUAGES = ['auto', 'zh', 'en'] as const
/** 上下文提示上限（字符） */
export const MAX_CONTEXT_PROMPT_CHARS = 4096
/** API Key 长度边界（字符） */
export const MIN_API_KEY_CHARS = 8
export const MAX_API_KEY_CHARS = 512

/** 表单字段 */
export type DraftField = 'endpoint' | 'model' | 'language' | 'contextPrompt' | 'apiKey' | 'adapter'

/** 一条校验问题（key = i18n 文案键） */
export interface DraftIssue {
  field: DraftField
  key: string
}

/** 表单草稿 */
export interface SpeechDraft {
  enabled: boolean
  adapter: string
  endpoint: string
  model: string
  language: string
  contextPrompt: string
  allowInsecure: boolean
}

/** 校验表单（不含 API Key，API Key 由单独的输入框校验） */
export function validateDraft(draft: SpeechDraft): DraftIssue[] {
  const issues: DraftIssue[] = []
  if (!ADAPTERS.includes(draft.adapter as (typeof ADAPTERS)[number])) {
    issues.push({ field: 'adapter', key: 'validation.adapterInvalid' })
  }
  const endpoint = draft.endpoint.trim()
  if (draft.enabled && endpoint === '') {
    issues.push({ field: 'endpoint', key: 'validation.endpointRequired' })
  } else if (endpoint !== '') {
    const problem = endpointProblem(endpoint, draft.allowInsecure)
    if (problem) issues.push({ field: 'endpoint', key: problem })
  }
  if (draft.enabled && draft.model.trim() === '') {
    issues.push({ field: 'model', key: 'validation.modelRequired' })
  }
  if (!LANGUAGES.includes(draft.language as (typeof LANGUAGES)[number])) {
    issues.push({ field: 'language', key: 'validation.languageInvalid' })
  }
  if (draft.contextPrompt.trim().length > MAX_CONTEXT_PROMPT_CHARS) {
    issues.push({ field: 'contextPrompt', key: 'validation.promptTooLong' })
  }
  return issues
}

/** 是否包含控制字符（不含正则，避免无意义的控制字符匹配告警） */
function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** 校验 API Key；空串表示不改，返回 `null` */
export function validateApiKey(value: string): string | null {
  if (value === '') return null
  const trimmed = value.trim()
  const chars = [...trimmed].length
  if (chars < MIN_API_KEY_CHARS || chars > MAX_API_KEY_CHARS || hasControlChar(trimmed)) {
    return 'validation.apiKeyInvalid'
  }
  return null
}

/** 端点校验；返回 i18n 文案键或 `null` */
export function endpointProblem(endpoint: string, allowInsecure: boolean): string | null {
  const value = endpoint.trim()
  if (value === '') return 'validation.endpointRequired'
  if (hasControlChar(value)) return 'validation.endpointInvalid'
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(value)?.[1]?.toLowerCase()
  if (!scheme) return 'validation.endpointInvalid'
  if (scheme !== 'https' && scheme !== 'http') return 'validation.endpointScheme'
  const rest = value.slice(value.indexOf('://') + 3)
  const authority = rest.split(/[/?#]/)[0]
  if (authority === '' || authority.includes('@')) return 'validation.endpointInvalid'
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'validation.endpointInvalid'
  }
  if (!url.hostname) return 'validation.endpointInvalid'
  if (url.username || url.password) return 'validation.endpointInvalid'
  if (scheme === 'https') return null
  if (!isPrivateHost(url.hostname)) return 'validation.endpointScheme'
  if (!allowInsecure) return 'validation.insecureRequired'
  return null
}

/** 回环与私有网段判断（与后端同口径） */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[/, '').replace(/\]$/, '').toLowerCase()
  if (host === 'localhost' || host === '::1') return true
  const parts = host.split('.')
  if (parts.length !== 4) return false
  const octets = parts.map((part) => Number(part))
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return false
  }
  const [first, second] = octets
  return (
    first === 127 ||
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  )
}
