import { describe, expect, it } from 'vitest'
import {
  applyProviderChange,
  buildPatch,
  DEFAULT_FORM,
  formFromSettings,
  validateForm,
  XFYUN_DEFAULT_ENDPOINT,
  type SettingsForm,
} from '../composables/settingsForm'

function form(overrides: Partial<SettingsForm> = {}): SettingsForm {
  return { ...DEFAULT_FORM, ...overrides }
}

describe('speech settings form', () => {
  it('round-trips settings into the form without the key', () => {
    const settings = {
      remote: {
        enabled: true,
        provider: 'openai' as const,
        endpoint: 'https://api.example.com/v1/audio/transcriptions',
        adapter: 'openai-compatible',
        model: 'whisper-1',
        language: 'zh',
      },
    }
    const next = formFromSettings(settings)
    expect(next.remoteEnabled).toBe(true)
    expect(next.provider).toBe('openai')
    expect(next.remoteLanguage).toBe('zh')
    expect(next.apiKey).toBe('')
    expect(next.clearKey).toBe(false)
  })

  it('requires endpoint and key only when remote is enabled', () => {
    expect(validateForm(form(), false)).toBe(null)
    expect(
      validateForm(form({ provider: 'openai', remoteEnabled: true, endpoint: '' }), false),
    ).toBe('endpointRequired')
    expect(
      validateForm(form({ provider: 'openai', remoteEnabled: true, endpoint: 'ftp://x' }), false),
    ).toBe('endpointInvalid')
    expect(
      validateForm(
        form({
          provider: 'openai',
          remoteEnabled: true,
          endpoint: 'https://api.example.com/v1/audio/transcriptions',
        }),
        false,
      ),
    ).toBe('apiKeyRequired')
    expect(
      validateForm(
        form({
          provider: 'openai',
          remoteEnabled: true,
          endpoint: 'https://api.example.com/v1/audio/transcriptions',
        }),
        true,
      ),
    ).toBe(null)
  })

  it('writes the key only when supplied or explicitly cleared', () => {
    const patch = buildPatch(form())
    expect('apiKey' in patch).toBe(false)
    expect(buildPatch(form({ apiKey: 'sk-1' })).apiKey).toBe('sk-1')
    expect(buildPatch(form({ clearKey: true })).apiKey).toBe('')
  })

  it('no longer writes retired local-recognition fields', () => {
    const patch = buildPatch(form())
    expect('mode' in patch).toBe(false)
    expect('local' in patch).toBe(false)
    expect((patch.remote as { language: string }).language).toBe('auto')
  })

  it('trims endpoint and model in the patch', () => {
    const patch = buildPatch(
      form({
        endpoint: '  https://api.example.com/v1/audio/transcriptions  ',
        remoteModel: '  whisper-1  ',
      }),
    )
    expect((patch.remote as { endpoint: string }).endpoint).toBe(
      'https://api.example.com/v1/audio/transcriptions',
    )
    expect((patch.remote as { model: string }).model).toBe('whisper-1')
  })

  it('maps the xfyun provider from settings and drops the legacy dwa field', () => {
    const next = formFromSettings({
      remote: {
        enabled: true,
        provider: 'xfyun-rtasr',
        endpoint: XFYUN_DEFAULT_ENDPOINT,
        adapter: 'openai-compatible',
        model: 'rtasr',
        language: 'auto',
        xfyun: { language: 'zh' },
      },
    })
    expect(next.provider).toBe('xfyun-rtasr')
    expect(next.xfyunLanguage).toBe('zh')
    expect(next.xfyunAppId).toBe('')
    expect('xfyunDwa' in next).toBe(false)
    expect('xfyunApiSecret' in next).toBe(false)
    expect('clearXfyunApiSecret' in next).toBe(false)
  })

  it('validates xfyun endpoint scheme, appId length and apiKey length', () => {
    const base = form({
      remoteEnabled: true,
      provider: 'xfyun-rtasr',
      endpoint: 'https://api.example.com/v1/audio/transcriptions',
      xfyunAppId: 'appid123',
      xfyunApiKey: 'k'.repeat(32),
    })
    expect(validateForm(base, false)).toBe('endpointSchemeInvalid')

    const empty = form({
      remoteEnabled: true,
      provider: 'xfyun-rtasr',
      endpoint: XFYUN_DEFAULT_ENDPOINT,
    })
    expect(validateForm(empty, false)).toBe('appIdRequired')

    const shortAppId = form({
      remoteEnabled: true,
      provider: 'xfyun-rtasr',
      endpoint: XFYUN_DEFAULT_ENDPOINT,
      xfyunAppId: 'appid12',
      xfyunApiKey: 'k'.repeat(32),
    })
    expect(validateForm(shortAppId, false)).toBe('appIdInvalid')

    const noKey = form({
      remoteEnabled: true,
      provider: 'xfyun-rtasr',
      endpoint: XFYUN_DEFAULT_ENDPOINT,
      xfyunAppId: 'appid123',
    })
    expect(validateForm(noKey, false)).toBe('apiKeyRequired')

    const shortKey = form({
      remoteEnabled: true,
      provider: 'xfyun-rtasr',
      endpoint: XFYUN_DEFAULT_ENDPOINT,
      xfyunAppId: 'appid123',
      xfyunApiKey: 'short',
    })
    expect(validateForm(shortKey, false)).toBe('apiKeyInvalid')

    const stored = { appId: true, apiKey: true }
    expect(
      validateForm(
        form({
          remoteEnabled: true,
          provider: 'xfyun-rtasr',
          endpoint: XFYUN_DEFAULT_ENDPOINT,
        }),
        false,
        stored,
      ),
    ).toBe(null)
  })

  it('rejects clearing a stored xfyun api key while remote recognition is enabled', () => {
    const cleared = form({
      remoteEnabled: true,
      provider: 'xfyun-rtasr',
      endpoint: XFYUN_DEFAULT_ENDPOINT,
      xfyunAppId: 'appid123',
      clearXfyunApiKey: true,
    })
    expect(validateForm(cleared, false, { appId: true, apiKey: true })).toBe('apiKeyRequired')
    expect(buildPatch(cleared).xfyun).toEqual({ appId: 'appid123', apiKey: '' })
  })

  it('allows clearing xfyun credentials when the remote channel is disabled', () => {
    const cleared = form({
      provider: 'xfyun-rtasr',
      clearXfyunAppId: true,
      clearXfyunApiKey: true,
    })
    expect(validateForm(cleared, false, { appId: true, apiKey: true })).toBe(null)
    expect(buildPatch(cleared).xfyun).toEqual({ appId: '', apiKey: '' })
  })

  it('builds provider and xfyun credential patches independently', () => {
    const patch = buildPatch(
      form({
        provider: 'xfyun-rtasr',
        xfyunAppId: 'appid123',
        clearXfyunApiKey: true,
      }),
    )
    expect((patch.remote as { provider: string }).provider).toBe('xfyun-rtasr')
    expect((patch.remote as { xfyun: { language: string } }).xfyun).toEqual({
      language: 'auto',
    })
    expect((patch.remote as { model: string }).model).toBe('rtasr')
    expect(patch.xfyun).toEqual({ appId: 'appid123', apiKey: '' })
    expect('apiKey' in patch).toBe(false)
    expect('dwa' in (patch.remote as { xfyun?: Record<string, unknown> }).xfyun!).toBe(false)
  })

  it('prefills the xfyun endpoint and rtasr model when switching provider', () => {
    const next = form({
      provider: 'openai',
      endpoint: '',
      remoteModel: 'whisper-1',
    })
    applyProviderChange(next, 'xfyun-rtasr')
    expect(next.provider).toBe('xfyun-rtasr')
    expect(next.endpoint).toBe(XFYUN_DEFAULT_ENDPOINT)
    expect(XFYUN_DEFAULT_ENDPOINT).toBe('wss://rtasr.xfyun.cn/v1/ws')
    expect(next.remoteModel).toBe('rtasr')
    applyProviderChange(next, 'openai')
    expect(next.provider).toBe('openai')
    expect(next.endpoint).toBe('')
    expect(next.remoteModel).toBe('whisper-1')
  })
})
