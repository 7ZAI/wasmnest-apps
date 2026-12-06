/**
 * 工程文件的变更感知（只读 stat 轮询）
 *
 * 宿主没有 fs watcher，文件随时可能被 agent 改写，因此「我手上这份是最新的」不能
 * 靠约定，只能靠主动校验：文件页可见期间每 1.5 秒批量取一次关注路径的元数据
 * （打开的标签 + 已展开目录的直接子项），只比对元数据，不读内容。
 *
 * 比较口径：`(size, mtimeMs)`。当前宿主 `stat` 载荷里没有修改时间，`mtimeMs`
 * 恒为 `null`；比较逻辑写成「有则用、无则退回 size」，宿主补齐后调用方不用改。
 * 同长度改写因此检测不到，由活动标签的内容比对兜底（见 `ProjectFileTabPane`）。
 *
 * 失败不打断阅读：一次轮询失败只告警一次（下次成功即恢复告警），界面继续显示
 * 上一份内容——把「校验失败」说成「文件没变」才是更坏的结果，所以这里既不静默
 * 清空内容，也不每 1.5 秒刷屏。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { onScopeDispose, watch, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { logger } from '@/utils/frontendLogger'

/** 轮询间隔（毫秒）：足够快地跟上 agent 的写入，又不至于让 stat 命令排队 */
export const FILE_STAT_POLL_MS = 1500
/** 单次 stat 的路径上限（与命令契约一致） */
export const FILE_STAT_MAX_PATHS = 256

/** 单条元数据（`size === null` = 路径不存在） */
export interface FileStatEntry {
  path: string
  size: number | null
  mtimeMs: number | null
  isFile: boolean
}

export interface ProjectFileWatch {
  /** 注册路径来源（可多个）；返回注销函数 */
  registerSource(source: () => string[]): () => void
  /** 订阅「元数据变了」：收到本次轮询中发生变化的路径 */
  onStatChange(
    listener: (changed: string[], entries: ReadonlyMap<string, FileStatEntry>) => void,
  ): () => void
  /** 订阅「每次轮询完成」：拿到全量快照（供活动标签做内容比对） */
  onPoll(listener: (entries: ReadonlyMap<string, FileStatEntry>) => void): () => void
  /** 全量失效：下一次轮询把关注的路径都当成已变化上报（运行结束等外部时机） */
  invalidateAll(): void
  /** 立即轮询一次；失败不抛，返回是否拿到了结果 */
  refreshNow(): Promise<boolean>
}

export type ProjectFileWatchApi = ProjectFileWatch

function sameStat(previous: FileStatEntry, next: FileStatEntry): boolean {
  return (
    previous.size === next.size &&
    previous.mtimeMs === next.mtimeMs &&
    previous.isFile === next.isFile
  )
}

function toEntry(path: string, raw: unknown): FileStatEntry {
  const item = (raw ?? {}) as Record<string, unknown>
  return {
    path,
    size: typeof item.size === 'number' ? item.size : null,
    mtimeMs: typeof item.mtimeMs === 'number' ? item.mtimeMs : null,
    isFile: item.isFile === true,
  }
}

