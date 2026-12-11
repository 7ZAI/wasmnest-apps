/**
 * 工程文件工作区的标签与分屏纯状态机
 *
 * 所有函数不修改入参，返回新的状态对象，由调用方把结果赋给响应式引用。UI 层只
 * 负责渲染与事件，标签唯一性、激活回退、分屏合并等规则全部收敛在这里，便于单测
 * 穷举而不依赖组件挂载。
 */

export type PaneId = 'left' | 'right'

/**
 * 文件查看模式：源码 / Markdown 预览
 *
 * 模式按标签记在代码区（不是文件本身）：同一文件在左右两侧可以一边看预览、
 * 一边看源码；关闭标签后记忆随之丢弃。
 */
export type FileViewMode = 'source' | 'preview'

export interface FileTab {
  /** 相对项目根目录，`/` 分隔；同一侧唯一键 */
  path: string
  /** 末段文件名（含扩展名） */
  name: string
}

export interface PaneState {
  tabs: FileTab[]
  /** '' = 该侧空态 */
  activePath: string
}

export interface WorkspaceState {
  split: boolean
  activePane: PaneId
  left: PaneState
  right: PaneState
}

export function createWorkspaceState(): WorkspaceState {
  return {
    split: false,
    activePane: 'left',
    left: { tabs: [], activePath: '' },
    right: { tabs: [], activePath: '' },
  }
}

export function paneOf(state: WorkspaceState, pane: PaneId): PaneState {
  return pane === 'right' ? state.right : state.left
}

function cloneState(state: WorkspaceState): WorkspaceState {
  return {
    split: state.split,
    activePane: state.activePane,
    left: { tabs: [...state.left.tabs], activePath: state.left.activePath },
    right: { tabs: [...state.right.tabs], activePath: state.right.activePath },
  }
}

function withPane(state: WorkspaceState, pane: PaneId, next: PaneState): WorkspaceState {
  const cloned = cloneState(state)
  if (pane === 'right') cloned.right = next
  else cloned.left = next
  return cloned
}

function normalizeActive(tabs: FileTab[], activePath: string): string {
  if (tabs.length === 0) return ''
  if (tabs.some((tab) => tab.path === activePath)) return activePath
  return tabs[0]?.path ?? ''
}

/** 在一侧打开文件：已存在只激活，不重复追加 */
export function openInPane(state: WorkspaceState, pane: PaneId, tab: FileTab): WorkspaceState {
  const current = paneOf(state, pane)
  const exists = current.tabs.some((item) => item.path === tab.path)
  const tabs = exists ? [...current.tabs] : [...current.tabs, { ...tab }]
  return withPane(state, pane, { tabs, activePath: tab.path })
}

/** 激活某侧已存在的标签；路径不存在时保持原激活 */
export function activateInPane(state: WorkspaceState, pane: PaneId, path: string): WorkspaceState {
  const current = paneOf(state, pane)
  if (!current.tabs.some((tab) => tab.path === path)) return cloneState(state)
  return withPane(state, pane, { tabs: [...current.tabs], activePath: path })
}

/** 关闭标签：关闭激活项时右邻优先、左邻兜底；关闭非激活项不改变激活 */
export function closeTabAt(state: WorkspaceState, pane: PaneId, path: string): WorkspaceState {
  const current = paneOf(state, pane)
  const index = current.tabs.findIndex((tab) => tab.path === path)
  if (index < 0) return cloneState(state)

  const tabs = current.tabs.filter((tab) => tab.path !== path)
  let activePath = current.activePath
  if (current.activePath === path) {
    activePath = tabs[index]?.path ?? tabs[index - 1]?.path ?? ''
  }
  return withPane(state, pane, { tabs, activePath: normalizeActive(tabs, activePath) })
}

/** 关闭其他标签（保留目标） */
export function closeOthersInPane(
  state: WorkspaceState,
  pane: PaneId,
  path: string,
): WorkspaceState {
  const current = paneOf(state, pane)
  const target = current.tabs.find((tab) => tab.path === path)
  if (!target) return cloneState(state)
  return withPane(state, pane, { tabs: [{ ...target }], activePath: target.path })
}

/** 关闭目标标签右侧的全部标签 */
export function closeRightInPane(
  state: WorkspaceState,
  pane: PaneId,
  path: string,
): WorkspaceState {
  const current = paneOf(state, pane)
  const index = current.tabs.findIndex((tab) => tab.path === path)
  if (index < 0 || index === current.tabs.length - 1) return cloneState(state)

  const tabs = current.tabs.slice(0, index + 1)
  const activePath = tabs.some((tab) => tab.path === current.activePath) ? current.activePath : path
  return withPane(state, pane, { tabs, activePath })
}

/** 清空某一侧；分屏形态保持不变 */
export function closeAllInPane(state: WorkspaceState, pane: PaneId): WorkspaceState {
  return withPane(state, pane, { tabs: [], activePath: '' })
}

function findTab(state: WorkspaceState, path: string): FileTab | undefined {
  return (
    state.left.tabs.find((tab) => tab.path === path) ??
    state.right.tabs.find((tab) => tab.path === path)
  )
}

function baseName(path: string): string {
  return path.split('/').pop() || path
}

/** 创建左右分屏：右侧打开当前文件并激活右侧；已分屏时不创建第三侧 */
export function splitWith(state: WorkspaceState, path: string): WorkspaceState {
  if (state.split || !path) return cloneState(state)
  const tab = findTab(state, path) ?? { path, name: baseName(path) }
  const cloned = cloneState(state)
  cloned.split = true
  cloned.activePane = 'right'
  cloned.right = { tabs: [{ ...tab }], activePath: tab.path }
  return cloned
}

/** 取消分屏：右侧标签按序并入左侧去重，右侧激活项成为左侧激活项 */
export function mergeSplit(state: WorkspaceState): WorkspaceState {
  if (!state.split) return cloneState(state)

  const merged = [...state.left.tabs]
  for (const tab of state.right.tabs) {
    if (!merged.some((item) => item.path === tab.path)) merged.push({ ...tab })
  }

  const rightActive = state.right.activePath
  const activePath =
    rightActive && merged.some((tab) => tab.path === rightActive)
      ? rightActive
      : normalizeActive(merged, state.left.activePath)

  return {
    split: false,
    activePane: 'left',
    left: { tabs: merged, activePath },
    right: { tabs: [], activePath: '' },
  }
}

/** 切换活动侧；单屏时恒为左侧 */
export function setActivePane(state: WorkspaceState, pane: PaneId): WorkspaceState {
  const cloned = cloneState(state)
  cloned.activePane = state.split ? pane : 'left'
  return cloned
}

/**
 * 从文件树打开文件时的落点：分屏时若文件只存在于右侧则落在右侧，否则落在活动侧；
 * 单屏恒为左侧。
 */
export function resolveOpenTarget(state: WorkspaceState, path: string): PaneId {
  if (!state.split) return 'left'
  const inLeft = state.left.tabs.some((tab) => tab.path === path)
  const inRight = state.right.tabs.some((tab) => tab.path === path)
  if (!inLeft && inRight) return 'right'
  return state.activePane
}

export function canCloseRight(state: WorkspaceState, pane: PaneId, path: string): boolean {
  const tabs = paneOf(state, pane).tabs
  const index = tabs.findIndex((tab) => tab.path === path)
  return index >= 0 && index < tabs.length - 1
}

export function canCloseOthers(state: WorkspaceState, pane: PaneId): boolean {
  return paneOf(state, pane).tabs.length > 1
}
