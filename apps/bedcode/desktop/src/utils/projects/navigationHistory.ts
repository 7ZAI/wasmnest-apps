/**
 * 跳转栈（内存态，浏览器式前进 / 返回）
 *
 * 语义按「浏览器历史」而不是「撤销栈」：从当前位置跳到新位置会记录新位置，并把
 * 之前的「前进」分支丢掉。上限 50 条——再长就没有「回到刚才那处」的意义了。
 *
 * 只记「跳转」，不记滚动：读到一半滚两屏不该污染历史。
 */

export interface JumpEntry {
  path: string
  line: number
}

/** 历史深度上限 */
export const MAX_HISTORY = 50

export interface NavigationHistory {
  entries: JumpEntry[]
  /** 当前所在条目下标；-1 = 空历史 */
  cursor: number
  canBack: boolean
  canForward: boolean
}

export function createHistory(): NavigationHistory {
  return { entries: [], cursor: -1, canBack: false, canForward: false }
}

function settle(entries: JumpEntry[], cursor: number): NavigationHistory {
  return {
    entries,
    cursor,
    canBack: cursor > 0,
    canForward: cursor >= 0 && cursor < entries.length - 1,
  }
}

/**
 * 记录一次跳转：截断前进分支后追加；连续重复的同一位置不重复入栈
 */
export function pushJump(history: NavigationHistory, entry: JumpEntry): NavigationHistory {
  const current = history.entries[history.cursor]
  if (current && current.path === entry.path && current.line === entry.line) {
    return history
  }
  const kept = history.entries.slice(0, history.cursor + 1)
  kept.push({ path: entry.path, line: entry.line })
  const overflow = Math.max(0, kept.length - MAX_HISTORY)
  const trimmed = overflow > 0 ? kept.slice(overflow) : kept
  return settle(trimmed, trimmed.length - 1)
}

/** 返回上一处；没有上一处时原样返回（`undefined` 表示不动） */
export function backJump(history: NavigationHistory): JumpEntry | undefined {
  if (!history.canBack) return undefined
  return history.entries[history.cursor - 1]
}

/** 前进到下一处 */
export function forwardJump(history: NavigationHistory): JumpEntry | undefined {
  if (!history.canForward) return undefined
  return history.entries[history.cursor + 1]
}

/** 移动游标（与上面的取值配对使用：先取目标，再提交游标） */
export function moveCursor(history: NavigationHistory, delta: -1 | 1): NavigationHistory {
  const next = history.cursor + delta
  if (next < 0 || next >= history.entries.length) return history
  return settle(history.entries, next)
}