export function useProjectFileWatch(
  context: PluginContext,
  projectId: Ref<string>,
  visible: Ref<boolean>,
): ProjectFileWatch {
  const sources = new Set<() => string[]>()
  const changeListeners = new Set<
    (changed: string[], entries: ReadonlyMap<string, FileStatEntry>) => void
  >()
  const pollListeners = new Set<(entries: ReadonlyMap<string, FileStatEntry>) => void>()

  const snapshot = new Map<string, FileStatEntry>()
  /** 首轮只建基线，不上报变化（否则打开文件页就刷出一排「刚改动」） */
  let primed = false
  /** 下一次轮询强制把所有关注路径都当变化（外部时机触发的全量失效） */
  let invalidateNext = false
  let running = false
  let warned = false
  let limitWarned = false
  let pollSeq = 0
  let timer: ReturnType<typeof setInterval> | null = null

  function watchedPaths(): string[] {
    const unique = new Set<string>()
    for (const source of sources) {
      for (const path of source()) {
        if (path) unique.add(path)
        if (unique.size >= FILE_STAT_MAX_PATHS) break
      }
      if (unique.size >= FILE_STAT_MAX_PATHS) break
    }
    // 超上限只截断不上报错误（整条命令会被后端拒绝，等于连前 256 条也不校验），
    // 但必须让人知道有一部分路径没被盯着：只告警一次，不按轮询刷屏
    if (!limitWarned && unique.size >= FILE_STAT_MAX_PATHS) {
      limitWarned = true
      logger.warn(
        `[Project Files] stat watch limited to ${FILE_STAT_MAX_PATHS} paths; ` +
          'extra open tabs / expanded folders are not revalidated',
      )
    }
    return [...unique]
  }

  async function poll(): Promise<boolean> {
    const id = projectId.value
    if (!id || !visible.value || running) return false
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false
    const paths = watchedPaths()
    if (paths.length === 0) {
      snapshot.clear()
      primed = false
      return true
    }

    running = true
    const seq = ++pollSeq
    try {
      const raw = (await invokeCommand(context, COMMANDS.PROJECT_FILE_STAT, {
        projectId: id,
        paths,
      })) as { entries?: unknown } | null
      if (seq !== pollSeq) return false
      const rows = Array.isArray(raw?.entries) ? raw!.entries! : []
      const next = new Map<string, FileStatEntry>()
      for (const row of rows) {
        const entry = toEntry(typeof (row as any)?.path === 'string' ? (row as any).path : '', row)
        if (entry.path) next.set(entry.path, entry)
      }

      const changed: string[] = []
      for (const [path, entry] of next) {
        const previous = snapshot.get(path)
        if (invalidateNext) changed.push(path)
        else if (primed && previous && !sameStat(previous, entry)) changed.push(path)
      }

      const wasPrimed = primed
      snapshot.clear()
      for (const [path, entry] of next) snapshot.set(path, entry)
      primed = true
      invalidateNext = false
      warned = false

      const view = new Map(snapshot)
      if (changed.length > 0) {
        for (const listener of changeListeners) listener(changed, view)
      }
      // 首轮只建基线：此时既不能说「变了」，也没有可比对的上一份内容，
      // 让订阅方（活动标签的内容比对）跳过这一轮
      if (wasPrimed) {
        for (const listener of pollListeners) listener(view)
      }
      return true
    } catch (e) {
      // 只告警一次：轮询失败期间每 1.5 秒刷同一条日志会把真正的错误埋掉
      if (!warned) {
        warned = true
        logger.warn('[Project Files] file stat polling failed; keeping current content:', e)
      }
      return false
    } finally {
      running = false
    }
  }

  function startTimer(): void {
    if (timer !== null) return
    timer = setInterval(() => void poll(), FILE_STAT_POLL_MS)
  }

  function stopTimer(): void {
    if (timer === null) return
    clearInterval(timer)
    timer = null
  }

  const stopVisible = watch(
    visible,
    (value) => {
      if (value) {
        startTimer()
        void poll()
      } else {
        // 只停表，不清基线：页面重新可见时第一轮就能算出「离开期间变了什么」，
        // 已打开但没显示的标签也能在第一轮被作废缓存（切回去读的是新内容）。
        stopTimer()
      }
    },
    { immediate: true },
  )

  const stopProject = watch(projectId, () => {
    // 项目切换：旧项目的元数据基线不能带过去，否则新项目首轮就被判成「都变了」
    pollSeq += 1
    snapshot.clear()
    primed = false
    invalidateNext = false
    if (visible.value) void poll()
  })

  onScopeDispose(() => {
    stopTimer()
    stopVisible()
    stopProject()
    sources.clear()
    changeListeners.clear()
    pollListeners.clear()
  })

  return {
    registerSource(source) {
      sources.add(source)
      return () => sources.delete(source)
    },
    onStatChange(listener) {
      changeListeners.add(listener)
      return () => changeListeners.delete(listener)
    },
    onPoll(listener) {
      pollListeners.add(listener)
      return () => pollListeners.delete(listener)
    },
    invalidateAll() {
      invalidateNext = true
      if (visible.value) void poll()
    },
    refreshNow() {
      return poll()
    },
  }
}

/** 供 `ProjectFilesWorkspace` provide / 子组件 inject 的键（缺省 = 无轮询，单测友好） */
export const PROJECT_FILE_WATCH_KEY = 'projectFileWatch'
