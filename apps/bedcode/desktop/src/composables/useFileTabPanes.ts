/**
 * 工程文件的标签与分屏状态
 *
 * UI 只按 `state` 渲染；打开落点、激活回退、分屏创建 / 合并全部委托给纯状态机。
 * 状态只活在本次工作台会话里，切项目由调用方重置。
 */
import { computed, ref, type Ref } from 'vue'
import {
  activateInPane,
  canCloseOthers,
  canCloseRight,
  closeAllInPane,
  closeOthersInPane,
  closeRightInPane,
  closeTabAt,
  createWorkspaceState,
  mergeSplit,
  openInPane,
  resolveOpenTarget,
  setActivePane,
  splitWith,
  type FileTab,
  type PaneId,
  type WorkspaceState,
} from '@/utils/projects/workspaceState'

export interface UseFileTabPanesOptions {
  projectId: Ref<string>
}

export function useFileTabPanes(_options: UseFileTabPanesOptions) {
  const state = ref<WorkspaceState>(createWorkspaceState())
  const activePane = computed(() => state.value.activePane)

  function findTab(path: string): FileTab | undefined {
    return (
      state.value.left.tabs.find((tab) => tab.path === path) ??
      state.value.right.tabs.find((tab) => tab.path === path)
    )
  }

  function open(tab: FileTab): void {
    if (!tab.path) return
    const pane = resolveOpenTarget(state.value, tab.path)
    state.value = openInPane(state.value, pane, tab)
  }

  /** 在右侧打开：未分屏时创建分屏；已分屏时只替换 / 激活右侧，不建第三侧 */
  function openInRight(path: string): void {
    if (!path) return
    if (!state.value.split) {
      state.value = splitWith(state.value, path)
      return
    }
    const tab = findTab(path) ?? { path, name: path.split('/').pop() || path }
    state.value = openInPane(state.value, 'right', tab)
    state.value = setActivePane(state.value, 'right')
  }

  function activate(pane: PaneId, path: string): void {
    state.value = activateInPane(state.value, pane, path)
    state.value = setActivePane(state.value, pane)
  }

  function close(pane: PaneId, path: string): void {
    state.value = closeTabAt(state.value, pane, path)
  }

  function closeOthers(pane: PaneId, path: string): void {
    state.value = closeOthersInPane(state.value, pane, path)
  }

  function closeRight(pane: PaneId, path: string): void {
    state.value = closeRightInPane(state.value, pane, path)
  }

  function closeAll(pane: PaneId): void {
    state.value = closeAllInPane(state.value, pane)
  }

  function mergeSplitState(): void {
    state.value = mergeSplit(state.value)
  }

  function toggleSplit(): void {
    if (state.value.split) {
      mergeSplitState()
      return
    }
    const path = state.value.left.activePath
    if (!path) return
    state.value = splitWith(state.value, path)
  }

  function focusPane(pane: PaneId): void {
    state.value = setActivePane(state.value, pane)
  }

  function reset(): void {
    state.value = createWorkspaceState()
  }

  return {
    state,
    activePane,
    open,
    openInRight,
    toggleSplit,
    mergeSplit: mergeSplitState,
    activate,
    close,
    closeOthers,
    closeRight,
    closeAll,
    focusPane,
    reset,
    canSplit: (pane: PaneId, path: string) => canCloseRight(state.value, pane, path),
    hasOtherTabs: (pane: PaneId) => canCloseOthers(state.value, pane),
  }
}
