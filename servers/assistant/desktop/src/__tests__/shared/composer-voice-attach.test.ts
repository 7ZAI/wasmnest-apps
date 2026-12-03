/**
 * Composer 的附件与语音注入面（可选 props，移动端不传则整块不渲染）
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import Composer from '@nest-shared/components/Composer.vue'
import { composeMessageText } from '@nest-shared/types'
import type { TextAttachment } from '@nest-shared/types'

const t = (key: string): string => key

const baseProps = {
  streaming: false,
  t,
}

const attachment = (id: string): TextAttachment => ({
  id,
  path: `/tmp/${id}.md`,
  name: `${id}.md`,
  size: 1024,
  content: 'hello',
})

describe('Composer 附件面', () => {
  it('不传 attachments 时不渲染附件入口', () => {
    const wrapper = mount(Composer, { props: baseProps })
    expect(wrapper.find('[data-testid="nest-composer-attach"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="nest-composer-attachment"]').exists()).toBe(false)
  })

  it('传入附件时渲染回形针与 chips，移除按钮逐个上报 id', async () => {
    const wrapper = mount(Composer, {
      props: { ...baseProps, attachments: [attachment('a'), attachment('b')] },
    })
    expect(wrapper.find('[data-testid="nest-composer-attach"]').exists()).toBe(true)
    const chips = wrapper.findAll('[data-testid="nest-composer-attachment"]')
    expect(chips).toHaveLength(2)
    expect(chips[0].text()).toContain('a.md')

    await chips[1].find('[data-testid="nest-composer-attachment-remove"]').trigger('click')
    expect(wrapper.emitted('remove-attachment')).toEqual([['b']])
  })

  it('只有附件没有文字时也允许发送（发送空文本）', async () => {
    const wrapper = mount(Composer, {
      props: { ...baseProps, attachments: [attachment('a')] },
    })
    const send = wrapper.find('[data-testid="nest-composer-send"]')
    expect((send.element as HTMLButtonElement).disabled).toBe(false)
    await send.trigger('click')
    expect(wrapper.emitted('send')).toEqual([['']])
  })

  it('点回形针只上报挑选意图（挑选在挂载点完成）', async () => {
    const wrapper = mount(Composer, {
      props: { ...baseProps, attachments: [attachment('a')] },
    })
    await wrapper.find('[data-testid="nest-composer-attach"]').trigger('click')
    expect(wrapper.emitted('pick-attachments')).toHaveLength(1)
  })
})

describe('Composer 语音面', () => {
  it('不传 voicePhase 时不渲染麦克风', () => {
    const wrapper = mount(Composer, { props: baseProps })
    expect(wrapper.find('[data-testid="nest-composer-mic"]').exists()).toBe(false)
  })

  it('录音中显示计时与 live 行，点击上报 toggle', async () => {
    const wrapper = mount(Composer, {
      props: {
        ...baseProps,
        voicePhase: 'recording',
        voiceElapsedSeconds: 65,
        voicePartialText: '今天天气不错',
      },
    })
    const mic = wrapper.find('[data-testid="nest-composer-mic"]')
    expect(mic.text()).toContain('1:05')
    expect(wrapper.find('[data-testid="nest-voice-live"]').text()).toContain('今天天气不错')
    await mic.trigger('click')
    expect(wrapper.emitted('voice-toggle')).toHaveLength(1)
  })

  it('转写中麦克风仍可点击，用于取消语音输入', async () => {
    const wrapper = mount(Composer, {
      props: { ...baseProps, voicePhase: 'transcribing' },
    })
    const mic = wrapper.find('[data-testid="nest-composer-mic"]')
    expect((mic.element as HTMLButtonElement).disabled).toBe(false)
    expect(mic.attributes('aria-label')).toBe('assistant.voice.cancel')
    await mic.trigger('click')
    expect(wrapper.emitted('voice-toggle')).toHaveLength(1)
  })

  it('终态结果自动回填输入框；已有草稿时追加', async () => {
    const wrapper = mount(Composer, { props: baseProps })
    await wrapper.find('[data-testid="nest-composer-input"]').setValue('帮我看看')
    await wrapper.setProps({ voicePhase: 'completed', voiceResultText: '这段报错的原因' })
    const input = wrapper.find('[data-testid="nest-composer-input"]')
    expect((input.element as HTMLTextAreaElement).value).toBe('帮我看看\n这段报错的原因')

    // 清空后新结果直接替换
    await wrapper.find('[data-testid="nest-composer-input"]').setValue('')
    await wrapper.setProps({ voicePhase: 'failed', voiceResultText: '只识别到一半' })
    expect((input.element as HTMLTextAreaElement).value).toBe('只识别到一半')
  })

  it('同一条结果不重复回填；空结果不触发回填', async () => {
    const wrapper = mount(Composer, { props: baseProps })
    await wrapper.setProps({ voicePhase: 'completed', voiceResultText: '结果' })
    const input = wrapper.find('[data-testid="nest-composer-input"]')
    expect((input.element as HTMLTextAreaElement).value).toBe('结果')

    // 相位继续停留 completed、结果未变：不重复追加
    await wrapper.setProps({ voicePhase: 'completed', voiceResultText: '结果' })
    expect((input.element as HTMLTextAreaElement).value).toBe('结果')

    // start 清空结果后：不回填空串
    await wrapper.setProps({ voicePhase: 'recording', voiceResultText: '' })
    expect((input.element as HTMLTextAreaElement).value).toBe('结果')
  })

  it('可重试失败在错误行渲染重试入口', async () => {
    const wrapper = mount(Composer, {
      props: { ...baseProps, errorMessage: '识别失败', voicePhase: 'failed', voiceRetryable: true },
    })
    expect(wrapper.find('[data-testid="nest-voice-retry"]').exists()).toBe(true)
    await wrapper.find('[data-testid="nest-voice-retry"]').trigger('click')
    expect(wrapper.emitted('voice-retry')).toHaveLength(1)

    const noRetry = mount(Composer, {
      props: { ...baseProps, errorMessage: '识别失败', voicePhase: 'failed' },
    })
    expect(noRetry.find('[data-testid="nest-voice-retry"]').exists()).toBe(false)
  })
})

describe('composeMessageText', () => {
  it('无附件时返回去空白原文', () => {
    expect(composeMessageText('  hi  ', [])).toBe('hi')
    expect(composeMessageText('   ', [])).toBe('')
  })

  it('附件以分隔块内联并带文件名', () => {
    const content = composeMessageText('总结一下', [
      { id: '1', path: '/tmp/a.md', name: 'a.md', size: 5, content: 'AAA\n' },
      { id: '2', path: '/tmp/b.txt', name: 'b.txt', size: 5, content: 'BBB' },
    ])
    expect(content).toBe('总结一下\n\n--- 附件: a.md ---\nAAA\n\n--- 附件: b.txt ---\nBBB')
  })

  it('只有附件时消息正文就是附件块', () => {
    const content = composeMessageText('   ', [
      { id: '1', path: '/tmp/a.md', name: 'a.md', size: 5, content: 'AAA' },
    ])
    expect(content).toBe('--- 附件: a.md ---\nAAA')
  })
})
