import { describe, expect, it } from 'vitest'
import zh from '../i18n/zh-CN'
import en from '../i18n/en'

const KINDS = [
  'auth-failed',
  'rate-limited',
  'network',
  'provider-error',
  'protocol-mismatch',
  'audio-invalid',
  'audio-too-large',
  'invalid-settings',
  'provider-not-configured',
  'no-channel',
  'audio-unsupported-local',
  'internal',
]

const zhErrors = zh.errors as Record<string, string>
const enErrors = en.errors as Record<string, string>

describe('xfyun errors i18n', () => {
  it('covers every stable error kind in both locales', () => {
    for (const kind of KINDS) {
      expect(zhErrors[kind], `zh ${kind}`).toBeTruthy()
      expect(enErrors[kind], `en ${kind}`).toBeTruthy()
    }
  })

  it('keeps actionable keywords for credentials, clock, network and quota', () => {
    expect(zhErrors['auth-failed']).toContain('凭据')
    expect(zhErrors['auth-failed']).toContain('系统时间')
    expect(zhErrors['provider-not-configured']).toContain('凭据')
    expect(zhErrors['provider-not-configured']).toContain('系统时间')
    expect(zhErrors['rate-limited']).toContain('额度')
    expect(zhErrors.network).toContain('网络')
    expect(zhErrors.network).toContain('宿主版本')

    expect(enErrors['auth-failed'].toLowerCase()).toContain('credentials')
    expect(enErrors['auth-failed'].toLowerCase()).toContain('system clock')
    expect(enErrors['rate-limited'].toLowerCase()).toContain('quota')
    expect(enErrors.network.toLowerCase()).toContain('network')
    expect(enErrors.network.toLowerCase()).toContain('host version')
  })

  it('names both service activation and ip whitelist for auth failures', () => {
    expect(zhErrors['auth-failed']).toContain('未开通')
    expect(zhErrors['auth-failed']).toContain('IP 白名单')
    expect(enErrors['auth-failed'].toLowerCase()).toContain('not activated')
    expect(enErrors['auth-failed'].toLowerCase()).toContain('whitelist')
  })

  it('mentions the daily free quota for rate limiting', () => {
    expect(zhErrors['rate-limited']).toContain('今日免费额度')
    expect(enErrors['rate-limited'].toLowerCase()).toContain('free quota')
  })

  it('names the provider server error for unknown codes', () => {
    expect(zhErrors['provider-error']).toContain('服务端错误')
    expect(enErrors['provider-error'].toLowerCase()).toContain('server error')
  })

  it('keeps the clock hint pointing to system time', () => {
    expect(zhErrors.handshake).toContain('系统时间')
    expect(zhErrors.clockSkew).toContain('系统时间')
    expect(zhErrors.ipWhitelist).toContain('IP 白名单')
    expect(enErrors.handshake.toLowerCase()).toContain('system clock')
    expect(enErrors.clockSkew.toLowerCase()).toContain('clock')
    expect(enErrors.ipWhitelist.toLowerCase()).toContain('whitelist')
  })

  it('drops the retired apisecret and dwa keys from both locales', () => {
    const zhMessages = zh as unknown as Record<string, unknown>
    const enMessages = en as unknown as Record<string, unknown>
    for (const key of ['xfyunApiSecret', 'xfyunApiSecretSet', 'apiSecretInvalid', 'xfyunDwa', 'xfyunDwaHint', 'segmentIndex']) {
      expect(zhMessages[key]).toBeUndefined()
      expect(enMessages[key]).toBeUndefined()
    }
  })
})
