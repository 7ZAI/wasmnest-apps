/**
 * 整页 ChatView 的语音事件接线：voice:state 事件必须驱动结果回填输入框。
 */
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ChatView from '@nest-shared/components/ChatView.vue'
import type { AssistantInvoke } from '@nest-shared/types'

const t = (key: string): string => key

function makeInvoke(): AssistantInvoke {
  return vi.fn(async (command: string) => {
    if (command === 'assistant.crypto-init') return { ok: true }
    if (command === 'assistant.providers-list') return { providers: [] }
    if (command === 'assistant.conversations-list') return { conversations: [] }
    if (command === 'assistant.voice.status') return { phase: 'idle' }
    return {}
  }) as AssistantInvoke
}

describe('ChatView 语音输入回填', () => {
  it('订阅 voice:state 事件；completed 结果直接写入对话框', async () => {
    const handlers = new Map<string, (payload: unknown) => void>()
    const subscribe = vi.fn((event: string, handler: (payload: unknown) => void) => {
      handlers.set(event, handler)
      return () => handlers.delete(event)
    })

    const wrapper = mount(ChatView, {
      attachTo: document.body,
      props: {
        invoke: makeInvoke(),
        subscribe,
        t,
        lang: 'zh-CN',
        features: { voice: true, attachments: true },
      },
    })
    await flushPromises()

    const handler = handlers.get('voice:state')
    expect(handler).toBeDefined()

    handler?.({
      phase: 'completed',
      seq: 1,
      text: '这条语音应该出现在输入框里',
    })
    await flushPromises()

    const input = wrapper.find('[data-testid="nest-composer-input"]')
    expect((input.element as HTMLTextAreaElement).value).toBe('这条语音应该出现在输入框里')
    wrapper.unmount()
  })
})
