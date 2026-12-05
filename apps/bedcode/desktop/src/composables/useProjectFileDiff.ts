/**
 * 单文件 diff 的取数层（`project.file-diff`）
 *
 * 只做一件事：把命令回执收成 `FileDiff`，并把失败显性留在 `error` 上——「读不到
 * diff」与「没有 diff」是两件事，界面必须能分开说。
 *
 * 每次打开都重取（不缓存）：diff 的价值就在于「此刻工作区相对最近一次提交是什么
 * 样」，缓存一份旧 diff 等于给出错误结论。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { ref, shallowRef, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { DiffLine, FileDiff } from '@/utils/projects/diffView'
import { logger } from '@/utils/frontendLogger'

function isDiffLine(value: unknown): value is DiffLine {
  const line = value as Partial<DiffLine> | null
  return (
    !!line &&
    (line.type === 'added' || line.type === 'removed' || line.type === 'context') &&
    typeof line.content === 'string'
  )
}

function toNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' ? value : null
}

export function useProjectFileDiff(context: PluginContext, projectId: Ref<string>) {
  const isLoading = ref(false)
  const error = ref<unknown>(null)
  const diff = shallowRef<FileDiff | null>(null)
  let seq = 0

  async function load(filePath: string): Promise<void> {
    const id = projectId.value
    if (!id || !filePath) return
    const mine = ++seq
    isLoading.value = true
    error.value = null
    diff.value = null
    try {
      const raw = (await invokeCommand(context, COMMANDS.PROJECT_FILE_DIFF, {
        projectId: id,
        filePath,
      })) as Record<string, unknown> | null
      if (mine !== seq) return
      const lines = Array.isArray(raw?.lines) ? raw!.lines!.filter(isDiffLine) : []
      diff.value = {
        isGitRepo: raw?.isGitRepo === true,
        fileName:
          typeof raw?.fileName === 'string' ? raw.fileName : filePath.split('/').pop() || '',
        binary: raw?.binary === true,
        empty: raw?.empty === true,
        truncated: raw?.truncated === true,
        lines: lines.map((line) => ({
          type: line.type,
          content: line.content,
          oldLineNo: toNumberOrNull(line.oldLineNo),
          newLineNo: toNumberOrNull(line.newLineNo),
        })),
      }
    } catch (e) {
      if (mine !== seq) return
      logger.warn('[Project Files] load diff failed:', e)
      error.value = e
      diff.value = null
    } finally {
      if (mine === seq) isLoading.value = false
    }
  }

  function reset(): void {
    seq += 1
    isLoading.value = false
    error.value = null
    diff.value = null
  }

  return { isLoading, error, diff, load, reset }
}
