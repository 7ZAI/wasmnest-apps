import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import VoiceInputButton from '@/components/terminal/VoiceInputButton.vue'
import {
  refreshVoiceInputService,
  setVoiceInputAutoInsert,
  setVoiceInputEnabled,
} from '@/composables/useVoiceInputSettings'
import type { AppMountEnv } from '@/entry'

vi.mock('vue-sonner', () => ({
  toast: { info: vi.fn(), error: vi.fn() },
}))

const wrappers: VueWrapper[] = []

function makeHarness(probe: unknown = { ok: true, registered: true, available: true }) {
  const handlers = new Map<string, Set<(payload: unknown) => void>>()
  const emit = (event: string, payload: unknown): void => {
    handlers.get(event)?.forEach((handler) => handler(payload))
  }
  const events = {
    on(event: string, handler: (payload: unknown) => void) {
      const set = handlers.get(event) ?? new Set()
      set.add(handler)
      handlers.set(event, set)
      return { dispose: () => set.delete(handler) }
    },
  }
  const appInvoke = vi.fn(async (command: string) => {
    if (command === 'session.voice.probe') return probe
    if (command === 'session.voice.status') return { ok: true, phase: 'idle' }
    if (command === 'session.voice.start') {
      return { ok: true, phase: 'recording', sessionId: 's1', elapsedMs: 0 }
    }
    if (command === 'session.voice.stop') {
      return { ok: true, phase: 'completed', sessionId: 's1', text: '原始识别' }
    }
    if (command === 'session.voice.cancel') return { ok: true, phase: 'idle' }
    return { ok: true, phase: 'idle' }
  })
  const env = {
    appId: 'com.wasmnest.bedcode',
    appInvoke,
    appStorageGet: vi.fn(async () => undefined),
    appStorageSet: vi.fn(async () => {}),
    appStorageDelete: vi.fn(async () => {}),
    locale: 'zh-CN',
    theme: 'light',
    initialRoute: '/terminal',
  } as unknown as AppMountEnv
  const context = {
    i18n: { t: (key: string) => key },
    events,
  } as unknown as PluginContext
  const wrapper = mount(VoiceInputButton, {
    props: { sessionId: 's1' },
    global: { provide: { appEnv: env, pluginContext: context } },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return { wrapper, env, appInvoke, emit }
}

async function startRecording(harness: ReturnType<typeof makeHarness>): Promise<void> {
  harness.wrapper.get('[data-testid="terminal-voice-input"]').trigger('click')
  await flushPromises()
}

beforeEach(async () => {
  const env = {
    appStorageGet: vi.fn(async () => undefined),
    appStorageSet: vi.fn(async () => {}),
    appInvoke: vi.fn(async () => ({ ok: true, registered: true, available: true })),
  }
  await refreshVoiceInputService(env)
  await setVoiceInputEnabled(env, true)
  await setVoiceInputAutoInsert(env, false)
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('VoiceInputButton', () => {
  it('服务已注册时空闲状态按钮使用语音输入名称', async () => {
    const harness = makeHarness()
    await flushPromises()

    expect(harness.wrapper.get('[data-testid="terminal-voice-input"]').attributes('title')).toBe(
      'session.terminal.voiceInput',
    )
  })

  it('点击后立即显示录音弹窗和实时转写，结束后可编辑并插入', async () => {
    const harness = makeHarness()
    await flushPromises()
    await startRecording(harness)

    expect(document.body.querySelector('[data-testid="voice-recording-state"]')).not.toBeNull()
    expect(harness.wrapper.get('[data-testid="terminal-voice-input"]').attributes('title')).toBe(
      'session.terminal.voiceRecording',
    )
    expect(document.body.querySelector('[data-testid="voice-live-transcript"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="voice-draft-input"]')).toBeNull()

    harness.emit('voice:state', {
      ok: true,
      phase: 'recording',
      sessionId: 's1',
      partialText: '今天天气不错',
      committedText: '今天天气',
      tentativeText: '不错',
    })
    await flushPromises()
    expect(document.body.querySelector('[data-testid="voice-live-committed"]')?.textContent).toBe(
      '今天天气',
    )
    expect(document.body.querySelector('[data-testid="voice-live-tentative"]')?.textContent).toBe(
      '不错',
    )
    expect(harness.wrapper.emitted('text')).toBeUndefined()

    const stop = document.body.querySelector<HTMLButtonElement>('[data-testid="voice-draft-stop"]')
    stop?.click()
    await flushPromises()
    const input = document.body.querySelector<HTMLTextAreaElement>(
      '[data-testid="voice-draft-input"]',
    )
    expect(input?.value).toBe('原始识别')

    if (input) {
      input.value = '  修改后的命令  '
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await flushPromises()
    document.body.querySelector<HTMLButtonElement>('[data-testid="voice-draft-insert"]')?.click()
    await flushPromises()

    expect(harness.wrapper.emitted('text')).toEqual([['修改后的命令', 's1']])
    expect(document.body.querySelector('[data-testid="voice-draft-dialog"]')).toBeNull()
  })

  it('识别结束后点击取消不写入终端', async () => {
    const harness = makeHarness()
    await flushPromises()
    await startRecording(harness)
    document.body.querySelector<HTMLButtonElement>('[data-testid="voice-draft-stop"]')?.click()
    await flushPromises()

    document.body.querySelector<HTMLButtonElement>('[data-testid="voice-draft-discard"]')?.click()
    await flushPromises()

    expect(harness.wrapper.emitted('text')).toBeUndefined()
    expect(document.body.querySelector('[data-testid="voice-draft-dialog"]')).toBeNull()
  })

  it('录音结束后清空文本会禁用插入按钮', async () => {
    const harness = makeHarness()
    await flushPromises()
    await startRecording(harness)
    document.body.querySelector<HTMLButtonElement>('[data-testid="voice-draft-stop"]')?.click()
    await flushPromises()
    const input = document.body.querySelector<HTMLTextAreaElement>(
      '[data-testid="voice-draft-input"]',
    )
    if (input) {
      input.value = '   '
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await flushPromises()

    expect(
      document.body.querySelector<HTMLButtonElement>('[data-testid="voice-draft-insert"]')
        ?.disabled,
    ).toBe(true)
    expect(harness.wrapper.emitted('text')).toBeUndefined()
  })

  it('录音中取消会请求后端取消并关闭弹窗', async () => {
    const harness = makeHarness()
    await flushPromises()
    await startRecording(harness)

    document.body.querySelector<HTMLButtonElement>('[data-testid="voice-draft-discard"]')?.click()
    await flushPromises()

    expect(harness.appInvoke).toHaveBeenCalledWith('session.voice.cancel')
    expect(document.body.querySelector('[data-testid="voice-draft-dialog"]')).toBeNull()
    expect(harness.wrapper.emitted('text')).toBeUndefined()
  })

  it('服务未注册时不渲染终端语音按钮', async () => {
    await refreshVoiceInputService({
      appStorageGet: vi.fn(async () => undefined),
      appStorageSet: vi.fn(async () => {}),
      appInvoke: vi.fn(async () => ({ ok: false, code: 'voice-service-unavailable' })),
    })
    const harness = makeHarness({ ok: false, code: 'voice-service-unavailable' })
    await flushPromises()

    expect(harness.wrapper.find('[data-testid="terminal-voice-input"]').exists()).toBe(false)
  })

  it('自动输入开启时成功识别直接回填终端', async () => {
    const env = {
      appStorageGet: vi.fn(async () => undefined),
      appStorageSet: vi.fn(async () => {}),
    }
    await setVoiceInputAutoInsert(env, true)
    const harness = makeHarness()
    await flushPromises()
    await startRecording(harness)

    harness.emit('voice:state', {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      text: '自动输入文本',
    })
    await flushPromises()

    expect(harness.wrapper.emitted('text')).toEqual([['自动输入文本', 's1']])
    expect(document.body.querySelector('[data-testid="voice-draft-dialog"]')).toBeNull()
  })

  it('服务已注册但通道未就绪时按钮可见，点击后显示服务未就绪错误', async () => {
    const harness = makeHarness({ ok: true, registered: true, available: false })
    harness.appInvoke.mockImplementation(async (command: string) => {
      if (command === 'session.voice.start') {
        return { ok: false, code: 'voice-service-not-ready', message: 'no channel configured' }
      }
      return { ok: true, phase: 'idle' }
    })
    await flushPromises()
    await startRecording(harness)

    expect(harness.appInvoke).toHaveBeenCalledWith('session.voice.start', { sessionId: 's1' })
    expect(document.body.querySelector('[data-testid="voice-draft-dialog"]')).toBeNull()
    expect(harness.wrapper.emitted('text')).toBeUndefined()
  })
})
