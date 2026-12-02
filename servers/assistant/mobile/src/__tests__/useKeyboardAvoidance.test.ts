/**
 * 移动端键盘避让单测
 *
 * 覆盖双通道：visualViewport 视口收缩 / safeAreaChanged 插件事件，
 * 以及键盘收起时回落到系统底部安全区。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import {
  KEYBOARD_VISIBLE_THRESHOLD,
  useKeyboardAvoidance,
} from '../composables/useKeyboardAvoidance'

function mountKeyboard(safeBottom = 0) {
  const safeArea = ref<{ bottom?: number; navigationBar?: number } | undefined>({
    bottom: safeBottom,
  })
  const keyboardInfo = ref<{ keyboardHeight: number; isVisible: boolean } | undefined>(undefined)
  let expose: ReturnType<typeof useKeyboardAvoidance> | null = null
  const wrapper = mount(
    defineComponent({
      setup() {
        expose = useKeyboardAvoidance({ safeArea, keyboardInfo })
        return () => null
      },
    }),
  )
  return { wrapper, safeArea, keyboardInfo, get: () => expose! }
}

const originalInnerHeight = window.innerHeight
const originalVisualViewport = window.visualViewport

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { value: 1000, configurable: true })
})

afterEach(() => {
  Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true })
  Object.defineProperty(window, 'visualViewport', {
    value: originalVisualViewport,
    configurable: true,
  })
})

describe('visualViewport 通道', () => {
  it('should_reportKeyboardOffset_when_viewportShrinks', async () => {
    let height = 1000
    const viewport = new EventTarget() as EventTarget & { height: number }
    Object.defineProperty(viewport, 'height', {
      get: () => height,
    })
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true })
    const { wrapper, get } = mountKeyboard()

    height = 700
    viewport.dispatchEvent(new Event('resize'))
    await nextTick()

    expect(get().bottomInset.value).toBe(300)
    wrapper.unmount()
  })

  it('should_ignoreSmallViewportChanges_when_belowThreshold', async () => {
    let height = 1000
    const viewport = new EventTarget() as EventTarget & { height: number }
    Object.defineProperty(viewport, 'height', {
      get: () => height,
    })
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true })
    const { wrapper, get } = mountKeyboard(24)

    height = 1000 - KEYBOARD_VISIBLE_THRESHOLD
    viewport.dispatchEvent(new Event('resize'))
    await nextTick()

    expect(get().bottomInset.value).toBe(24)
    wrapper.unmount()
  })
})

describe('safeAreaChanged 通道', () => {
  it('should_reportKeyboardHeight_when_pluginReportsVisible', async () => {
    const { wrapper, get } = mountKeyboard()

    window.dispatchEvent(
      new CustomEvent('safeAreaChanged', {
        detail: { keyboardHeight: 320, keyboardVisible: true },
      }),
    )
    await nextTick()

    expect(get().bottomInset.value).toBe(320)
    wrapper.unmount()
  })

  it('should_fallBackToSafeArea_when_keyboardHidden', async () => {
    const { wrapper, get } = mountKeyboard(24)

    window.dispatchEvent(
      new CustomEvent('safeAreaChanged', {
        detail: { keyboardHeight: 320, keyboardVisible: true },
      }),
    )
    await nextTick()
    expect(get().bottomInset.value).toBe(320)

    window.dispatchEvent(
      new CustomEvent('safeAreaChanged', {
        detail: { keyboardHeight: 0, keyboardVisible: false },
      }),
    )
    await nextTick()
    expect(get().bottomInset.value).toBe(24)
    wrapper.unmount()
  })

  it('should_preferInjectedKeyboardInfo_when_hostProvidesIt', async () => {
    const { wrapper, keyboardInfo, get } = mountKeyboard(24)

    keyboardInfo.value = { keyboardHeight: 280, isVisible: true }
    await nextTick()

    expect(get().bottomInset.value).toBe(280)
    wrapper.unmount()
  })
})
