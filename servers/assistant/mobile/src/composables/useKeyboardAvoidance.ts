/**
 * 移动端键盘避让
 *
 * 双通道检测系统键盘高度，兼容不同 Android WebView：
 * - visualViewport：键盘弹出时视口高度缩小，按 resize / scroll 逐帧跟踪；
 * - safeAreaChanged：宿主 edge-to-edge 插件派发的 DOM 事件，部分 WebView
 *   的 visualViewport 不触发时用它兜底。
 *
 * 键盘可见时返回键盘遮挡高度，否则返回系统底部安全区高度（导航条 / 手势条）。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/** 判定键盘可见的最小偏移（px）：避免浏览器工具栏等小幅变化被当成键盘 */
export const KEYBOARD_VISIBLE_THRESHOLD = 10

export interface KeyboardInsetSources {
  /** 宿主注入的安全区（bottom / navigationBar 取其一） */
  safeArea?: Ref<{ bottom?: number; navigationBar?: number } | undefined>
  /** 宿主注入的键盘信息（与 safeAreaChanged 同源，作为可选通道） */
  keyboardInfo?: Ref<{ keyboardHeight: number; isVisible: boolean } | undefined>
}

export function useKeyboardAvoidance(sources: KeyboardInsetSources = {}) {
  const fullLayoutHeight = ref(window.innerHeight)
  const viewportHeight = ref(window.visualViewport?.height ?? window.innerHeight)
  const pluginKeyboardHeight = ref(0)

  const visualViewportOffset = computed(() => {
    const offset = fullLayoutHeight.value - viewportHeight.value
    return offset > KEYBOARD_VISIBLE_THRESHOLD ? offset : 0
  })

  const keyboardOffset = computed(() => {
    if (visualViewportOffset.value > 0) return visualViewportOffset.value
    const injected = sources.keyboardInfo?.value
    const injectedHeight = injected?.isVisible ? injected.keyboardHeight : 0
    const offset = Math.max(pluginKeyboardHeight.value, injectedHeight)
    return offset > KEYBOARD_VISIBLE_THRESHOLD ? offset : 0
  })

  const safeBottom = computed(() => {
    const safe = sources.safeArea?.value
    return safe?.bottom || safe?.navigationBar || 0
  })

  /** 键盘弹出时抬到键盘上沿；收起时保留系统底部安全区 */
  const bottomInset = computed(() =>
    keyboardOffset.value > 0 ? keyboardOffset.value : safeBottom.value,
  )

  function onVisualViewportChange(): void {
    const viewport = window.visualViewport
    if (!viewport) return
    if (keyboardOffset.value <= KEYBOARD_VISIBLE_THRESHOLD) {
      fullLayoutHeight.value = window.innerHeight
    }
    viewportHeight.value = viewport.height
  }

  function onSafeAreaChanged(event: Event): void {
    const detail = (event as CustomEvent<{ keyboardHeight?: number; keyboardVisible?: boolean }>)
      .detail
    pluginKeyboardHeight.value =
      detail?.keyboardVisible && typeof detail.keyboardHeight === 'number'
        ? detail.keyboardHeight
        : 0
  }

  watch(
    () => sources.keyboardInfo?.value,
    (info) => {
      if (!info) return
      pluginKeyboardHeight.value = info.isVisible ? info.keyboardHeight : 0
    },
    { deep: true },
  )

  onMounted(() => {
    window.visualViewport?.addEventListener('resize', onVisualViewportChange)
    window.visualViewport?.addEventListener('scroll', onVisualViewportChange)
    window.addEventListener('safeAreaChanged', onSafeAreaChanged as EventListener)
  })

  onBeforeUnmount(() => {
    window.visualViewport?.removeEventListener('resize', onVisualViewportChange)
    window.visualViewport?.removeEventListener('scroll', onVisualViewportChange)
    window.removeEventListener('safeAreaChanged', onSafeAreaChanged as EventListener)
  })

  return { keyboardOffset, bottomInset }
}
