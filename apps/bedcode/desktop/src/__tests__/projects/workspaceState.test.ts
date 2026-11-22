/**
 * 标签与分屏纯状态机：激活回退、分屏合并、落点规则、不可变性
 */
import { describe, it, expect } from 'vitest'
import {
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
  type WorkspaceState,
} from '@/utils/projects/workspaceState'

function tab(path: string) {
  return { path, name: path.split('/').pop() ?? path }
}

function stateWith(paths: string[], active = paths[0] ?? ''): WorkspaceState {
  let state = createWorkspaceState()
  for (const path of paths) state = openInPane(state, 'left', tab(path))
  if (active) state = { ...state, left: { ...state.left, activePath: active } }
  return state
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

describe('workspaceState', () => {
  it('初始态为单屏、左侧空', () => {
    const state = createWorkspaceState()
    expect(state.split).toBe(false)
    expect(state.activePane).toBe('left')
    expect(state.left).toEqual({ tabs: [], activePath: '' })
    expect(state.right).toEqual({ tabs: [], activePath: '' })
  })

  it('打开文件：追加并激活，重复打开只激活', () => {
    let state = openInPane(createWorkspaceState(), 'left', tab('src/a.ts'))
    state = openInPane(state, 'left', tab('src/b.ts'))
    expect(state.left.tabs.map((item) => item.path)).toEqual(['src/a.ts', 'src/b.ts'])
    expect(state.left.activePath).toBe('src/b.ts')
    state = openInPane(state, 'left', tab('src/a.ts'))
    expect(state.left.tabs).toHaveLength(2)
    expect(state.left.activePath).toBe('src/a.ts')
  })

  it('关闭激活标签：右邻优先、左邻兜底', () => {
    const state = stateWith(['a', 'b', 'c'], 'b')
    expect(closeTabAt(state, 'left', 'b').left.activePath).toBe('c')
    const last = stateWith(['a', 'b', 'c'], 'c')
    expect(closeTabAt(last, 'left', 'c').left.activePath).toBe('b')
    const only = stateWith(['a'], 'a')
    expect(closeTabAt(only, 'left', 'a').left).toEqual({ tabs: [], activePath: '' })
  })

  it('关闭非激活标签不夺焦', () => {
    const state = stateWith(['a', 'b', 'c'], 'c')
    const next = closeTabAt(state, 'left', 'a')
    expect(next.left.activePath).toBe('c')
    expect(next.left.tabs.map((item) => item.path)).toEqual(['b', 'c'])
  })

  it('关闭其他 / 关闭右侧 / 关闭全部只作用于目标侧', () => {
    let state = stateWith(['a', 'b', 'c'], 'b')
    expect(closeOthersInPane(state, 'left', 'b').left.tabs.map((i) => i.path)).toEqual(['b'])
    expect(closeOthersInPane(state, 'left', 'b').left.activePath).toBe('b')
    expect(closeRightInPane(state, 'left', 'b').left.tabs.map((i) => i.path)).toEqual(['a', 'b'])
    expect(canCloseRight(state, 'left', 'b')).toBe(true)
    expect(canCloseRight(state, 'left', 'c')).toBe(false)
    expect(canCloseOthers(state, 'left')).toBe(true)
    expect(canCloseOthers(stateWith(['a']), 'left')).toBe(false)

    state = splitWith(state, 'b')
    const rightClosed = closeAllInPane(state, 'left')
    expect(rightClosed.split).toBe(true)
    expect(rightClosed.left.tabs).toEqual([])
    expect(rightClosed.right.tabs.map((i) => i.path)).toEqual(['b'])
  })

  it('创建分屏：右侧打开当前文件并激活右侧，左侧不变', () => {
    const state = stateWith(['a', 'b'], 'b')
    const split = splitWith(state, 'b')
    expect(split.split).toBe(true)
    expect(split.activePane).toBe('right')
    expect(split.left).toEqual(state.left)
    expect(split.right.tabs.map((i) => i.path)).toEqual(['b'])
    expect(split.right.activePath).toBe('b')
  })

  it('已分屏不再创建第三侧', () => {
    const state = splitWith(stateWith(['a', 'b'], 'b'), 'b')
    const again = splitWith(state, 'a')
    expect(again.split).toBe(true)
    expect(again.left.tabs.map((i) => i.path)).toEqual(['a', 'b'])
    expect(again.right.tabs.map((i) => i.path)).toEqual(['b'])
  })

  it('取消分屏：右侧按序并入左侧去重，右侧激活项成为左侧激活项', () => {
    let state = stateWith(['a', 'b'], 'a')
    state = splitWith(state, 'a')
    state = openInPane(state, 'right', tab('b'))
    state = openInPane(state, 'right', tab('c'))
    const merged = mergeSplit(state)
    expect(merged.split).toBe(false)
    expect(merged.activePane).toBe('left')
    expect(merged.left.tabs.map((i) => i.path)).toEqual(['a', 'b', 'c'])
    expect(merged.left.activePath).toBe('c')
    expect(merged.right).toEqual({ tabs: [], activePath: '' })
  })

  it('取消分屏：左侧为空时用右侧内容填充', () => {
    const state = splitWith(createWorkspaceState(), 'src/a.ts')
    const base = closeAllInPane(state, 'left')
    const merged = mergeSplit(base)
    expect(merged.left.tabs.map((i) => i.path)).toEqual(['src/a.ts'])
    expect(merged.left.activePath).toBe('src/a.ts')
  })

  it('活动侧：单屏恒左；分屏可切换', () => {
    const state = stateWith(['a'], 'a')
    expect(setActivePane(state, 'right').activePane).toBe('left')
    const split = setActivePane(splitWith(state, 'a'), 'left')
    expect(split.activePane).toBe('left')
  })

  it('文件树打开落点：单屏恒左；分屏看文件所在侧与活动侧', () => {
    const single = stateWith(['a'], 'a')
    expect(resolveOpenTarget(single, 'a')).toBe('left')

    let split = splitWith(stateWith(['a', 'b'], 'a'), 'a')
    split = setActivePane(split, 'left')
    expect(resolveOpenTarget(split, 'a')).toBe('left')
    expect(resolveOpenTarget(split, 'z')).toBe('left')

    const rightOnly = { ...split, right: { tabs: [tab('c')], activePath: 'c' } }
    expect(resolveOpenTarget(rightOnly, 'c')).toBe('right')
  })

  it('所有函数不修改入参（深冻结入参不抛错）', () => {
    const frozen = deepFreeze(stateWith(['a', 'b'], 'b'))
    const cases: Array<(s: WorkspaceState) => WorkspaceState> = [
      (s) => openInPane(s, 'left', tab('c')),
      (s) => closeTabAt(s, 'left', 'b'),
      (s) => closeOthersInPane(s, 'left', 'b'),
      (s) => closeRightInPane(s, 'left', 'a'),
      (s) => closeAllInPane(s, 'left'),
      (s) => splitWith(s, 'b'),
      (s) => mergeSplit(s),
      (s) => setActivePane(s, 'right'),
    ]
    for (const run of cases) expect(() => run(frozen)).not.toThrow()
    expect(frozen.left.tabs.map((i) => i.path)).toEqual(['a', 'b'])
    expect(frozen.right.tabs).toEqual([])
  })
})
