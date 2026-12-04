import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import SpeechSurface from '../components/SpeechSurface.vue'
import ScanPanel from '../components/ScanPanel.vue'
import { cryptoInitError } from '../activation'
import { messages } from '../i18n'
import type { RecordEntry, SettingsView } from '../composables/useSpeechService'

const NAMESPACE = 'com.wasmnest.speech'

function makeI18n(locale = 'zh-CN') {
  const prefixed: Record<string, string> = {}
  for (const [key, value] of Object.entries(messages['zh-CN'])) {
    prefixed[`${NAMESPACE}.${key}`] = value
  }
  const enPrefixed: Record<string, string> = {}
  for (const [key, value] of Object.entries(messages.en)) {
    enPrefixed[`${NAMESPACE}.${key}`] = value
  }
  return createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'zh-CN',
    messages: { 'zh-CN': prefixed, en: enPrefixed },
  })
}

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
  readiness: { ready: true, reasons: [], provider: 'openai-compatible' },
  credentialState: 'set',
}

const RECORDS: RecordEntry[] = [
  {
    id: 'r1',
    createdAt: 0,
    channel: 'remote',
    provider: 'openai-compatible',
    modelId: 'whisper-1',
    language: 'zh',
    audioBytes: 2048,
    textChars: 12,
    elapsedMs: 0,
    errorKind: null,
    caller: 'bedcode',
  },
  {
    id: 'r2',
    createdAt: 1_700_000_000_000,
    channel: 'remote',
    provider: 'openai-compatible',
    modelId: 'whisper-1',
    language: null,
    audioBytes: 4096,
    textChars: 0,
    elapsedMs: 800,
    errorKind: 'auth-failed',
    caller: null,
  },
]

const mounted: VueWrapper[] = []

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  cryptoInitError.value = null
})

