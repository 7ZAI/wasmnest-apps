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

  it('按传入位置落点，并在拖动头部后上报新位置', async () => {
    const wrapper = mount(QuickPanel, {
      props: { ...baseProps, position: { x: 100, y: 120 } },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()
    const style = wrapper.attributes('style') ?? ''
    expect(style).toContain('left: 100px')
    expect(style).toContain('top: 120px')

    const head = wrapper.get('[data-testid="nest-quickpanel-drag"]')
    await head.trigger('pointerdown', { button: 0, clientX: 10, clientY: 10 })
    await head.trigger('pointermove', { clientX: 60, clientY: 40 })
    await head.trigger('pointerup', { clientX: 60, clientY: 40 })
    const moves = wrapper.emitted('move')
    expect(moves?.[moves.length - 1]).toEqual([50, 30])

    wrapper.unmount()
  })

  it('头部按钮上的按下不启动拖动', async () => {
    const wrapper = mount(QuickPanel, { props: baseProps, attachTo: document.body })
    const close = wrapper.get('[data-testid="nest-quickpanel-close"]')
    await close.trigger('pointerdown', { button: 0, clientX: 10, clientY: 10 })
    await close.trigger('pointermove', { clientX: 60, clientY: 40 })
    await close.trigger('pointerup', { clientX: 60, clientY: 40 })
    expect(wrapper.emitted('move')).toBeUndefined()
    wrapper.unmount()
  })

  it('拖动手柄支持方向键移动并通过 live region 播报', async () => {
    const wrapper = mount(QuickPanel, {
      props: { ...baseProps, position: { x: 100, y: 120 } },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()
    const drag = wrapper.get('[data-testid="nest-quickpanel-drag"]')
    await drag.trigger('keydown', { key: 'ArrowRight' })
    await wrapper.vm.$nextTick()

    const moves = wrapper.emitted('move')
    expect(moves?.[moves.length - 1]).toEqual([115, 120])
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('assistant.float.moved')
    wrapper.unmount()
  })
})
