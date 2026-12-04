import { describe, expect, it, vi } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { useVisionService } from '../composables/useVisionService'

function settingsView(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    settings: {
      mode: 'remote-only',
      local: { enabled: false, endpoint: '', model: '' },
      remote: {
        enabled: true,
        provider: 'qwen',
        endpoint: '',
        model: '',
        maxTokens: 1024,
      },
    },
    readiness: 'ready',
    credentialState: 'set',
    providers: [
      { id: 'qwen', name: 'Qwen', endpoint: 'https://dashscope.example', model: 'qwen-vl-max' },
    ],
    limits: {
      maxImageBytes: 8 * 1024 * 1024,
      maxPromptChars: 4096,
      minMaxTokens: 32,
      maxMaxTokens: 8192,
    },
    ...overrides,
  }
}

function contextWith(execute: (command: string, args?: unknown) => Promise<unknown>) {
  return {
    commands: { execute: vi.fn(execute) },
    i18n: { registerMessages: vi.fn() },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    ui: { registerSurface: vi.fn() },
  } as unknown as PluginContext
}

describe('移动 vision 服务 composable', () => {
  it('load 读取设置、探测与记录', async () => {
    const execute = async (command: string) => {
      if (command === 'vision.settings-get') return settingsView()
      if (command === 'vision.channels-probe') return { ok: true, channels: [] }
      if (command === 'vision.records-list') return { ok: true, records: [] }
      return undefined
    }
    const service = useVisionService(contextWith(execute))
    await service.load()
    expect(service.view.value?.settings.remote.provider).toBe('qwen')
    expect(service.readiness.value).toBe('ready')
    expect(service.error.value).toBeNull()
  })

  it('save 在填写密钥时附带 nonce，并禁止本地通道', async () => {
    const calls: Array<{ command: string; args?: unknown }> = []
    const execute = async (command: string, args?: unknown) => {
      calls.push({ command, args })
      if (command === 'vision.settings-set') return settingsView()
      if (command === 'vision.channels-probe') return { ok: true, channels: [] }
      return undefined
    }
    const service = useVisionService(contextWith(execute))
    const ok = await service.save({
      enabled: true,
      provider: 'zhipu',
      endpoint: '',
      model: '',
      maxTokens: 512,
      apiKey: ' new-key ',
    })
    expect(ok).toBe(true)
    const saveCall = calls.find((call) => call.command === 'vision.settings-set')
    const patch = saveCall?.args as Record<string, unknown>
    expect(patch.mode).toBe('remote-only')
    expect(patch.apiKey).toBe('new-key')
    expect(typeof patch.nonceHex).toBe('string')
    expect((patch.nonceHex as string).length).toBe(48)
  })

  it('recognize 成功返回正文', async () => {
    const execute = async (command: string) => {
      if (command === 'vision.recognize-remote') {
        return {
          ok: true,
          state: 'completed',
          text: '一只猫',
          model: 'qwen-vl-max',
          elapsedMs: 120,
          imageBytes: 3,
        }
      }
      if (command === 'vision.records-list') return { ok: true, records: [] }
      return undefined
    }
    const service = useVisionService(contextWith(execute))
    service.image.value = {
      name: 'a.png',
      mime: 'image/png',
      dataBase64: 'aGVsbG8=',
      dataUrl: 'data:image/png;base64,aGVsbG8=',
      bytes: 3,
    }
    await service.recognize('  描述  ')
    expect(service.result.value?.text).toBe('一只猫')
    expect(service.busy.value).toBe(false)
  })

  it('recognize 失败保留稳定错误分类', async () => {
    const execute = async (command: string) => {
      if (command === 'vision.recognize-remote') {
        return { ok: false, error: { kind: 'auth-failed', message: 'bad key' } }
      }
      return undefined
    }
    const service = useVisionService(contextWith(execute))
    service.image.value = {
      name: 'a.png',
      mime: 'image/png',
      dataBase64: 'aGVsbG8=',
      dataUrl: 'data:image/png;base64,aGVsbG8=',
      bytes: 3,
    }
    await service.recognize('')
    expect(service.error.value?.kind).toBe('auth-failed')
    expect(service.result.value).toBeNull()
  })

  it('pickImage 读取 data URL 并拆出 base64', async () => {
    const service = useVisionService(contextWith(async () => undefined))
    const file = new File([new Uint8Array([104, 105])], 'cat.png', { type: 'image/png' })
    await service.pickImage(file)
    expect(service.image.value?.mime).toBe('image/png')
    expect(service.image.value?.dataBase64.length).toBeGreaterThan(0)
    expect(service.image.value?.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('pickImage 拒绝超限文件而不读取', async () => {
    const service = useVisionService(contextWith(async () => undefined))
    service.view.value = settingsView() as never
    const big = new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })
    await service.pickImage(big)
    expect(service.error.value?.kind).toBe('image-too-large')
    expect(service.image.value).toBeNull()
  })
})
