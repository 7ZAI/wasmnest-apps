import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import QuickPanel from '@nest-shared/components/QuickPanel.vue'

const t = (key: string): string => key

const baseProps = {
  messages: [],
  streaming: false,
  mascotState: 'idle' as const,
  t,
}

describe('QuickPanel', () => {
  it('以非模态 dialog 语义渲染并含输入区', () => {
    const wrapper = mount(QuickPanel, { props: baseProps })
    expect(wrapper.attributes('role')).toBe('dialog')
    expect(wrapper.attributes('aria-modal')).toBe('false')
    expect(wrapper.find('[data-testid="nest-composer-send"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nest-quickpanel-close"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nest-quickpanel-expand"]').exists()).toBe(true)
  })

  it('小窗不出现设置、记忆、审计管理入口', () => {
    const wrapper = mount(QuickPanel, { props: baseProps })
    expect(wrapper.find('[data-testid="nest-open-settings"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="nest-open-memory"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="nest-open-audit"]').exists()).toBe(false)
  })

  it('面板内焦点按 Esc 关闭小窗', async () => {
    const wrapper = mount(QuickPanel, { props: baseProps, attachTo: document.body })
    wrapper.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('外部对话框焦点按 Esc 不关闭小窗', () => {
    const wrapper = mount(QuickPanel, { props: baseProps, attachTo: document.body })
    const external = document.createElement('button')
    document.body.appendChild(external)
    external.focus()
    external.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toBeUndefined()
    wrapper.unmount()
    external.remove()
  })
})