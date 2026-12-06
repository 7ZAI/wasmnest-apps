/**
 * 改动标记的数据层（基线 = 最近一次提交）
 *
 * 后端 `project.git-status` 返回工作区未提交改动的相对路径清单。非 git 项目回
 * `isGitRepo: false`，读取失败则抛错——两种情况都必须与「确实没有改动」区分开：
 * 前者界面说「改动标记不可用」，后者才是一个标记都不显示。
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

export interface ProjectChanges {
  changedPaths: Ref<ReadonlySet<string>>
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
  const isGitRepo = shallowRef<boolean | null>(null)
  const unavailable = shallowRef<ChangesUnavailableReason | null>(null)
  let seq = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  async function refresh(): Promise<void> {
    const id = projectId.value
    if (!id || !active.value) return
    const mine = ++seq
    try {
      const raw = (await invokeCommand(context, COMMANDS.PROJECT_GIT_STATUS, {
        projectId: id,
      })) as { isGitRepo?: unknown; changedPaths?: unknown } | null
      if (mine !== seq) return
      const repo = raw?.isGitRepo === true
      isGitRepo.value = repo
      unavailable.value = repo ? null : 'not-repo'
      const paths = Array.isArray(raw?.changedPaths)
        ? raw!.changedPaths!.filter((path): path is string => typeof path === 'string')
        : []
      changedPaths.value = new Set(paths)
    } catch (e) {
      if (mine !== seq) return
      logger.warn('[Project Files] git status failed:', e)
      isGitRepo.value = null
      unavailable.value = 'failed'
      changedPaths.value = new Set()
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
      changedPaths.value = new Set()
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
    isGitRepo,
    unavailable,
    refresh,
    refreshSoon,
  }
}

export const PROJECT_CHANGES_KEY = 'projectChanges'
