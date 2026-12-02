import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_SHARE_PREFIX,
  encodeProviderShare,
  parseProviderShare,
} from '@nest-shared/provider-share'
import type { ProviderRecord } from '@nest-shared/types'

const PROVIDER: ProviderRecord = {
  id: 'prov-1',
  name: 'DeepSeek',
  apiStyle: 'openai-compatible',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  isDefault: true,
}

function sharePayload(payload: unknown): string {
  return `${ASSISTANT_SHARE_PREFIX}${Buffer.from(JSON.stringify(payload)).toString('base64url')}`
}

describe('provider-share（供应商配置分享载荷）', () => {
  it('编码后可完整解析回供应商与密钥', () => {
    const uri = encodeProviderShare(PROVIDER, 'sk-测试-12345678', 1_700_000_000_000)
    expect(uri.startsWith(ASSISTANT_SHARE_PREFIX)).toBe(true)

    const result = parseProviderShare(uri)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.share.provider).toEqual({
      id: 'prov-1',
      name: 'DeepSeek',
      apiStyle: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    })
    expect(result.share.apiKey).toBe('sk-测试-12345678')
    expect(result.share.generatedAt).toBe(1_700_000_000_000)
  })

  it('允许不含 API Key 的供应商（本地模型）', () => {
    const uri = encodeProviderShare(PROVIDER, '')
    const result = parseProviderShare(uri)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.share.apiKey).toBe('')
  })

  it('拒绝其它应用的二维码', () => {
    expect(parseProviderShare('https://example.com/config')).toEqual({
      ok: false,
      reason: 'not-assistant-share',
    })
    expect(parseProviderShare('wasmnest://speech-remote/v1/abc')).toEqual({
      ok: false,
      reason: 'not-assistant-share',
    })
  })

  it('拒绝未知版本与损坏的载荷', () => {
    expect(parseProviderShare('wasmnest://assistant-provider/v2/abc')).toEqual({
      ok: false,
      reason: 'unsupported-version',
    })
    expect(parseProviderShare(`${ASSISTANT_SHARE_PREFIX}%%%`)).toEqual({
      ok: false,
      reason: 'malformed',
    })
    expect(parseProviderShare(`${ASSISTANT_SHARE_PREFIX}${btoa('not-json')}`)).toEqual({
      ok: false,
      reason: 'malformed',
    })
  })

  it('拒绝字段不完整或类型不支持的载荷', () => {
    const base = {
      v: 1,
      provider: {
        id: 'prov-1',
        name: 'OpenAI',
        apiStyle: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
      },
      apiKey: 'sk-test-12345678',
      generatedAt: 0,
    }
    expect(parseProviderShare(sharePayload(base)).ok).toBe(true)

    for (const patch of [
      { provider: { ...base.provider, id: '' } },
      { provider: { ...base.provider, id: "x' OR '1'='1" } },
      { provider: { ...base.provider, apiStyle: 'unknown' } },
      { provider: { ...base.provider, baseUrl: 'ftp://example.com' } },
      { provider: { ...base.provider, model: '' } },
      { apiKey: 'bad\u0007key' },
    ]) {
      expect(parseProviderShare(sharePayload({ ...base, ...patch }))).toEqual({
        ok: false,
        reason: 'invalid',
      })
    }
  })

  it('生成时拒绝不完整供应商与非法地址', () => {
    expect(() => encodeProviderShare({ ...PROVIDER, name: '' }, '')).toThrow()
    expect(() => encodeProviderShare({ ...PROVIDER, baseUrl: 'not-a-url' }, '')).toThrow()
    expect(() => encodeProviderShare({ ...PROVIDER, model: '' }, '')).toThrow()
  })
})
