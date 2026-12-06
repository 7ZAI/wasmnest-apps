/**
 * 定义跳转的取数层（`code.definition`）
 *
 * 三态回执是**状态不是异常**：`found` 直接跳、`ambiguous` 列候选让人选、`not-found`
 * 说清没有定义；只有命令本身失败（越界、读不到文件）才进 `error`。
 *
 * 不存在「自动选一个最可能的定义」的分支——后端也不挑，前端拿到多条候选只打开
 * 候选面板。连续点击用序号丢弃过期回执，避免慢请求把新结果覆盖掉。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { ref, shallowRef, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { logger } from '@/utils/frontendLogger'

/** 与后端 `code.definition` 候选逐字对应（camelCase） */
export interface DefinitionCandidate {
  path: string
  line: number
  column: number
  name: string
  kind: string
  snippet: string
}

export type DefinitionStatus = 'found' | 'ambiguous' | 'not-found'

export interface DefinitionLookup {
  status: DefinitionStatus
  word: string | null
  candidates: DefinitionCandidate[]
  truncated: boolean
}

export interface CodeDefinition {
  isLoading: Ref<boolean>
  error: Ref<unknown>
  status: Ref<DefinitionStatus | null>
  word: Ref<string | null>
  candidates: Ref<DefinitionCandidate[]>
  truncated: Ref<boolean>
  /** 查询一次；命令失败返回 `null`（错误已进 `error`） */
  lookup(
    projectId: string,
    filePath: string,
    line: number,
    column: number,
  ): Promise<DefinitionLookup | null>
  reset(): void
}

function isCandidate(value: unknown): value is DefinitionCandidate {
  const candidate = value as Partial<DefinitionCandidate> | null
  return (
    !!candidate &&
    typeof candidate.path === 'string' &&
    typeof candidate.line === 'number' &&
    typeof candidate.column === 'number' &&
    typeof candidate.name === 'string' &&
    typeof candidate.kind === 'string' &&
    typeof candidate.snippet === 'string'
  )
}

function normalize(raw: unknown): DefinitionLookup | null {
  const value = raw as Record<string, unknown> | null
  if (!value) return null
  const status = value.status
  if (status !== 'found' && status !== 'ambiguous' && status !== 'not-found') return null
  const list = Array.isArray(value.candidates) ? value.candidates.filter(isCandidate) : []
  return {
    status,
    word: typeof value.word === 'string' ? value.word : null,
    candidates: list,
    truncated: value.truncated === true,
  }
}

export function useCodeDefinition(context: PluginContext): CodeDefinition {
  const isLoading = ref(false)
  const error = ref<unknown>(null)
  const status = ref<DefinitionStatus | null>(null)
  const word = ref<string | null>(null)
  const candidates = shallowRef<DefinitionCandidate[]>([])
  const truncated = ref(false)
  let seq = 0

  async function lookup(
    projectId: string,
    filePath: string,
    line: number,
    column: number,
  ): Promise<DefinitionLookup | null> {
    if (!projectId || !filePath) return null
    const mine = ++seq
    isLoading.value = true
    error.value = null
    try {
      const raw = await invokeCommand(context, COMMANDS.CODE_DEFINITION, {
        projectId,
        filePath,
        line,
        column,
      })
      if (mine !== seq) return null
      const result = normalize(raw)
      if (!result) {
        error.value = new Error('code.definition returned an invalid payload')
        status.value = null
        word.value = null
        candidates.value = []
        truncated.value = false
        return null
      }
      status.value = result.status
      word.value = result.word
      candidates.value = result.candidates
      truncated.value = result.truncated
      return result
    } catch (e) {
      if (mine !== seq) return null
      logger.warn('[Project Files] definition lookup failed:', e)
      error.value = e
      status.value = null
      word.value = null
      candidates.value = []
      truncated.value = false
      return null
    } finally {
      if (mine === seq) isLoading.value = false
    }
  }

  function reset(): void {
    seq += 1
    isLoading.value = false
    error.value = null
    status.value = null
    word.value = null
    candidates.value = []
    truncated.value = false
  }

  return { isLoading, error, status, word, candidates, truncated, lookup, reset }
}