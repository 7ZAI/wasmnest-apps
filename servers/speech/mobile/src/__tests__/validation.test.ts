import { describe, expect, it } from 'vitest'
import {
  endpointProblem,
  isPrivateHost,
  validateApiKey,
  validateDraft,
  type SpeechDraft,
} from '../utils/validation'

function draft(overrides: Partial<SpeechDraft> = {}): SpeechDraft {
  return {
    enabled: true,
    provider: 'openai-compatible',
    adapter: 'openai-compatible',
    endpoint: 'https://api.example.com/v1/audio/transcriptions',
    model: 'whisper-1',
    language: 'auto',
    xfyunLanguage: 'auto',
    contextPrompt: '',
    allowInsecure: false,
    ...overrides,
  }
}

describe('设置表单预校验', () => {
  it('合法草稿没有问题', () => {
    expect(validateDraft(draft())).toEqual([])
  })

  it('启用远端时端点与模型必填', () => {
    const issues = validateDraft(draft({ endpoint: '  ', model: ' ' }))
    expect(issues.map((issue) => issue.key)).toEqual([
      'validation.endpointRequired',
      'validation.modelRequired',
    ])
  })

  it('未启用远端时允许空端点与模型', () => {
    expect(validateDraft(draft({ enabled: false, endpoint: '', model: '' }))).toEqual([])
  })

  it('拒绝非法端点、用户信息与非 http(s) 协议', () => {
    expect(endpointProblem('api.example.com/v1', false)).toBe('validation.endpointInvalid')
    expect(endpointProblem('https:///v1', false)).toBe('validation.endpointInvalid')
    expect(endpointProblem('https://user:pass@api.example.com', false)).toBe(
      'validation.endpointInvalid',
    )
    expect(endpointProblem('wss://api.example.com', false)).toBe('validation.endpointScheme')
    expect(endpointProblem('https://api.example.com/v1', false)).toBeNull()
  })

  it('http 只允许回环与私有网段并要求显式确认', () => {
    for (const endpoint of [
      'http://localhost:8080/v1',
      'http://127.0.0.1:8080/v1',
      'http://127.9.8.7/v1',
      'http://10.0.0.2/v1',
      'http://172.20.1.2/v1',
      'http://192.168.1.2/v1',
      'http://[::1]:8080/v1',
    ]) {
      expect(endpointProblem(endpoint, false)).toBe('validation.insecureRequired')
      expect(endpointProblem(endpoint, true)).toBeNull()
    }
    expect(endpointProblem('http://api.example.com/v1', true)).toBe('validation.endpointScheme')
    expect(endpointProblem('http://8.8.8.8/v1', true)).toBe('validation.endpointScheme')
    expect(endpointProblem('http://172.32.0.1/v1', true)).toBe('validation.endpointScheme')
  })

  it('回环与私有网段判断与后端一致', () => {
    expect(isPrivateHost('localhost')).toBe(true)
    expect(isPrivateHost('::1')).toBe(true)
    expect(isPrivateHost('127.0.0.1')).toBe(true)
    expect(isPrivateHost('10.1.2.3')).toBe(true)
    expect(isPrivateHost('172.16.0.1')).toBe(true)
    expect(isPrivateHost('172.31.255.254')).toBe(true)
    expect(isPrivateHost('192.168.1.1')).toBe(true)
    expect(isPrivateHost('172.32.0.1')).toBe(false)
    expect(isPrivateHost('8.8.8.8')).toBe(false)
    expect(isPrivateHost('api.example.com')).toBe(false)
  })

  it('语言、适配器与提示长度受限', () => {
    expect(validateDraft(draft({ language: 'zhongwen' })).map((issue) => issue.key)).toEqual([
      'validation.languageInvalid',
    ])
    expect(validateDraft(draft({ adapter: 'whisper' })).map((issue) => issue.key)).toEqual([
      'validation.adapterInvalid',
    ])
    expect(
      validateDraft(draft({ contextPrompt: '字'.repeat(4097) })).map((issue) => issue.key),
    ).toEqual(['validation.promptTooLong'])
    expect(validateDraft(draft({ contextPrompt: '字'.repeat(4096) }))).toEqual([])
  })

  it('API Key 空串表示不修改，非空校验长度与控制字符', () => {
    expect(validateApiKey('')).toBeNull()
    expect(validateApiKey('short')).toBe('validation.apiKeyInvalid')
    expect(validateApiKey('sk-test-12345678')).toBeNull()
    expect(validateApiKey('sk-test\u0001key')).toBe('validation.apiKeyInvalid')
    expect(validateApiKey('x'.repeat(513))).toBe('validation.apiKeyInvalid')
  })
})
