/**
 * Agent 配置一键还原域编排
 *
 * - `get-restore-plan` 解包并校验归档，返回可还原范围与当前安装判定；
 *   不带 `archive` 时只取上次还原结果（弹窗首次打开）；
 * - `pick-restore-file` 打开宿主文件选择器（取消 = picked=false）；
 * - `run-restore` 是同步命令（解包 + 覆盖复制 + 预设写库），本地 busy 遮罩防连点。
 *
 * 还原范围只由 guest 的归档清单与安装探测决定，前端不维护第二份路径清单。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type {
  RestoreLastResult,
  RestorePlan,
  RestorePlanResponse,
  RunRestoreResult,
} from '../types'

export type UseRestoreReturn = ReturnType<typeof useRestore>

export function useRestore(context: PluginContext) {
  const plan = ref<RestorePlan | null>(null)
  /** 上次还原结果（打开面板与还原结束后回显） */
  const last = ref<RestoreLastResult | null>(null)
  /** 计划加载中（解包 + 校验） */
  const loading = ref(false)
  /** 还原执行中（同步命令，期间禁用动作） */
  const running = ref(false)

  async function load(archive?: string): Promise<void> {
    if (loading.value) return
    loading.value = true
    try {
      const args = archive ? { archive } : {}
      const data = await invokeCommand<RestorePlanResponse>(
        context,
        COMMANDS.AGENT_GET_RESTORE_PLAN,
        args,
      )
      plan.value = (data?.plan ?? null) as RestorePlan | null
      last.value = (data?.last ?? null) as RestoreLastResult | null
    } catch (e) {
      console.error('[Agent Hub] get-restore-plan failed', e)
      plan.value = null
      // 页面据此展示归档错误（invalidArchive / invalidFile），不伪装成空态
      throw e
    } finally {
      loading.value = false
    }
  }

  /** 选择备份归档；用户取消返回 null */
  async function pickFile(): Promise<string | null> {
    try {
      const data = await invokeCommand<{ picked?: boolean; path?: string }>(
        context,
        COMMANDS.AGENT_PICK_RESTORE_FILE,
        {},
      )
      return data?.picked && typeof data.path === 'string' && data.path ? data.path : null
    } catch (e) {
      console.error('[Agent Hub] pick-restore-file failed', e)
      return null
    }
  }

  /** 执行还原；成功回执含还原 agent 与条目数，失败按业务码上抛 */
  async function run(archive: string): Promise<RunRestoreResult> {
    running.value = true
    try {
      const data = await invokeCommand<RunRestoreResult>(context, COMMANDS.AGENT_RUN_RESTORE, {
        archive,
      })
      // 还原已经成功；刷新计划失败不应把成功回执改判为失败
      await load(archive).catch(() => undefined)
      return data
    } finally {
      running.value = false
    }
  }

  return { plan, last, loading, running, load, pickFile, run }
}