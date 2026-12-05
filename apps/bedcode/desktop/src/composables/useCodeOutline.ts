/**
 * 符号大纲的取数层（`code.outline`）
 *
 * **只在大纲被打开时取数**：解析成本只在用户要大纲时付出。
 *
 * **解析在 worker 里跑，命令立即返回**：需要真解析时后端提交一个即用即弃的 worker
 * job 并回 `{ pending: true, jobId }`，终态经 `plugin:bedcode:outline` 事件回来。命令
 * 不等结果——插件单实例串行，等结果等于等一把自己正持有的锁。语言不支持 / 超上限 /
 * 缓存命中都不起 job，命令直接回终态回执。
 *
 * 回执里「不支持 / 超限 / 解析失败」是**状态不是异常**：界面要能说清为什么没有
 * 符号，而不是弹一个错误框。真正的命令失败（读不到文件、越界）与 job 失败才进 `error`。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { onUnmounted, ref, shallowRef, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { logger } from '@/utils/frontendLogger'

/** 与后端 `code.outline` 回执逐字对应（camelCase） */
export interface OutlineSymbol {
  name: string
  kind: string
  startLine: number
  endLine: number
  depth: number
  parentIndex: number | null
}

export type OutlineReason = 'unsupported-language' | 'too-large' | 'parse-failed' | null

/** worker 终态事件（`plugin:bedcode:outline`）载荷 */
interface OutlineEvent {
  jobId: string
  projectId: string
  filePath: string
  state: string
  outline?: Record<string, unknown> | null
  error?: string | null
}

export interface CodeOutline {
  isLoading: Ref<boolean>
  error: Ref<unknown>
  symbols: Ref<OutlineSymbol[]>
  reason: Ref<OutlineReason>
  truncated: Ref<boolean>
  lang: Ref<string>
  load(): Promise<void>
  reset(): void
}

/** 后端推来的终态事件名（与 `domains/code/worker.rs` 的 `EVENT_OUTLINE` 同值） */
const OUTLINE_EVENT = 'plugin:bedcode:outline'

/**
 * 终态事件可能**先于命令回执**到达：宿主投递事件与命令返回之间没有顺序保证，
 * 而前端要等 `await invokeCommand` 回来才知道 jobId。先到的按 jobId 暂存，回执
 * 落地后立刻对账。条数封顶——只防这一个竞态窗口，不当事件仓库用。
 */
const EARLY_EVENT_CAP = 8

function toReason(value: unknown): OutlineReason {
  return value === 'unsupported-language' || value === 'too-large' || value === 'parse-failed'
    ? value
    : null
}

function isSymbol(value: unknown): value is OutlineSymbol {
  const symbol = value as Partial<OutlineSymbol> | null
  return (
    !!symbol &&
    typeof symbol.name === 'string' &&
    typeof symbol.kind === 'string' &&
    typeof symbol.startLine === 'number' &&
    typeof symbol.endLine === 'number' &&
    typeof symbol.depth === 'number'
  )
}

export function useCodeOutline(
  context: PluginContext,
  projectId: Ref<string>,
  filePath: Ref<string>,
): CodeOutline {
  const isLoading = ref(false)
  const error = ref<unknown>(null)
  const symbols = shallowRef<OutlineSymbol[]>([])
  const reason = ref<OutlineReason>(null)
  const truncated = ref(false)
  const lang = ref('unknown')
  let seq = 0
  /** 在途 job（等待终态事件）；null = 没有在途 */
  let pendingJobId: string | null = null
  const earlyEvents = new Map<string, OutlineEvent>()

  function applyOutline(raw: Record<string, unknown> | null | undefined): void {
    lang.value = typeof raw?.lang === 'string' ? raw.lang : 'unknown'
    truncated.value = raw?.truncated === true
    reason.value = toReason(raw?.reason)
    const list = Array.isArray(raw?.symbols) ? raw!.symbols!.filter(isSymbol) : []
    symbols.value = list.map((symbol) => ({
      name: symbol.name,
      kind: symbol.kind,
      startLine: symbol.startLine,
      endLine: symbol.endLine,
      depth: symbol.depth,
      parentIndex: typeof symbol.parentIndex === 'number' ? symbol.parentIndex : null,
    }))
  }

  /** 终态落地：成功回大纲，失败/取消进 `error`（界面按错误文案呈现，不静默空白） */
  function settle(event: OutlineEvent): void {
    pendingJobId = null
    isLoading.value = false
    if (event.state === 'succeeded' && event.outline) {
      error.value = null
      applyOutline(event.outline)
      return
    }
    symbols.value = []
    reason.value = null
    truncated.value = false
    error.value =
      event.error ?? `outline worker job ${event.state} (jobId=${event.jobId})`
    logger.warn('[Project Files] outline worker job did not succeed:', event)
  }

  const subscription = context.events.on(OUTLINE_EVENT, (payload: OutlineEvent) => {
    if (!payload || typeof payload.jobId !== 'string') return
    if (pendingJobId && payload.jobId === pendingJobId) {
      settle(payload)
      return
    }
    // 还没拿到 jobId（命令回执在路上）：暂存，等回执落地后对账
    earlyEvents.set(payload.jobId, payload)
    while (earlyEvents.size > EARLY_EVENT_CAP) {
      const oldest = earlyEvents.keys().next().value
      if (oldest === undefined) break
      earlyEvents.delete(oldest)
    }
  })

  onUnmounted(() => {
    subscription.dispose()
  })

  async function load(): Promise<void> {
    const id = projectId.value
    const path = filePath.value
    if (!id || !path) return
    const mine = ++seq
    isLoading.value = true
    error.value = null
    reason.value = null
    truncated.value = false
    pendingJobId = null
    try {
      const raw = (await invokeCommand(context, COMMANDS.CODE_OUTLINE, {
        projectId: id,
        filePath: path,
      })) as Record<string, unknown> | null
      if (mine !== seq) return

      // 需要真解析：命令已提交 job，等终态事件（保持 isLoading）
      if (raw?.pending === true && typeof raw.jobId === 'string') {
        lang.value = typeof raw.lang === 'string' ? raw.lang : 'unknown'
        const early = earlyEvents.get(raw.jobId)
        if (early) {
          // 终态先于回执到达：直接落地，不再等
          earlyEvents.delete(raw.jobId)
          settle(early)
        } else {
          pendingJobId = raw.jobId
        }
        return
      }

      applyOutline(raw)
      isLoading.value = false
    } catch (e) {
      if (mine !== seq) return
      logger.warn('[Project Files] load outline failed:', e)
      error.value = e
      symbols.value = []
      reason.value = null
      isLoading.value = false
    }
  }

  function reset(): void {
    seq += 1
    isLoading.value = false
    error.value = null
    symbols.value = []
    reason.value = null
    truncated.value = false
    lang.value = 'unknown'
    pendingJobId = null
    earlyEvents.clear()
  }

  return { isLoading, error, symbols, reason, truncated, lang, load, reset }
}
