/**
 * 自绘弹窗的键盘与焦点契约。
 *
 * 桌面的 Agent Hub 弹窗禁用原生 `<dialog>`（主题 token 与宿主壳统一），因此
 * 焦点包含、Esc 关闭与焦点归还需要显式实现：打开时把焦点移入面板首个可聚焦
 * 控件，Tab / Shift+Tab 在面板内循环，关闭后把焦点还给触发元素。
 */
import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue'

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function useModalFocus(
  open: () => boolean,
  panelRef: Ref<HTMLElement | null>,
  onClose: () => void,
): void {
  let restoreFocus: HTMLElement | null = null
  let listening = false

  function focusables(): HTMLElement[] {
    const panel = panelRef.value
    if (!panel) return []
    return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!open()) return

    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }

    if (event.key !== 'Tab') return
    const list = focusables()
    if (list.length === 0) {
      event.preventDefault()
      panelRef.value?.focus()
      return
    }

    const first = list[0]
    const last = list[list.length - 1]
    const active = document.activeElement as HTMLElement | null
    const inside = active ? panelRef.value?.contains(active) === true : false

    if (event.shiftKey) {
      if (!inside || active === first || active === panelRef.value) {
        event.preventDefault()
        last.focus()
      }
      return
    }

    if (!inside || active === last || active === panelRef.value) {
      event.preventDefault()
      first.focus()
    }
  }

  function listen(): void {
    if (listening) return
    document.addEventListener('keydown', onKeydown)
    listening = true
  }

  function unlisten(): void {
    if (!listening) return
    document.removeEventListener('keydown', onKeydown)
    listening = false
  }

  watch(
    open,
    async (value) => {
      if (value) {
        restoreFocus = document.activeElement as HTMLElement | null
        listen()
        await nextTick()
        const list = focusables()
        ;(list[0] ?? panelRef.value)?.focus()
        return
      }
      unlisten()
      restoreFocus?.focus?.()
      restoreFocus = null
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    unlisten()
    restoreFocus?.focus?.()
    restoreFocus = null
  })
}