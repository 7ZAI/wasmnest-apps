/**
 * 浮层 / 菜单的外部关闭
 *
 * 统一处理指针按下（捕获阶段）、Esc、窗口失焦与祖先滚动。命中浮层内部或其祖先
 * 时忽略，避免点自身内容被误关。关闭回调由调用方负责焦点归还。
 */
import { onBeforeUnmount, onMounted, type Ref } from 'vue'

export interface DismissablePopoverOptions {
  isOpen: Ref<boolean>
  onClose: () => void
  /** 视为「内部」的容器（可多个）；点在其中任意一个内忽略 */
  inside?: () => (HTMLElement | null)[]
  restoreFocus?: () => void
  /** 滚动时是否关闭（默认 true） */
  closeOnScroll?: boolean
}

function containsAny(target: EventTarget | null, containers: (HTMLElement | null)[]): boolean {
  if (!(target instanceof Node)) return false
  return containers.some(
    (container) => container && (container === target || container.contains(target)),
  )
}

export function useDismissablePopover(options: DismissablePopoverOptions): void {
  const closeOnScroll = options.closeOnScroll !== false

  function onPointerDown(event: PointerEvent): void {
    if (!options.isOpen.value) return
    // 右键按下用于打开另一个菜单，不算「点外部」
    if (event.button === 2) return
    if (containsAny(event.target, options.inside?.() ?? [])) return
    options.onClose()
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !options.isOpen.value) return
    event.preventDefault()
    options.onClose()
  }

  function onWindowBlur(): void {
    if (options.isOpen.value) options.onClose()
  }

  function onScroll(event: Event): void {
    if (!closeOnScroll || !options.isOpen.value) return
    if (containsAny(event.target, options.inside?.() ?? [])) return
    options.onClose()
  }

  onMounted(() => {
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeydown)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', onWindowBlur)
  })

  onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('keydown', onKeydown)
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('blur', onWindowBlur)
  })
}
