/**
 * 壳级全局浮层：浮球 / 小窗 / 位置 / 前台态
 */
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AssistantOverlay from '@nest-shared/components/AssistantOverlay.vue'
import type { NestPrefsAdapter } from '@nest-shared/ui/prefs'
import type { AssistantInvoke } from '@nest-shared/types'

const t = (key: string): string => key

function makeInvoke(): AssistantInvoke {
  return vi.fn(async (command: string) => {
    if (command === 'assistant.crypto-init') return { ok: true }
    if (command === 'assistant.providers-list') return { providers: [] }
    if (command === 'assistant.conversations-list') {
      return {
        conversations: [
          {
            id: 'nest-companion',
            title: '长期陪伴',
            kind: 'companion',
            createdAt: '0',
            updatedAt: '0',
            archived: false,
          },
        ],
      }
    }
    if (command === 'assistant.messages-list') return { messages: [] }
    if (command === 'assistant.messages-count') return { count: 0 }
    if (command === 'assistant.settings-get') return { value: null }
    return {}
  }) as AssistantInvoke
}

function makePrefs(): NestPrefsAdapter {
  return {
    read: vi.fn(async () => ({ viewMode: 'panel' as const })),
    write: vi.fn(async () => {}),
  }
}

function mountOverlay(overrides: Partial<{ position: { x: number; y: number } }> = {}) {
  const onPositionChange = vi.fn()
  const openFullView = vi.fn()
  const wrapper = mount(AssistantOverlay, {
    attachTo: document.body,
    props: {
      invoke: makeInvoke(),
      subscribe: () => () => {},
      t,
      lang: 'zh-CN',
      prefs: makePrefs(),
      overlay: {
        api: '1',
        position: overrides.position ?? { x: 1, y: 1 },
        ballSize: 52,
        onPositionChange,
        openFullView,
      },
    },
  })
  return { wrapper, onPositionChange, openFullView }
}

describe('AssistantOverlay（全局浮层）', () => {
  it('装载后显示浮球；点击开合小窗', async () => {
    const { wrapper } = mountOverlay()
    await flushPromises()

    const ball = wrapper.find('[data-testid="nest-floatball"]')
    expect(ball.exists()).toBe(true)
    expect(wrapper.find('[data-testid="nest-quickpanel"]').exists()).toBe(false)

    await ball.trigger('pointerdown', { clientX: 0, clientY: 0 })
    await ball.trigger('pointerup')
    expect(wrapper.find('[data-testid="nest-quickpanel"]').exists()).toBe(true)

    await wrapper.find('[data-testid="nest-quickpanel-close"]').trigger('click')
    expect(wrapper.find('[data-testid="nest-quickpanel"]').exists()).toBe(false)
  })

  it('展开整页交给壳路由（不自行跳转）', async () => {
    const { wrapper, openFullView } = mountOverlay()
    await flushPromises()
    await wrapper.find('[data-testid="nest-floatball"]').trigger('pointerdown', {
      clientX: 0,
      clientY: 0,
    })
    await wrapper.find('[data-testid="nest-floatball"]').trigger('pointerup')
    await wrapper.find('[data-testid="nest-quickpanel-expand"]').trigger('click')
    expect(openFullView).toHaveBeenCalledTimes(1)
  })

  it('前台态 false 时整个浮层隐藏', async () => {
    const { wrapper } = mountOverlay()
    await flushPromises()
    ;(wrapper.vm as unknown as { setActive: (active: boolean) => void }).setActive(false)
    await flushPromises()
    expect(wrapper.find('[data-testid="nest-floatball"]').isVisible()).toBe(false)
  })

  it('位置来自宿主归一化坐标（右下）', async () => {
    const { wrapper } = mountOverlay({ position: { x: 1, y: 1 } })
    await flushPromises()
    const ball = wrapper.find('[data-testid="nest-floatball"]')
    const style = ball.attributes('style') ?? ''
    expect(style).toContain('left:')
    expect(style).toContain('top:')
  })
})