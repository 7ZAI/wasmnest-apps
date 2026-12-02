import { describe, expect, it, vi } from 'vitest'
import { useSpeechService, type SettingsView } from '../composables/useSpeechService'

const VIEW: SettingsView = {
  settings: {
    remote: {
      enabled: true,
      provider: 'openai-compatible',
      adapter: 'openai-compatible',
      endpoint: 'https://api.example.com/v1/audio/transcriptions',
      model: 'whisper-1',
      language: 'auto',
      contextPrompt: '',
      allowInsecure: false,
      xfyun: { language: 'auto' },
    },
  },
  readiness: { ready: false, reasons: ['no-credential'], provider: 'openai-compatible' },
  credentialState: 'unset',
}

function makeContext(execute: (command: string, ...args: unknown[]) => Promise<unknown>) {
  return { commands: { execute } } as never
}

describe('useSpeechService', () => {
  it('加载设置与记录', async () => {
    const execute = vi.fn(async (command: string) => {
      if (command === 'speech.settings-get') return VIEW
      if (command === 'speech.records-list') return [{ id: 'r1' }]
      return undefined
    })
    const service = useSpeechService(makeContext(execute))
    await service.loadAll()

    expect(service.view.value).toEqual(VIEW)
    expect(service.records.value).toEqual([{ id: 'r1' }])
    expect(service.error.value).toBeNull()
    expect(execute).toHaveBeenCalledWith('speech.records-list', { limit: 50 })
  })

  it('后端无返回时给出明确错误而不是空数据', async () => {
    const execute = vi.fn(async () => undefined)
    const service = useSpeechService(makeContext(execute))
    await service.loadAll()
    expect(service.view.value).toBeNull()
    expect(service.error.value?.kind).toBe('internal')
    expect(service.recordsError.value?.kind).toBe('internal')
  })

  it('保存时生成 nonce，并刷新视图', async () => {
    const execute = vi.fn(async (command: string, args?: unknown) => {
      if (command === 'speech.settings-set') {
        return { ok: true, ...VIEW }
      }
      return undefined
    })
    const service = useSpeechService(makeContext(execute), {
      randomHex: (bytes) => 'a'.repeat(bytes * 2),
    })
    const result = await service.save({
      enabled: true,
      adapter: 'openai-compatible',
      endpoint: 'https://api.example.com/v1/audio/transcriptions',
      model: 'whisper-1',
      language: 'auto',
      xfyunLanguage: 'auto',
      contextPrompt: '',
      allowInsecure: false,
      apiKey: 'sk-test-12345678',
    })

    expect(result.ok).toBe(true)
    const payload = execute.mock.calls[0][1] as Record<string, unknown>
    expect(payload.apiKey).toBe('sk-test-12345678')
    expect(payload.apiKeyNonce).toBe('a'.repeat(48))
    expect(payload.allowInsecure).toBe(false)
    expect(service.view.value).toEqual(VIEW)
  })

  it('清除密钥只提交 apiKey 空串', async () => {
    const execute = vi.fn(async () => ({ ok: true, ...VIEW }))
    const service = useSpeechService(makeContext(execute))
    const result = await service.clearCredential()
    expect(result.ok).toBe(true)
    expect(execute).toHaveBeenCalledWith('speech.settings-set', { apiKey: '' })
  })

  it('后端校验失败保留结构化错误', async () => {
    const execute = vi.fn(async () => ({
      ok: false,
      error: { kind: 'invalid-settings', message: 'bad endpoint' },
    }))
    const service = useSpeechService(makeContext(execute))
    const result = await service.save({
      enabled: true,
      adapter: 'openai-compatible',
      endpoint: 'bad',
      model: 'whisper-1',
      language: 'auto',
      xfyunLanguage: 'auto',
      contextPrompt: '',
      allowInsecure: false,
    })
    expect(result).toEqual({
      ok: false,
      error: { kind: 'invalid-settings', message: 'bad endpoint' },
    })
    expect(service.view.value).toBeNull()
  })

  it('命令抛错归为内部错误', async () => {
    const execute = vi.fn(async () => {
      throw new Error('boom')
    })
    const service = useSpeechService(makeContext(execute))
    const result = await service.save({
      enabled: false,
      adapter: 'openai-compatible',
      endpoint: '',
      model: 'whisper-1',
      language: 'auto',
      xfyunLanguage: 'auto',
      contextPrompt: '',
      allowInsecure: false,
    })
    expect(result).toEqual({ ok: false, error: { kind: 'internal', message: 'boom' } })
  })

  it('探测更新就绪结论且不改变设置', async () => {
    const execute = vi.fn(async (command: string) => {
      if (command === 'speech.settings-get') return VIEW
      if (command === 'speech.records-list') return []
      if (command === 'speech.channels-probe') {
        return {
          readiness: { ready: true, reasons: [], provider: 'openai-compatible' },
          credentialState: 'set',
        }
      }
      return undefined
    })
    const service = useSpeechService(makeContext(execute))
    await service.loadAll()
    const result = await service.probe()
    expect(result.ok).toBe(true)
    expect(service.readiness.value?.ready).toBe(true)
    expect(service.credentialState.value).toBe('set')
    expect(service.view.value?.settings.remote.endpoint).toBe(VIEW.settings.remote.endpoint)
  })
})
