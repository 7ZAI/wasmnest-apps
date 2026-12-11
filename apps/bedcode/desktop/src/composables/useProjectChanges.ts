/**
 * 改动标记的数据层（基线 = 最近一次提交）
 *
 * 后端 `project.git-status` 返回工作区未提交改动的相对路径与状态明细。非 git
 * 项目回 `isGitRepo: false`，读取失败则抛错——两种情况都必须与「确实没有改动」
 * 区分开：前者界面说「改动标记不可用」，后者才是一个标记都不显示。
 *
 * 取数时机：进入工程文件页、切项目、手刷文件树、以及 stat 轮询发现文件变化之后
 * （防抖合并，避免一次 agent 批量写入触发几十次 git 命令）。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { logger } from '@/utils/frontendLogger'

/** 改动标记不可用的原因（`null` = 可用） */
export type ChangesUnavailableReason = 'not-repo' | 'failed'

/** 后端归一化后的 Git 改动类型（与 `project.git-status` 的线协议一致） */
export const PROJECT_CHANGE_STATUSES = [
  'modified',
  'added',
  'untracked',
  'deleted',
  'renamed',
  'conflicted',
] as const

export type ProjectChangeStatus = (typeof PROJECT_CHANGE_STATUSES)[number]

function isProjectChangeStatus(value: unknown): value is ProjectChangeStatus {
  return typeof value === 'string' && (PROJECT_CHANGE_STATUSES as readonly string[]).includes(value)
}

/** 单个改动条目（`changes` 明细；旧回执只有 `changedPaths` 时按 modified 处理） */
interface RawChangeEntry {
  path?: unknown
  status?: unknown
}

export interface ProjectChanges {
  changedPaths: Ref<ReadonlySet<string>>
  /** 路径 → 改动类型；没有类型信息时（旧回执）统一为 modified */
  changedStatuses: Ref<ReadonlyMap<string, ProjectChangeStatus>>
  /** `null` = 尚未取到（加载中或失败） */
  isGitRepo: Ref<boolean | null>
  /** 不可用原因；`null` 表示当前可用（或尚未取过） */
  unavailable: Ref<ChangesUnavailableReason | null>
  refresh(): Promise<void>
  /** 防抖刷新：同一批外部变化合并成一次 git 调用 */
  refreshSoon(delay?: number): void
}

export function useProjectChanges(
  context: PluginContext,
  projectId: Ref<string>,
  active: Ref<boolean> = ref(true),
): ProjectChanges {
  const changedPaths = shallowRef<ReadonlySet<string>>(new Set<string>())
  const changedStatuses = shallowRef<ReadonlyMap<string, ProjectChangeStatus>>(
    new Map<string, ProjectChangeStatus>(),
  )
  const isGitRepo = shallowRef<boolean | null>(null)
  const unavailable = shallowRef<ChangesUnavailableReason | null>(null)
  let seq = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  function resetChanges(): void {
    changedPaths.value = new Set<string>()
    changedStatuses.value = new Map<string, ProjectChangeStatus>()
  }

  async function refresh(): Promise<void> {
    const id = projectId.value
    if (!id || !active.value) return
    const mine = ++seq
    try {
      const raw = (await invokeCommand(context, COMMANDS.PROJECT_GIT_STATUS, {
        projectId: id,
      })) as { isGitRepo?: unknown; changedPaths?: unknown; changes?: unknown } | null
      if (mine !== seq) return
      const repo = raw?.isGitRepo === true
      isGitRepo.value = repo
      unavailable.value = repo ? null : 'not-repo'
      if (!repo) {
        resetChanges()
        return
      }

      const statuses = new Map<string, ProjectChangeStatus>()
      const entries = Array.isArray(raw?.changes) ? (raw!.changes as RawChangeEntry[]) : []
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue
        const path = entry.path
        if (typeof path !== 'string' || path === '') continue
        statuses.set(path, isProjectChangeStatus(entry.status) ? entry.status : 'modified')
      }
      // 兼容只回 changedPaths 的旧回执：没有明细时统一按 modified 着色
      if (statuses.size === 0 && Array.isArray(raw?.changedPaths)) {
        for (const path of raw!.changedPaths!) {
          if (typeof path !== 'string' || path === '') continue
          statuses.set(path, 'modified')
        }
      }
      changedStatuses.value = statuses
      changedPaths.value = new Set(statuses.keys())
    } catch (e) {
      if (mine !== seq) return
      logger.warn('[Project Files] git status failed:', e)
      isGitRepo.value = null
      unavailable.value = 'failed'
      resetChanges()
    }
  }

  /** 防抖刷新：外部变化可能成批到达，合并成一次 git 调用 */
  function refreshSoon(delay = 600): void {
    if (!active.value) return
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void refresh()
    }, delay)
  }

  const stopProject = watch(
    [projectId, active] as const,
    ([, isActive]) => {
      seq += 1
      resetChanges()
      isGitRepo.value = null
      unavailable.value = null
      if (!isActive) return
      void refresh()
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    stopProject()
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    debounceTimer = null
  })

  return {
    changedPaths,
    changedStatuses,
    isGitRepo,
    unavailable,
    refresh,
    refreshSoon,
  }
}

export const PROJECT_CHANGES_KEY = 'projectChanges'
