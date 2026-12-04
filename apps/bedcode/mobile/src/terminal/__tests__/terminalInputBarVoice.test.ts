import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref, nextTick } from 'vue'
import { mount } from '@vue/test-utils'

const phase = ref<'idle' | 'recording' | 'transcribing'>('idle')
let voiceOptions: {
  onPartialText?: (text: string) => void
  onText: (text: string) => void
  onError: (message: string) => void
} | null = null

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('../inputAssistant', () => ({
  useInputAssistantStore: () => ({
    presetCommands: [],
    visiblePanelShortcuts: [],
    shortcutConfig: [],
    getQuickBarItems: () => [],
    recordShortcut: vi.fn(),
    recordCustomCommand: vi.fn(),
  }),
}))

vi.mock('../composables/useVoiceInput', () => ({
  useVoiceInput: (options: typeof voiceOptions) => {
    voiceOptions = options
    return {
      phase,
      elapsedSeconds: ref(0),
      toggle: vi.fn(async () => {
        phase.value = phase.value === 'idle' ? 'recording' : 'idle'
      }),
      cancel: vi.fn(),
    }
  },
}))

import TerminalInputBar from '../components/TerminalInputBar.vue'
import { installFakeHost, installMockMobileApi } from './testKit'

function mountInputBar() {
  installFakeHost()
  installMockMobileApi()
  return mount(TerminalInputBar, {
    attachTo: document.body,
    global: {
      provide: {
        safeArea: ref({ top: 0, bottom: 0, navigationBar: 0 }),
      },
    },
  })
}

async function typeText(wrapper: ReturnType<typeof mount>, text: string) {
  const textarea = wrapper.find('textarea')
  ;(textarea.element as HTMLTextAreaElement).value = text
  await textarea.trigger('input')
  await nextTick()
}

describe('TerminalInputBar 语音输入回填', () => {
  beforeEach(() => {
    phase.value = 'idle'
    voiceOptions = null
  })

  it('录音中的实时文本直接显示在输入框，完成后替换为最终文本', async () => {
    const wrapper = mountInputBar()
    await typeText(wrapper, '已有内容')

    await wrapper.find('[data-testid="mobile-terminal-voice"]').trigger('click')
    expect(phase.value).toBe('recording')

    voiceOptions?.onPartialText?.('实时识别文本')
    await nextTick()
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe(
      '已有内容 实时识别文本',
    )

    voiceOptions?.onText('实时识别文本完成')
    await nextTick()
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe(
      '已有内容 实时识别文本完成',
    )
    wrapper.unmount()
  })

  it('识别失败时撤回实时文本并保留录音前的输入', async () => {
    const wrapper = mountInputBar()
    await typeText(wrapper, '原始输入')

    await wrapper.find('[data-testid="mobile-terminal-voice"]').trigger('click')
    voiceOptions?.onPartialText?.('未完成文本')
    await nextTick()
    voiceOptions?.onError('mobile-voice-failed: boom')
    await nextTick()

    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('原始输入')
    wrapper.unmount()
  })
})
