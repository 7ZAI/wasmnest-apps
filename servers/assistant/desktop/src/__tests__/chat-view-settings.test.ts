/**
 * 整页设置抽屉：覆盖式侧滑、模态语义、返回键与焦点归还。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import ChatView from '@nest-shared/components/ChatView.vue'
import type { AssistantInvoke } from '@nest-shared/types'

const t = (key: string): string => key

function makeInvoke(): AssistantInvoke {
  return vi.fn(async (command: string) => {
    if (command === 'assistant.crypto-init') return { ok: true }
    if (command === 'assistant.providers-list') return { providers: [] }
    if (command === 'assistant.conversations-list') return { conversations: [] }
    if (command === 'assistant.settings-get') return { value: null }
    return {}
  }) as AssistantInvoke
}

const mounted: VueWrapper[] = []

function mountChat(): VueWrapper {
  const wrapper = mount(ChatView, {
    attachTo: document.body,
    props: {
      invoke: makeInvoke(),
      subscribe: () => () => {},
      t,
      lang: 'zh-CN',
    },
  })
  mounted.push(wrapper)
  return wrapper
}

/** 等 Vue 过渡离开完成（测试环境无样式，Transition 在下一帧收尾） */
async function settleTransition(): Promise<void> {
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 40))
  await flushPromises()
}

async function openSettings(wrapper: VueWrapper) {
  const trigger = wrapper.get('[data-testid="nest-open-settings"]')
  ;(trigger.element as HTMLElement).focus()
  await trigger.trigger('click')
  await flushPromises()
  await wrapper.vm.$nextTick()
  return trigger
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('ChatView 设置抽屉', () => {
  it('以模态 dialog 语义覆盖对话区打开，背景侧栏与主区置为 inert', async () => {
    const wrapper = mountChat()
    await openSettings(wrapper)

    const layer = wrapper.get('[data-testid="nest-settings-layer"]')
    expect(layer.attributes('role')).toBe('dialog')
    expect(layer.attributes('aria-modal')).toBe('true')
    expect(layer.attributes('aria-label')).toBe('assistant.settings.title')
    expect(wrapper.find('[data-testid="nest-settings-close"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="nest-sidebar"]').attributes('inert')).toBeDefined()
    expect(wrapper.get('.nest-chat__main').attributes('inert')).toBeDefined()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="nest-settings-close"]').element)
  })

  it('Esc 关闭抽屉并把焦点还给触发按钮', async () => {
    const wrapper = mountChat()
    const trigger = await openSettings(wrapper)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settleTransition()

    expect(wrapper.find('[data-testid="nest-settings-layer"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="nest-sidebar"]').attributes('inert')).toBeUndefined()
    expect(document.activeElement).toBe(trigger.element)
  })

  it('平台返回键先关闭应用内的设置抽屉，栈空后交回宿主', async () => {
    const wrapper = mountChat()
    await openSettings(wrapper)

    const vm = wrapper.vm as unknown as { back: () => boolean }
    expect(vm.back()).toBe(true)
    await settleTransition()
    expect(wrapper.find('[data-testid="nest-settings-layer"]').exists()).toBe(false)
    expect(vm.back()).toBe(false)
  })

  it('关闭后仍保留抽屉合成层，只切 open 类并隔离交互', async () => {
    const wrapper = mountChat()
    await openSettings(wrapper)

    const layer = wrapper.get('.nest-chat__settings-layer')
    expect(layer.classes()).toContain('nest-chat__settings-layer--open')
    expect(layer.attributes('inert')).toBeUndefined()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settleTransition()

    const closed = wrapper.get('.nest-chat__settings-layer')
    expect(closed.classes()).not.toContain('nest-chat__settings-layer--open')
    expect(closed.attributes('inert')).toBeDefined()
    expect(closed.attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('[data-testid="nest-settings-layer"]').exists()).toBe(false)
  })
})
