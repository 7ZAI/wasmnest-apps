/**
 * 自绘弹层的键盘与焦点契约。
 *
 * 应用禁用系统原生 `<dialog>`（弹层不吃主题 token），因此缺少原生模态自带的
 * 焦点包含、Esc 关闭与焦点归还。本组合函数把这三件事收敛成一份实现，
 * 供 Modal / BottomSheet / 配对码弹窗共用：
 *
 * - 打开：记住触发元素，把焦点移入弹层（首个可聚焦控件，否则面板本身）；
 * - 打开期间：Tab / Shift+Tab 在弹层内循环，Esc 触发关闭；
 * - 关闭 / 卸载：把焦点还给触发元素，避免键盘用户落回页面顶部。
 *
 * 不做滚动锁：应用根是固定高度、内容区内部滚动，锁 body 反而会改变布局。
 */
import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export interface DialogA11yOptions {
  /** 弹层是否打开（通常是 `() => props.modelValue`） */
  open: () => boolean
  /** 请求关闭（Esc / 平台返回） */
  onDismiss: () => void
  /** 是否允许 Esc 关闭（例如提交中禁用） */
  dismissible?: () => boolean
  /** 弹层面板元素；不传则由本函数创建并返回 */
  panelRef?: Ref<HTMLElement | null>
  /** 打开时的首选焦点（例如表单的第一个字段）；缺省取首个可聚焦控件 */
  initialFocus?: () => HTMLElement | null
}

export function useDialogA11y(options: DialogA11yOptions) {
  const panel = options.panelRef ?? ref<HTMLElement | null>(null)
  let restoreFocus: HTMLElement | null = null
  let listening = false

  function dismissible(): boolean {
    return options.dismissible ? options.dismissible() : true
  }

  function focusables(): HTMLElement[] {
    const root = panel.value
    if (!root) return []
    return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!options.open()) return

    if (event.key === 'Escape') {
      if (!dismissible()) return
      event.preventDefault()
      options.onDismiss()
      return
    }

    if (event.key !== 'Tab') return
    const list = focusables()
    if (list.length === 0) {
      event.preventDefault()
      panel.value?.focus()
      return
    }

    const first = list[0]
    const last = list[list.length - 1]
    const active = document.activeElement as HTMLElement | null
    const inside = active ? panel.value?.contains(active) === true : false

    if (event.shiftKey) {
      if (!inside || active === first || active === panel.value) {
        event.preventDefault()
        last.focus()
      }
      return
    }

    if (!inside || active === last || active === panel.value) {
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
    options.open,
    async (open) => {
      if (open) {
        restoreFocus = document.activeElement as HTMLElement | null
        listen()
        await nextTick()
        const list = focusables()
        ;(options.initialFocus?.() ?? list[0] ?? panel.value)?.focus()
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

  return { panelRef: panel }
}
