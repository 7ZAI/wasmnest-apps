import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FORM,
  DEFAULT_LOCAL_ENDPOINT,
  MAX_MAX_TOKENS,
  MIN_MAX_TOKENS,
  applyProviderChange,
  buildPatch,
  defaultSettings,
  formFromSettings,
  parseMaxTokens,
  presetOf,
  validateForm,
} from '../composables/settingsForm'
import { errorI18nKey } from '../composables/useVisionService'

describe('vision settingsForm', () => {
  it('defaults to auto with local Ollama and Qwen remote', () => {
    const settings = defaultSettings()
    expect(settings.mode).toBe('auto')
    expect(settings.local.enabled).toBe(true)
    expect(settings.remote.provider).toBe('qwen')
    expect(settings.remote.maxTokens).toBe(1024)
  })

  it('formFromSettings never pre-fills credential inputs', () => {
    const form = formFromSettings({
      mode: 'remote-only',
      local: { enabled: false, endpoint: '', model: '' },
      remote: { enabled: true, provider: 'zhipu', endpoint: '', model: '', maxTokens: 512 },
    })
    expect(form.apiKey).toBe('')
    expect(form.localApiKey).toBe('')
    expect(form.mode).toBe('remote-only')
    expect(form.provider).toBe('zhipu')
    expect(form.maxTokens).toBe('512')
  })

  it('buildPatch only sends credentials when the user typed or cleared them', () => {
    const untouched = buildPatch({ ...DEFAULT_FORM })
    expect(untouched).not.toHaveProperty('apiKey')
    expect(untouched).not.toHaveProperty('localApiKey')

    const typed = buildPatch({ ...DEFAULT_FORM, apiKey: '  sk-x  ', localApiKey: ' local ' })
    expect(typed.apiKey).toBe('sk-x')
    expect(typed.localApiKey).toBe('local')

    const cleared = buildPatch({ ...DEFAULT_FORM, apiKey: 'sk-x', clearApiKey: true })
    expect(cleared.apiKey).toBe('')
  })

  it('trims endpoints and parses max tokens', () => {
    const patch = buildPatch({
      ...DEFAULT_FORM,
      localEndpoint: '  http://127.0.0.1:11434/api/chat  ',
      maxTokens: ' 256 ',
    }) as { local: { endpoint: string }; remote: { maxTokens: number } }
    expect(patch.local.endpoint).toBe('http://127.0.0.1:11434/api/chat')
    expect(patch.remote.maxTokens).toBe(256)
    expect(parseMaxTokens('')).toBe(1024)
    expect(parseMaxTokens('abc')).toBe(1024)
  })

  it('validates endpoints and token range only for enabled channels', () => {
    expect(validateForm(DEFAULT_FORM, true, true)).toBeNull()
    expect(validateForm({ ...DEFAULT_FORM, localEndpoint: 'localhost:11434' }, false, true)).toBe(
      'endpointSchemeInvalid',
    )
    expect(
      validateForm(
        { ...DEFAULT_FORM, remoteEnabled: true, maxTokens: String(MAX_MAX_TOKENS + 1) },
        false,
        true,
      ),
    ).toBe('maxTokensInvalid')
    expect(
      validateForm(
        { ...DEFAULT_FORM, remoteEnabled: true, maxTokens: String(MIN_MAX_TOKENS - 1) },
        false,
        true,
      ),
    ).toBe('maxTokensInvalid')
  })

  it('requires an api key only when none is stored', () => {
    const remote = {
      ...DEFAULT_FORM,
      remoteEnabled: true,
      provider: 'doubao' as const,
      apiKey: '',
    }
    expect(validateForm(remote, false, false)).toBe('apiKeyRequired')
    expect(validateForm(remote, false, true)).toBeNull()
    expect(validateForm({ ...remote, apiKey: 'key' }, false, false)).toBeNull()
  })

  it('does not validate the local endpoint in remote-only mode', () => {
    const form = { ...DEFAULT_FORM, mode: 'remote-only' as const, localEndpoint: 'bad' }
    expect(validateForm(form, false, true)).toBeNull()
  })

  it('provider presets cover the four domestic providers', () => {
    expect(presetOf('qwen').endpoint).toContain('dashscope.aliyuncs.com')
    expect(presetOf('zhipu').endpoint).toContain('bigmodel.cn')
    expect(presetOf('doubao').endpoint).toContain('volces.com')
    expect(presetOf('hunyuan').endpoint).toContain('tencentmaas.com')
  })

  it('switching provider keeps user-entered endpoints', () => {
    const custom = {
      ...DEFAULT_FORM,
      provider: 'qwen' as const,
      endpoint: 'https://proxy.example/v1',
    }
    applyProviderChange(custom, 'zhipu')
    expect(custom.provider).toBe('zhipu')
    expect(custom.endpoint).toBe('https://proxy.example/v1')

    const presetValue = {
      ...DEFAULT_FORM,
      provider: 'qwen' as const,
      endpoint: presetOf('qwen').endpoint,
    }
    applyProviderChange(presetValue, 'doubao')
    expect(presetValue.endpoint).toBe('')
  })

  it('maps backend error kinds to i18n keys', () => {
    expect(errorI18nKey('auth-failed: bad key')).toBe('errorAuthFailed')
    expect(errorI18nKey('image-too-large: 9mb')).toBe('errorImageTooLarge')
    expect(errorI18nKey('weird-error: x')).toBe('errorProviderError')
    expect(errorI18nKey(new Error('network: offline'))).toBe('errorNetwork')
  })

  it('exposes the documented local endpoint default', () => {
    expect(DEFAULT_LOCAL_ENDPOINT).toBe('http://127.0.0.1:11434/api/chat')
  })
})
