/**
 * 门控收件箱：跨编排取数与答复。
 *
 * 轮询失败不乐观更新：保留上一次成功快照并把错误交给视图提示。
 */
import { ref } from 'vue'
import type { OrchestrationsApi } from './useOrchestrations'
import type { GateView } from './types'
import { resolvePluginErrorText } from '@/utils/pluginError'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'

const POLL_MS = 3000

export function useGateInbox(
  context: PluginContext,
  api: OrchestrationsApi,
  projectId: () => string | undefined,
) {
  const gates = ref<GateView[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  let timer: ReturnType<typeof setInterval> | null = null

  async function refresh(): Promise<void> {
    loading.value = true
    try {
      gates.value = await api.inbox(projectId(), 100)
      error.value = null
    } catch (cause) {
      error.value = resolvePluginErrorText(context, cause)
    } finally {
      loading.value = false
    }
  }

  function start(): void {
    if (timer !== null) return
    void refresh()
    timer = setInterval(() => void refresh(), POLL_MS)
  }

  function stop(): void {
    if (timer === null) return
    clearInterval(timer)
    timer = null
  }

  async function answer(gate: GateView, option: string, text?: string): Promise<boolean> {
    try {
      await api.answerGate(gate.orchestrationId, gate.gateId, option, text)
      await refresh()
      return true
    } catch (cause) {
      error.value = resolvePluginErrorText(context, cause)
      return false
    }
  }

  return { gates, loading, error, refresh, start, stop, answer }
}