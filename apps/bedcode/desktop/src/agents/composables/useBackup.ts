/**
 * Agent 配置一键备份域编排
 *
 * - `get-backup-plan` 返回已安装 agent 的备份范围、默认保存目录与上次结果；
 * - `pick-backup-dir` 打开宿主目录选择器（取消 = picked=false）；
 * - `run-backup` 是同步命令（收集 + tar 打包），本地 busy 遮罩防连点。
 *
 * 备份范围只由 guest 注册表派生，前端不维护第二份路径清单。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { BackupPlan, RunBackupResult } from '../types'

export type UseBackupReturn = ReturnType<typeof useBackup>

export function useBackup(context: PluginContext) {
  const plan = ref<BackupPlan | null>(null)
  /** 计划加载中（打开弹窗时） */
  const loading = ref(false)
  /** 备份执行中（同步命令，期间禁用动作） */
  const running = ref(false)

  async function load(): Promise<void> {
    if (loading.value) return
    loading.value = true
    try {
      const data = await invokeCommand<{ plan?: BackupPlan }>(context, COMMANDS.AGENT_GET_BACKUP_PLAN, {})
      plan.value = (data?.plan ?? null) as BackupPlan | null
    } catch (e) {
      console.error('[Agent Hub] get-backup-plan failed', e)
      plan.value = null
      // 页面据此展示失败而不是把「加载失败」伪装成空数据
      throw e
    } finally {
      loading.value = false
    }
  }

  /** 选择保存目录；用户取消返回 null */
  async function pickDir(): Promise<string | null> {
    try {
      const data = await invokeCommand<{ picked?: boolean; path?: string }>(
        context,
        COMMANDS.AGENT_PICK_BACKUP_DIR,
        {},
      )
      return data?.picked && typeof data.path === 'string' && data.path ? data.path : null
    } catch (e) {
      console.error('[Agent Hub] pick-backup-dir failed', e)
      return null
    }
  }

  /** 执行备份；成功回执含归档路径与大小，失败按业务码上抛由调用方展示 */
  async function run(outputDir: string): Promise<RunBackupResult> {
    running.value = true
    try {
      const data = await invokeCommand<RunBackupResult>(context, COMMANDS.AGENT_RUN_BACKUP, {
        outputDir,
      })
      // 备份已经成功；刷新计划失败不应把成功回执改判为失败
      await load().catch(() => undefined)
      return data
    } finally {
      running.value = false
    }
  }

  return { plan, loading, running, load, pickDir, run }
}