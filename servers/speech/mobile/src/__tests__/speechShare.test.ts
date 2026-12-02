import { describe, expect, it } from 'vitest'
import { parseSpeechShare, SPEECH_SHARE_PREFIX, SPEECH_SHARE_PREFIX_V1 } from '../utils/speechShare'

function encode(payload: Record<string, unknown>, prefix = SPEECH_SHARE_PREFIX): string {
  const binary = JSON.stringify(payload)
  const bytes = new TextEncoder().encode(binary)
  let latin = ''
  for (const byte of bytes) latin += String.fromCharCode(byte)
  const encoded = btoa(latin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${prefix}${encoded}`
}

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 2,
    provider: 'openai-compatible',
    adapter: 'openai-compatible',
    endpoint: 'https://api.example.com/v1/audio/transcriptions',
    model: 'whisper-1',
    language: 'zh',
    contextPrompt: '专有名词：WasmNest',
    apiKey: 'sk-test-12345678',
    appId: '',
    allowInsecure: false,
    generatedAt: 1_700_000_000_000,
    ...overrides,
  }
}

function xfyunPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return payload({
    provider: 'xfyun-rtasr',
    adapter: 'openai-compatible',
    endpoint: 'ws://rtasr.xfyun.cn/v1/ws',
    model: 'rtasr',
    apiKey: 'abcdefghijklmnopqrstuvwxyz012345',
    appId: 'appid123',
    ...overrides,
  })
}

describe('语音共享载荷解析', () => {
  it('解析合法的 OpenAI 兼容桌面分享', () => {
    const result = parseSpeechShare(encode(payload()))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.share.provider).toBe('openai-compatible')
    expect(result.share.endpoint).toBe('https://api.example.com/v1/audio/transcriptions')
    expect(result.share.model).toBe('whisper-1')
    expect(result.share.language).toBe('zh')
    expect(result.share.apiKey).toBe('sk-test-12345678')
    expect(result.share.appId).toBe('')
    expect(result.share.generatedAt).toBe(1_700_000_000_000)
  })

  it('解析合法的讯飞桌面分享', () => {
    const result = parseSpeechShare(encode(xfyunPayload()))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.share.provider).toBe('xfyun-rtasr')
    expect(result.share.endpoint).toBe('ws://rtasr.xfyun.cn/v1/ws')
    expect(result.share.model).toBe('rtasr')
    expect(result.share.appId).toBe('appid123')
    expect(result.share.apiKey).toBe('abcdefghijklmnopqrstuvwxyz012345')
  })

  it('v1 旧载荷仍可导入，且只接受 OpenAI 兼容', () => {
    const v1 = payload({ v: 1, appId: undefined })
    const result = parseSpeechShare(encode(v1, SPEECH_SHARE_PREFIX_V1))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.share.provider).toBe('openai-compatible')

    expect(
      parseSpeechShare(encode(payload({ v: 1, provider: 'xfyun-rtasr' }), SPEECH_SHARE_PREFIX_V1))
        .ok,
    ).toBe(false)
  })

  it('允许不含 API Key 的载荷，导入后仍可手动补录', () => {
    const result = parseSpeechShare(encode(payload({ apiKey: '' })))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.share.apiKey).toBe('')
  })

  it('非本应用的二维码交给扫码继续处理', () => {
    expect(parseSpeechShare('https://example.com')).toEqual({
      ok: false,
      reason: 'not-speech-share',
    })
    expect(parseSpeechShare('wasmnest://pair/abc')).toEqual({
      ok: false,
      reason: 'not-speech-share',
    })
  })

  it('版本不支持与坏编码显性失败', () => {
    expect(parseSpeechShare(encode(payload({ v: 3 })))).toEqual({
      ok: false,
      reason: 'unsupported-version',
    })
    expect(parseSpeechShare(`${SPEECH_SHARE_PREFIX}%%%`)).toEqual({
      ok: false,
      reason: 'malformed',
    })
    expect(parseSpeechShare(`${SPEECH_SHARE_PREFIX}${btoa('{not-json')}`)).toEqual({
      ok: false,
      reason: 'malformed',
    })
  })

  it('拒绝非移动端供应商与非法适配器', () => {
    expect(parseSpeechShare(encode(payload({ provider: 'other' }))).ok).toBe(false)
    expect(parseSpeechShare(encode(payload({ adapter: 'whisper' }))).ok).toBe(false)
  })

  it('讯飞载荷拒绝 wss、错误凭据长度与错误端点', () => {
    expect(
      parseSpeechShare(encode(xfyunPayload({ endpoint: 'wss://rtasr.xfyun.cn/v1/ws' }))).ok,
    ).toBe(false)
    expect(parseSpeechShare(encode(xfyunPayload({ appId: 'short' }))).ok).toBe(false)
    expect(parseSpeechShare(encode(xfyunPayload({ apiKey: 'short' }))).ok).toBe(false)
  })

  it('公网明文 HTTP 与未确认的私有 HTTP 都被拒绝', () => {
    expect(
      parseSpeechShare(
        encode(payload({ endpoint: 'http://api.example.com/v1', allowInsecure: true })),
      ).ok,
    ).toBe(false)
    expect(parseSpeechShare(encode(payload({ endpoint: 'http://192.168.1.10:8080/v1' }))).ok).toBe(
      false,
    )
    const privateHttp = parseSpeechShare(
      encode(
        payload({
          endpoint: 'http://192.168.1.10:8080/v1',
          allowInsecure: true,
        }),
      ),
    )
    expect(privateHttp.ok).toBe(true)
    if (privateHttp.ok) expect(privateHttp.share.allowInsecure).toBe(true)
  })

  it('拒绝不合法的语种、提示长度与 API Key', () => {
    expect(parseSpeechShare(encode(payload({ language: 'fr' }))).ok).toBe(false)
    expect(parseSpeechShare(encode(payload({ contextPrompt: '字'.repeat(4097) }))).ok).toBe(false)
    expect(parseSpeechShare(encode(payload({ apiKey: 'short' }))).ok).toBe(false)
    expect(parseSpeechShare(encode(payload({ apiKey: 'sk-test-\u0007bad' }))).ok).toBe(false)
  })

  it('缺少端点或模型直接失败', () => {
    expect(parseSpeechShare(encode(payload({ endpoint: '' }))).ok).toBe(false)
    expect(parseSpeechShare(encode(payload({ model: '' }))).ok).toBe(false)
  })
})
