/**
 * 右键菜单的共享状态、视口定位与键盘索引
 *
 * 菜单是单实例：文件树与标签栏都可能打开它，后开的先关掉旧的。定位先按估算尺寸
 * 计算，真实元素渲染后再用实测尺寸校正，避免缩放比例或长文案把菜单顶出视口。
 */
import { ref } from 'vue'

export interface ContextMenuItem {
  id: string
  label: string
  testId: string
  disabled?: boolean
  /** 禁用原因，仅用于 title 提示 */
  disabledHint?: string
  /** 破坏性动作使用危险色 */
  danger?: boolean
  separatorBefore?: boolean
  onSelect: () => void | Promise<void>
}

export interface ContextMenuRequest {
  x: number
  y: number
  label: string
  /** 菜单容器锚点（文件树 / 标签栏各自可区分）；缺省由组件使用 context-menu */
  testId?: string
  items: ContextMenuItem[]
  /** 首帧定位用的估算尺寸 */
  estimated: { width: number; height: number }
  /** 关闭后把焦点还给触发元素 */
  restoreFocus?: () => void
}

export interface MenuRect {
  left: number
  top: number
  flippedX: boolean
  flippedY: boolean
}

const VIEWPORT_MARGIN = 8

/** 右 / 下越界时翻转，翻转后仍越界则贴边钳制；返回视口内坐标 */
export function clampMenuRect(
  request: ContextMenuRequest,
  viewport: { width: number; height: number },
  actual?: { width: number; height: number },
): MenuRect {
  const size = actual ?? request.estimated
  let left = request.x
  let top = request.y
  let flippedX = false
  let flippedY = false

  if (left + size.width + VIEWPORT_MARGIN > viewport.width) {
    left = request.x - size.width
    flippedX = true
  }
  if (top + size.height + VIEWPORT_MARGIN > viewport.height) {
    top = request.y - size.height
    flippedY = true
  }

  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - VIEWPORT_MARGIN - size.width)
  const maxTop = Math.max(VIEWPORT_MARGIN, viewport.height - VIEWPORT_MARGIN - size.height)
  left = Math.min(Math.max(left, VIEWPORT_MARGIN), maxLeft)
  top = Math.min(Math.max(top, VIEWPORT_MARGIN), maxTop)

  return { left, top, flippedX, flippedY }
}

/** 按方向找下一个可执行项，首尾循环；没有可执行项时返回 -1 */
export function nextEnabledIndex(
  items: ContextMenuItem[],
  from: number,
  direction: 1 | -1,
): number {
  if (items.length === 0) return -1
  for (let step = 1; step <= items.length; step += 1) {
    const index = (from + direction * step + items.length * step) % items.length
    if (!items[index]?.disabled) return index
  }
  return -1
}

export function firstEnabledIndex(items: ContextMenuItem[]): number {
  return items.findIndex((item) => !item.disabled)
}

export function lastEnabledIndex(items: ContextMenuItem[]): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (!items[index]?.disabled) return index
  }
  return -1
}

const active = ref<ContextMenuRequest | null>(null)

function close(): void {
  const request = active.value
  active.value = null
  if (request?.restoreFocus) request.restoreFocus()
}

function open(request: ContextMenuRequest): void {
  if (active.value) close()
  active.value = request
}

/** 模块级共享实例：多处调用拿到同一份菜单状态 */
export function useContextMenu(): {
  active: typeof active
  open: (request: ContextMenuRequest) => void
  close: () => void
} {
  return { active, open, close }
}

/** 测试隔离：直接清空，不触发焦点恢复 */
export function __resetContextMenuForTest(): void {
  active.value = null
}
