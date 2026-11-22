/**
 * 右键菜单：视口定位、键盘索引、单实例状态、组件关闭与禁用态
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import ContextMenu from '@/components/ui/ContextMenu.vue'
import {
  __resetContextMenuForTest,
  clampMenuRect,
  firstEnabledIndex,
  lastEnabledIndex,
  nextEnabledIndex,
  useContextMenu,
  type ContextMenuItem,
  type ContextMenuRequest,
} from '@/composables/useContextMenu'

function request(overrides: Partial<ContextMenuRequest> = {}): ContextMenuRequest {
  return {
    x: 10,
    y: 10,
    label: 'menu',
    items: [],
    estimated: { width: 160, height: 80 },
    ...overrides,
  }
}

function items(): ContextMenuItem[] {
  return [
    { id: 'a', label: 'A', testId: 'item-a', onSelect: () => {} },
    {
      id: 'b',
      label: 'B',
      testId: 'item-b',
      disabled: true,
      disabledHint: 'unavailable',
      onSelect: () => {},
    },
    { id: 'c', label: 'C', testId: 'item-c', onSelect: () => {} },
  ]
}

describe('clampMenuRect', () => {
  it('空间足够时保持原坐标', () => {
    expect(clampMenuRect(request({ x: 100, y: 100 }), { width: 1024, height: 768 })).toEqual({
      left: 100,
      top: 100,
      flippedX: false,
      flippedY: false,
    })
  })

  it('右侧 / 下方越界时翻转', () => {
    const rect = clampMenuRect(request({ x: 900, y: 700 }), { width: 1024, height: 768 })
    expect(rect.flippedX).toBe(true)
    expect(rect.flippedY).toBe(true)
    expect(rect.left).toBe(740)
    expect(rect.top).toBe(620)
  })

  it('左 / 上越界时贴边', () => {
    const rect = clampMenuRect(request({ x: 2, y: 1 }), { width: 1024, height: 768 })
    expect(rect.left).toBe(8)
    expect(rect.top).toBe(8)
  })

  it('真实尺寸校正后重新翻转', () => {
    const rect = clampMenuRect(
      request({ x: 800, y: 600, estimated: { width: 80, height: 40 } }),
      { width: 1024, height: 768 },
      { width: 300, height: 220 },
    )
    expect(rect.flippedX).toBe(true)
    expect(rect.flippedY).toBe(true)
    expect(rect.left).toBe(500)
    expect(rect.top).toBe(380)
  })

  it('视口小于菜单时仍落在边距内', () => {
    const rect = clampMenuRect(
      request({ x: 50, y: 50 }),
      { width: 120, height: 100 },
      { width: 200, height: 200 },
    )
    expect(rect.left).toBe(8)
    expect(rect.top).toBe(8)
  })
})

describe('键盘索引', () => {
  it('方向键循环并跳过禁用项', () => {
    const list = items()
    expect(nextEnabledIndex(list, 0, 1)).toBe(2)
    expect(nextEnabledIndex(list, 2, 1)).toBe(0)
    expect(nextEnabledIndex(list, 0, -1)).toBe(2)
    expect(firstEnabledIndex(list)).toBe(0)
    expect(lastEnabledIndex(list)).toBe(2)
  })

  it('全部禁用时返回 -1', () => {
    const list = [
      { id: 'a', label: 'A', testId: 'a', disabled: true, onSelect: () => {} },
      { id: 'b', label: 'B', testId: 'b', disabled: true, onSelect: () => {} },
    ]
    expect(nextEnabledIndex(list, 0, 1)).toBe(-1)
    expect(firstEnabledIndex(list)).toBe(-1)
    expect(lastEnabledIndex(list)).toBe(-1)
  })
})

describe('useContextMenu 单实例', () => {
  beforeEach(() => __resetContextMenuForTest())

  it('新菜单关闭旧菜单，close 触发焦点归还', () => {
    const firstFocus = vi.fn()
    const secondFocus = vi.fn()
    const menu = useContextMenu()

    menu.open(request({ label: 'first', restoreFocus: firstFocus }))
    expect(menu.active.value?.label).toBe('first')
    menu.open(request({ label: 'second', restoreFocus: secondFocus }))
    expect(firstFocus).toHaveBeenCalledTimes(1)
    expect(menu.active.value?.label).toBe('second')
    menu.close()
    expect(secondFocus).toHaveBeenCalledTimes(1)
    expect(menu.active.value).toBeNull()
  })
})

describe('ContextMenu 组件', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    __resetContextMenuForTest()
    document.body.innerHTML = ''
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  function mountMenu(select = vi.fn()) {
    const list: ContextMenuItem[] = [
      { id: 'a', label: 'A', testId: 'item-a', onSelect: select },
      {
        id: 'b',
        label: 'B',
        testId: 'item-b',
        disabled: true,
        disabledHint: 'unavailable',
        onSelect: vi.fn(),
      },
    ]
    wrapper = mount(ContextMenu, {
      props: { open: true, x: 20, y: 20, label: 'menu', items: list },
      attachTo: document.body,
    })
    return { list, select }
  }

  it('渲染菜单与禁用态，首项获得焦点', async () => {
    mountMenu()
    await flushPromises()
    await nextTick()

    const menu = document.querySelector('[data-testid="context-menu"]')
    expect(menu).not.toBeNull()
    expect(menu?.getAttribute('role')).toBe('menu')
    const disabled = document.querySelector('[data-testid="item-b"]')
    expect(disabled?.getAttribute('aria-disabled')).toBe('true')
    expect(disabled?.getAttribute('title')).toBe('unavailable')
    expect(document.activeElement).toBe(document.querySelector('[data-testid="item-a"]'))
  })

  it('点击可执行项先关闭再执行；禁用项无动作', async () => {
    const { select } = mountMenu()
    await flushPromises()

    ;(document.querySelector('[data-testid="item-b"]') as HTMLElement).click()
    expect(select).not.toHaveBeenCalled()

    ;(document.querySelector('[data-testid="item-a"]') as HTMLElement).click()
    expect(wrapper!.emitted('close')).toHaveLength(1)
    expect(select).toHaveBeenCalledTimes(1)
  })

  it('Esc 与外部指针按下都关闭菜单', async () => {
    mountMenu()
    await flushPromises()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper!.emitted('close')).toHaveLength(1)

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await nextTick()
    expect(wrapper!.emitted('close')).toHaveLength(2)
  })
})
