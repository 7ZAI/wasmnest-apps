/**
 * 编排刷新流：推送未启用时的轮询降级。
 *
 * 详情页 1 s、列表页 3 s；轮询失败只记错误，不做乐观更新。
 * 未来宿主提供订阅时，关闭 `degraded` 并用同一合并函数补齐增量。
 */
import { ref } from 'vue'

export interface OrchestrationStreamOptions {
  poll: () => Promise<void>
  intervalMs: number
  isActive?: () => boolean
}

export function useOrchestrationStream(options: OrchestrationStreamOptions) {
  const degraded = ref(true)
  const lastError = ref<string | null>(null)
  const lastPolledAt = ref<number | null>(null)
  let timer: ReturnType<typeof setInterval> | null = null

  async function tick(): Promise<void> {
    if (options.isActive && !options.isActive()) return
    try {
      await options.poll()
      lastError.value = null
      lastPolledAt.value = Date.now()
    } catch (cause) {
      lastError.value = cause instanceof Error ? cause.message : String(cause)
    }
  }

  function start(): void {
    if (timer !== null) return
    void tick()
    timer = setInterval(() => void tick(), options.intervalMs)
  }

  function stop(): void {
    if (timer === null) return
    clearInterval(timer)
    timer = null
  }

  return { degraded, lastError, lastPolledAt, start, stop, tick }
}