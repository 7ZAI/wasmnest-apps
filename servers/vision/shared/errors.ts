/**
 * 错误分类与可读化。
 *
 * 后端把稳定分类放在错误串前缀（`auth-failed: ...`）或结构化回执
 * （`{ ok: false, error: { kind, message } }`）；NSH 宿主信封丢失技术明细时
 * 用 SDK 的 `describeHostError` 转成可读错误码，不直接拼接原始 JSON envelope。
 */

import { describeHostError, parseHostError } from '../../../shared/nsh-sdk/index'
import type { ErrorPayload, ServiceError } from './types'

const ERROR_KEYS: Record<string, string> = {
  'image-too-large': 'errorImageTooLarge',
  'image-invalid': 'errorImageInvalid',
  'image-read-failed': 'errorImageReadFailed',
  'pick-unavailable': 'errorPickUnavailable',
  'no-channel': 'errorNoChannel',
  'provider-not-configured': 'errorProviderNotConfigured',
  'invalid-settings': 'errorInvalidSettings',
  'auth-failed': 'errorAuthFailed',
  'rate-limited': 'errorRateLimited',
  'provider-error': 'errorProviderError',
  'protocol-mismatch': 'errorProtocolMismatch',
  network: 'errorNetwork',
  'egress-denied': 'errorEgressDenied',
  'local-unavailable-on-mobile': 'errorLocalUnavailable',
  'permission-denied': 'errorPermissionDenied',
  'host-error': 'errorHost',
  'storage-unreadable': 'errorStorageUnreadable',
  'settings-unreadable': 'errorStorageUnreadable',
  'settings-read-failed': 'errorStorageUnreadable',
  internal: 'errorInternal',
}

const HOST_CODE_KINDS: Record<string, string> = {
  ERR_PERMISSION_DENIED: 'permission-denied',
  ERR_ACCESS_DENIED: 'permission-denied',
  ERR_APPROVAL_REQUIRED: 'permission-denied',
  ERR_NOT_FOUND: 'host-error',
  ERR_INVALID_REQUEST: 'host-error',
  ERR_TIMEOUT: 'host-error',
  ERR_UNAVAILABLE: 'host-error',
  ERR_NSH_HOST_ERROR: 'host-error',
}

/** 从 `kind: detail` 串里取稳定分类；不是该形状返回空串 */
export function kindOf(message: string): string {
  const trimmed = message.trim()
  const match = /^([a-z][a-z0-9-]*):/.exec(trimmed)
  return match ? match[1] : ''
}

/** 结构化错误回执判定（未包装的 ServiceError 也算） */
export function isErrorPayload(value: unknown): value is ErrorPayload {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (record.ok !== false) return false
  const error = record.error
  return !!error && typeof error === 'object' && typeof (error as ServiceError).kind === 'string'
}

export function errorFromPayload(payload: ErrorPayload): ServiceError {
  const kind = payload.error.kind || 'internal'
  const message =
    typeof payload.error.message === 'string' ? payload.error.message : kind
  return { kind, message }
}

function looksLikeHostEnvelope(message: string, cause: unknown): boolean {
  if (message.trim().startsWith('{')) {
    return true
  }
  const code = (cause as { code?: unknown } | null)?.code
  return code === 'ERR_NSH_HOST_ERROR' || code === 'ERR_ACCESS_DENIED'
}

/** 任意抛出 / 回执 → 结构化错误；不把原始 JSON envelope 直接展示给用户 */
export function normalizeError(cause: unknown): ServiceError {
  if (cause && typeof cause === 'object') {
    const record = cause as Record<string, unknown>
    if (typeof record.kind === 'string') {
      return {
        kind: record.kind,
        message: typeof record.message === 'string' ? record.message : '',
      }
    }
    if (record.error && typeof record.error === 'object') {
      const nested = record.error as Record<string, unknown>
      if (typeof nested.kind === 'string') {
        return {
          kind: nested.kind,
          message: typeof nested.message === 'string' ? nested.message : '',
        }
      }
    }
  }

  let message: string
  if (typeof cause === 'string') message = cause
  else if (cause instanceof Error) message = cause.message
  else if (cause && typeof cause === 'object' && typeof (cause as { message?: unknown }).message === 'string') {
    message = String((cause as { message: string }).message)
  } else {
    message = cause === undefined || cause === null ? '' : String(cause)
  }

  if (looksLikeHostEnvelope(message, cause)) {
    try {
      const parsed = parseHostError(cause)
      const kind = HOST_CODE_KINDS[parsed.code] ?? 'host-error'
      return { kind, message: describeHostError(cause) }
    } catch {
      // Fall through to plain-message parsing.
    }
  }

  const kind = kindOf(message)
  return { kind: kind || 'internal', message }
}

/** 后端错误串 → i18n key；未知分类按通用错误展示 */
export function errorI18nKey(value: unknown): string {
  if (typeof value === 'string') {
    return ERROR_KEYS[kindOf(value)] ?? 'errorProviderError'
  }
  if (value instanceof Error) {
    return ERROR_KEYS[kindOf(value.message)] ?? 'errorProviderError'
  }
  if (value && typeof value === 'object') {
    const kind = (value as Partial<ServiceError>).kind
    if (typeof kind === 'string') return ERROR_KEYS[kind] ?? 'errorProviderError'
  }
  return 'errorProviderError'
}

export function errorKeyOf(error: ServiceError | null): string | null {
  if (!error) return null
  return ERROR_KEYS[error.kind] ?? 'errorProviderError'
}

export { ERROR_KEYS }