interface MockOptions {
  view?: SettingsView
  records?: RecordEntry[]
  settingsSetResult?: unknown
  settingsGetResult?: unknown
  execute?: (command: string, args?: unknown) => unknown
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function mountSurface(options: MockOptions = {}) {
  const view = options.view ?? VIEW
  const execute = vi.fn(async (command: string, _args?: unknown) => {
    if (command === 'speech.settings-get') return options.settingsGetResult ?? view
    if (command === 'speech.records-list') return options.records ?? RECORDS
    if (command === 'speech.settings-set') {
      return options.settingsSetResult ?? { ok: true, ...view }
    }
    if (command === 'speech.channels-probe') {
      return { readiness: view.readiness, credentialState: view.credentialState }
    }
    if (command === 'speech.capture-start') {
      return { ok: true, sessionId: 'cap-test', state: 'recording', mode: 'batch' }
    }
    if (command === 'speech.capture-cancel') return { ok: true }
    if (options.execute) return options.execute(command, _args)
    return undefined
  })
  const context = {
    id: NAMESPACE,
    commands: { execute },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  }
  const wrapper = mount(SpeechSurface, {
    global: {
      plugins: [makeI18n()],
      provide: { pluginContext: context },
    },
  })
  mounted.push(wrapper)
  return { wrapper, execute }
}

describe('SpeechSurface（移动运行面）', () => {
  it('渲染五项：状态、配置、凭据、记录与常驻本地不可用说明', async () => {
    const { wrapper } = mountSurface()
    await flushPromises()

    expect(wrapper.find('[data-testid="mobile-speech-surface"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-speech-probe"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-speech-provider"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-speech-endpoint"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-speech-model"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-speech-language"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-speech-credential"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-speech-records"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-speech-local-unavailable"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('已就绪')
    expect(wrapper.text()).toContain('本地识别不可用')
    expect(wrapper.text()).toContain('OpenAI')
  })

  it('渲染记录元数据：时间未知、失败分类与调用方回退', async () => {
    const { wrapper } = mountSurface()
    await flushPromises()

    const records = wrapper.find('[data-testid="mobile-speech-records"]')
    expect(records.text()).toContain('未知时间')
    expect(records.text()).toContain('2.0 KiB')
    expect(records.text()).toContain('鉴权失败')
    expect(records.text()).toContain('bedcode')
    expect(records.text()).toContain('未标注')
  })

  it('空记录显示空态，不用空表冒充正常数据', async () => {
    const { wrapper } = mountSurface({ records: [] })
    await flushPromises()
    expect(wrapper.text()).toContain('暂无识别记录')
  })

  it('提供测试录音入口，麦克风被拒时显示权限提示', async () => {
    class FakeAudioContext {
      sampleRate = 16_000
      destination = {}
      resume = vi.fn(async () => undefined)
      close = vi.fn(async () => undefined)
    }
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const getUserMedia = vi.fn(async () => {
      throw new DOMException('denied', 'NotAllowedError')
    })
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    const { wrapper } = mountSurface()
    await flushPromises()

    const card = wrapper.find('[data-testid="mobile-speech-test"]')
    expect(card.exists()).toBe(true)
    expect(card.text()).toContain('测试验证')
    expect(wrapper.find('input[type="file"]').exists()).toBe(false)

    await wrapper.find('[data-testid="mobile-speech-test-start"]').trigger('click')
    await flushPromises()

    expect(getUserMedia).toHaveBeenCalled()
    expect(wrapper.find('[data-testid="mobile-speech-test-error"]').text()).toContain(
      '未获得麦克风权限',
    )
  })

  it('讯飞通道录音中实时显示识别文本', async () => {
    vi.useFakeTimers()
    class FakeProcessor {
      onaudioprocess: ((event: AudioProcessingEvent) => void) | null = null
      connect = vi.fn()
      disconnect = vi.fn()
    }
    class FakeAudioContext {
      sampleRate = 16_000
      destination = {}
      processor = new FakeProcessor()
      resume = vi.fn(async () => undefined)
      close = vi.fn(async () => undefined)

      constructor() {
        contexts.push(this)
      }

      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() }
      }
      createScriptProcessor() {
        return this.processor
      }
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }
      }
    }
    const contexts: FakeAudioContext[] = []
    const stream = { getTracks: () => [{ stop: vi.fn() }] }
    vi.stubGlobal('AudioContext', FakeAudioContext)
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn(async () => stream) },
    })
    const xfyunView: SettingsView = {
      ...VIEW,
      settings: {
        remote: {
          ...VIEW.settings.remote,
          provider: 'xfyun-rtasr',
          endpoint: 'ws://rtasr.xfyun.cn/v1/ws',
          model: 'rtasr',
        },
      },
      readiness: { ready: true, reasons: [], provider: 'xfyun-rtasr' },
    }
    const { wrapper } = mountSurface({
      settingsGetResult: xfyunView,
      execute: (command) => {
        if (command === 'speech.capture-start') {
          return { ok: true, sessionId: 'stream-ui', state: 'recording', mode: 'stream' }
        }
        if (command === 'speech.capture-push') {
          return {
            ok: true,
            sessionId: 'stream-ui',
            state: 'recording',
            text: '实时识别',
            committedText: '实时识别',
            tentativeText: '',
          }
        }
        if (command === 'speech.capture-stop') {
          return { ok: true, sessionId: 'stream-ui', state: 'running', text: '实时识别' }
        }
        if (command === 'speech.capture-status') {
          return {
            ok: true,
            sessionId: 'stream-ui',
            state: 'completed',
            text: '实时识别完成',
            elapsedMs: 500,
          }
        }
        return undefined
      },
    })
    await flushPromises()
    await wrapper.find('[data-testid="mobile-speech-test-start"]').trigger('click')
    await flushPromises()

    contexts[0].processor.onaudioprocess?.({
      inputBuffer: { getChannelData: () => new Float32Array(4096).fill(0.25) },
    } as unknown as AudioProcessingEvent)
    await vi.advanceTimersByTimeAsync(210)
    await flushPromises()
    expect(wrapper.find('[data-testid="mobile-speech-test-live"]').text()).toContain('实时识别')

    await wrapper.find('[data-testid="mobile-speech-test-stop"]').trigger('click')
    await vi.advanceTimersByTimeAsync(800)
    await flushPromises()
    expect(wrapper.find('[data-testid="mobile-speech-test-result"]').text()).toContain(
      '实时识别完成',
    )
    vi.useRealTimers()
  })

  it('新装可启用远端通道，禁用后仍可重新启用并保存', async () => {
    const disabledView: SettingsView = {
      ...VIEW,
      settings: { remote: { ...VIEW.settings.remote, enabled: false } },
      readiness: {
        ready: false,
        reasons: ['not-enabled', 'no-credential'],
        provider: 'openai-compatible',
      },
      credentialState: 'unset',
    }
    const { wrapper, execute } = mountSurface({ view: disabledView })
    await flushPromises()

    const enabled = wrapper.find('[data-testid="mobile-speech-enabled"]')
    expect(enabled.exists()).toBe(true)
    expect((enabled.element as HTMLInputElement).checked).toBe(false)
    await enabled.setValue(false)
    await enabled.setValue(true)
    await wrapper.find('#speech-api-key').setValue('sk-test-12345678')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(execute).toHaveBeenCalledWith(
      'speech.settings-set',
      expect.objectContaining({ remote: expect.objectContaining({ enabled: true }) }),
    )
  })

  it('初始化未完成时禁止编辑，迟到结果不覆盖已经产生的草稿', async () => {
    const pending = deferred<SettingsView>()
    const { wrapper } = mountSurface({ settingsGetResult: pending.promise })
    await flushPromises()

    const endpoint = wrapper.find('[data-testid="mobile-speech-endpoint"]')
    expect(wrapper.find('.settings-fields').attributes('disabled')).toBeDefined()
    expect((endpoint.element as HTMLInputElement).disabled).toBe(false)
    await endpoint.setValue('https://draft.example.com/v1/audio/transcriptions')
    pending.resolve(VIEW)
    await flushPromises()

    expect((endpoint.element as HTMLInputElement).value).toBe(
      'https://draft.example.com/v1/audio/transcriptions',
    )
    expect((endpoint.element as HTMLInputElement).disabled).toBe(false)
  })

  it('必填语义随启用状态变化，校验错误有关联与可见摘要', async () => {
    const { wrapper } = mountSurface({
      view: {
        ...VIEW,
        settings: { remote: { ...VIEW.settings.remote, endpoint: '' } },
      },
    })
    await flushPromises()

    const endpoint = wrapper.find('[data-testid="mobile-speech-endpoint"]')
    expect((endpoint.element as HTMLInputElement).required).toBe(true)
    expect(endpoint.attributes('aria-required')).toBe('true')
    const focus = vi.spyOn(endpoint.element as HTMLInputElement, 'focus')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    const errorId = endpoint.attributes('aria-describedby')?.split(' ').slice(-1)[0]
    expect(errorId).toBe('speech-endpoint-error')
    expect(wrapper.find(`#${errorId}`).text()).toContain('必须填写识别端点')
    expect(wrapper.find('[data-testid="mobile-speech-form-error"]').attributes('role')).toBe(
      'alert',
    )
    expect(focus).toHaveBeenCalledOnce()

    await wrapper.find('[data-testid="mobile-speech-enabled"]').setValue(false)
    expect((endpoint.element as HTMLInputElement).required).toBe(false)
    expect(endpoint.attributes('aria-required')).toBe('false')
  })

  it('会话密钥重启后的不可读凭据要求重新录入后才能启用', async () => {
    const { wrapper, execute } = mountSurface({
      view: { ...VIEW, credentialState: 'unreadable' },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('凭据密钥丢失或数据损坏')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('启用远端通道时必须录入 API Key')
    expect(execute).not.toHaveBeenCalledWith('speech.settings-set', expect.anything())

    await wrapper.find('#speech-api-key').setValue('sk-restarted-12345678')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(execute).toHaveBeenCalledWith(
      'speech.settings-set',
      expect.objectContaining({ apiKey: 'sk-restarted-12345678' }),
    )
  })

  it('端点为空时提交被拦截且不写后端', async () => {
    const { wrapper, execute } = mountSurface({
      view: {
        ...VIEW,
        settings: {
          remote: { ...VIEW.settings.remote, endpoint: '' },
        },
      },
    })
    await flushPromises()

    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('启用远端通道时必须填写识别端点')
    expect(execute).not.toHaveBeenCalledWith('speech.settings-set', expect.anything())
  })

  it('合法提交保存设置，API Key 携带 nonce', async () => {
    const { wrapper, execute } = mountSurface()
    await flushPromises()

    await wrapper.find('#speech-api-key').setValue('sk-test-12345678')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(execute).toHaveBeenCalledWith(
      'speech.settings-set',
      expect.objectContaining({
        remote: expect.objectContaining({
          enabled: true,
          endpoint: VIEW.settings.remote.endpoint,
          model: 'whisper-1',
          language: 'auto',
        }),
        allowInsecure: false,
        apiKey: 'sk-test-12345678',
        apiKeyNonce: expect.stringMatching(/^[0-9a-f]{48}$/),
      }),
    )
    expect(wrapper.text()).toContain('设置已保存')
  })

  it('清除已保存密钥只提交空串', async () => {
    const { wrapper, execute } = mountSurface()
    await flushPromises()

    const clearButton = wrapper
      .findAll('button')
      .find((button) => button.text() === '清除已保存凭据')
    expect(clearButton).toBeTruthy()
    await clearButton!.trigger('click')
    await flushPromises()

    expect(execute).toHaveBeenCalledWith('speech.settings-set', { apiKey: '' })
    expect(wrapper.text()).toContain('已清除保存的凭据')
  })

  it('探测按钮只读就绪状态', async () => {
    const { wrapper, execute } = mountSurface()
    await flushPromises()
    await wrapper.find('[data-testid="mobile-speech-probe"]').trigger('click')
    await flushPromises()
    expect(execute).toHaveBeenCalledWith('speech.channels-probe')
  })
  it('扫描桌面配置后确认导入并启用远端通道', async () => {
    const { wrapper, execute } = mountSurface()
    await flushPromises()

    await wrapper.find('[data-testid="mobile-speech-import-scan"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="mobile-speech-scan"]').exists()).toBe(true)

    const scanPanel = wrapper.findComponent(ScanPanel)
    expect(scanPanel.exists()).toBe(true)
    scanPanel.vm.$emit('share', {
      provider: 'openai-compatible',
      endpoint: 'https://api.example.com/v1/audio/transcriptions',
      adapter: 'openai-compatible',
      model: 'whisper-1',
      language: 'zh',
      contextPrompt: '',
      apiKey: 'sk-test-12345678',
      appId: '',
      allowInsecure: false,
      generatedAt: 1_700_000_000_000,
    })
    await flushPromises()

    const preview = wrapper.find('[data-testid="mobile-speech-import-preview"]')
    expect(preview.exists()).toBe(true)
    expect(preview.text()).toContain('https://api.example.com/v1/audio/transcriptions')
    expect(preview.text()).toContain('包含，导入后自动保存')

    await wrapper.find('[data-testid="mobile-speech-import-confirm"]').trigger('click')
    await flushPromises()

    expect(execute).toHaveBeenCalledWith(
      'speech.settings-set',
      expect.objectContaining({
        apiKey: 'sk-test-12345678',
        apiKeyNonce: expect.stringMatching(/^[0-9a-f]{48}$/),
        allowInsecure: false,
        remote: expect.objectContaining({
          enabled: true,
          endpoint: 'https://api.example.com/v1/audio/transcriptions',
          model: 'whisper-1',
          language: 'zh',
        }),
      }),
    )
    expect(wrapper.find('[data-testid="mobile-speech-imported"]').exists()).toBe(true)
  })
})
