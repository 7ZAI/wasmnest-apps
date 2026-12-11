/**
 * 壳级全局浮层：浮球 / 小窗 / 位置 / 前台态
 */
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AssistantOverlay from '@nest-shared/components/AssistantOverlay.vue'
import type { NestPrefsAdapter, NestPreferences } from '@nest-shared/ui/prefs'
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

function makePrefs(initial: NestPreferences = {}): NestPrefsAdapter {
  return {
    read: vi.fn(async () => initial),
    write: vi.fn(async () => {}),
  }
}

function mountOverlay(
  overrides: Partial<{ position: { x: number; y: number }; prefs: NestPrefsAdapter }> = {},
) {
  const onPositionChange = vi.fn()
  const openFullView = vi.fn()
  const prefs = overrides.prefs ?? makePrefs()
  const wrapper = mount(AssistantOverlay, {
    attachTo: document.body,
    props: {
      invoke: makeInvoke(),
      subscribe: () => () => {},
      t,
      lang: 'zh-CN',
      prefs,
      overlay: {
        api: '1',
        position: overrides.position ?? { x: 1, y: 1 },
        ballSize: 52,
        onPositionChange,
        openFullView,
      },
    },
  })
  return { wrapper, onPositionChange, openFullView, prefs }
}

async function openPanel(wrapper: ReturnType<typeof mountOverlay>['wrapper']): Promise<void> {
  const ball = wrapper.find('[data-testid="nest-floatball"]')
  await ball.trigger('pointerdown', { clientX: 0, clientY: 0 })
  await ball.trigger('pointerup')
  await flushPromises()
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

  it('小窗按应用偏好恢复位置', async () => {
    const { wrapper } = mountOverlay({ prefs: makePrefs({ panel: { x: 120, y: 90 } }) })
    await flushPromises()
    await openPanel(wrapper)

    const style = wrapper.find('[data-testid="nest-quickpanel"]').attributes('style') ?? ''
    expect(style).toContain('left: 120px')
    expect(style).toContain('top: 90px')
  })

  it('拖动小窗头部后写回应用偏好', async () => {
    const { wrapper, prefs } = mountOverlay()
    await flushPromises()
    await openPanel(wrapper)

    const head = wrapper.get('[data-testid="nest-quickpanel-drag"]')
    await head.trigger('pointerdown', { button: 0, clientX: 10, clientY: 10 })
    await head.trigger('pointermove', { clientX: 210, clientY: 110 })
    await head.trigger('pointerup', { clientX: 210, clientY: 110 })
    await new Promise((resolve) => setTimeout(resolve, 250))

    expect(prefs.write).toHaveBeenCalledWith(expect.objectContaining({ panel: { x: 200, y: 100 } }))
  })

  it('非法小窗位置回退默认定位', async () => {
    const { wrapper } = mountOverlay({
      prefs: makePrefs({ panel: { x: Number.NaN, y: 10 } }),
    })
    await flushPromises()
    await openPanel(wrapper)

    const style = wrapper.find('[data-testid="nest-quickpanel"]').attributes('style') ?? ''
    expect(style).not.toContain('NaN')
  })
})
