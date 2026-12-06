/**
 * 工程文件页的「跳转」通道（工作区级）
 *
 * 大纲与跳行都要「换位置」：同一文件内是滚动 + 高亮，跨文件要先切标签再定位。
 * 这套动作只由工作区能完成（它持有标签状态机与两侧代码区），所以在这里收敛：
 *
 * - `requestJump(path, line)`：记一次跳转，然后请工作区把目标文件摆到当前侧；
 * - `back()` / `forward()`：`Alt+←` / `Alt+→`，沿历史移动；
 * - `registerTarget(path, jump)`：代码区按自己的文件路径登记落点。落点自己处理
 *   「正文还没加载好」的情况，所以切标签时不会出现「旧实例把请求吃掉」的竞态。
 *
 * 历史是纯内存态，切项目即清空（位置对另一个项目没有意义）。
 */
import { computed, nextTick, ref, type ComputedRef } from 'vue'
import {
  backJump,
  createHistory,
  forwardJump,
  moveCursor,
  pushJump,
  MAX_HISTORY,
  type JumpEntry,
  type NavigationHistory,
} from '@/utils/projects/navigationHistory'

/** 代码区注册的落点：由它自己决定「现在就跳」还是「等正文就绪再跳」 */
export type JumpTarget = (line: number) => void

export interface FileNavigation {
  canBack: ComputedRef<boolean>
  canForward: ComputedRef<boolean>
  /**
   * 记录一次跳转。`origin` 是跳转前用户所在的位置：定义跳转是点击点，传入后
   * 跨文件跳转也能沿历史回到原处（打开文件本身不产生历史，不能靠它兜底）。
   */
  requestJump(path: string, line: number, origin?: JumpEntry): void
  back(): boolean
  forward(): boolean
  /** 代码区注册自己的落点（按文件路径）；返回注销函数 */
  registerTarget(path: string, jump: JumpTarget): () => void
  /** 切项目 / 换工作区：历史作废 */
  reset(): void
}

export function useFileNavigation(options: {
  /** 把目标文件摆到可见位置（同步改标签状态；真正的定位由消费方完成） */
  onJump: (entry: JumpEntry) => void
}): FileNavigation {
  const history = ref<NavigationHistory>(createHistory())
  /** 每个挂载中的代码区按自己的文件路径登记落点 */
  const targets = new Map<string, Set<JumpTarget>>()

  const canBack = computed(() => history.value.canBack)
  const canForward = computed(() => history.value.canForward)

  /**
   * 派发一次跳转：先把目标文件摆到可见位置，再等一帧让新代码区挂载完成，
   * 最后调用它注册的落点。落点自己处理「正文还没加载好」的情况，所以这里
   * 不需要在工作区缓存位置，也不会出现「旧实例把请求吃掉」的竞态。
   */
  async function fire(entry: JumpEntry): Promise<void> {
    options.onJump(entry)
    await nextTick()
    const handlers = targets.get(entry.path)
    if (!handlers) return
    for (const jump of handlers) jump(entry.line)
  }

  function requestJump(path: string, line: number, origin?: JumpEntry): void {
    if (!path) return
    if (origin && (origin.path !== path || origin.line !== line)) {
      history.value = pushJump(history.value, origin)
    }
    history.value = pushJump(history.value, { path, line })
    void fire({ path, line })
  }

  function back(): boolean {
    const target = backJump(history.value)
    if (!target) return false
    history.value = moveCursor(history.value, -1)
    void fire(target)
    return true
  }

  function forward(): boolean {
    const target = forwardJump(history.value)
    if (!target) return false
    history.value = moveCursor(history.value, 1)
    void fire(target)
    return true
  }

  function registerTarget(path: string, jump: JumpTarget): () => void {
    const set = targets.get(path) ?? new Set<JumpTarget>()
    set.add(jump)
    targets.set(path, set)
    return () => {
      const current = targets.get(path)
      if (!current) return
      current.delete(jump)
      if (current.size === 0) targets.delete(path)
    }
  }

  function reset(): void {
    history.value = createHistory()
  }

  return { canBack, canForward, requestJump, back, forward, registerTarget, reset }
}

export const FILE_NAVIGATION_KEY = 'fileNavigation'

/** 历史长度上限的再导出：界面提示文案要与实现同源 */
export const NAVIGATION_LIMIT = MAX_HISTORY
