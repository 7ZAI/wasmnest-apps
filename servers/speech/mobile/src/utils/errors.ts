/**
 * 稳定错误分类 → 展示文案键
 *
 * 只做映射，不拼接供应商原始文本；未知分类由调用方决定是否直接显示 message。
 */

/** 与共享核保持一致的稳定分类 */
export const SPEECH_ERROR_KINDS = [
  'audio-too-large',
  'audio-invalid',
  'audio-unsupported-local',
  'no-channel',
  'invalid-settings',
  'provider-not-configured',
  'auth-failed',
  'rate-limited',
  'provider-error',
  'protocol-mismatch',
  'network',
  'internal',
  'local-unavailable-on-mobile',
  'provider-unsupported-on-mobile',
  'egress-denied',
] as const

export type SpeechErrorKind = (typeof SPEECH_ERROR_KINDS)[number]

const KIND_SET = new Set<string>(SPEECH_ERROR_KINDS)

/** 是否为已知分类 */
export function isKnownErrorKind(kind: string): kind is SpeechErrorKind {
  return KIND_SET.has(kind)
}

/** 错误文案键 */
export function errorMessageKey(kind: string): string {
  return `error.kind.${isKnownErrorKind(kind) ? kind : 'internal'}`
}

/** 错误行动提示键 */
export function errorHintKey(kind: string): string {
  return `error.hint.${isKnownErrorKind(kind) ? kind : 'internal'}`
}

/** 展示用错误摘要 */
export interface DisplayError {
  kind: string
  messageKey: string
  hintKey: string
  detail: string | null
}

/** 把命令错误归一为展示结构 */
export function displayError(kind: string, message?: string): DisplayError {
  return {
    kind,
    messageKey: errorMessageKey(kind),
    hintKey: errorHintKey(kind),
    detail: message && message.trim() ? message : null,
  }
}
