import { ref, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { PageSnapshotView } from '../types'
import { parseError, type NewsError } from '../utils/errors'
import { createLifecycleGuard, isDeactivatedRejection, type LifecycleGuard } from './useLifecycle'

export type SnapshotStatus = 'idle' | 'loading' | 'ready' | 'failed'

export interface PageSnapshotController {
  status: Ref<SnapshotStatus>
  view: Ref<PageSnapshotView | null>
  error: Ref<NewsError | null>
  load: (itemId: string, force?: boolean) => Promise<void>
  retry: (itemId: string) => Promise<void>
  reset: () => void
}

/** 按需抓取原文快照：同一会话内缓存当前条目的结果，切换条目即失效。 */
export function usePageSnapshot(
  context: PluginContext,
  guard: LifecycleGuard = createLifecycleGuard(),
): PageSnapshotController {
  const status = ref<SnapshotStatus>('idle')
  const view = ref<PageSnapshotView | null>(null)
  const error = ref<NewsError | null>(null)
  const inFlight = new Map<string, Promise<void>>()
  let requestSeq = 0

  function applyView(next: PageSnapshotView): void {
    view.value = next
    if (next.state === 'failed') {
      status.value = 'failed'
      error.value = {
        code: next.errorKind ?? 'reader.snapshot_failed',
        detail: next.errorDetail ?? '',
      }
      return
    }
    status.value = 'ready'
    error.value = null
  }

  async function load(itemId: string, force = false): Promise<void> {
    if (!guard.isActive()) return
    if (!force && view.value?.itemId === itemId && status.value === 'ready') return
    const pending = inFlight.get(itemId)
    if (pending) return pending
    const seq = ++requestSeq
    status.value = 'loading'
    view.value = null
    error.value = null
    const task = (async () => {
      try {
        const next = (await context.commands.execute('news.capture-page', {
          itemId,
          nowMs: Date.now(),
        })) as PageSnapshotView
        if (!guard.assertActive() || seq !== requestSeq) return
        applyView(next)
      } catch (e) {
        if (!guard.assertActive() || seq !== requestSeq) return
        if (isDeactivatedRejection(e)) {
          guard.deactivate('command-rejected')
          return
        }
        error.value = parseError(e)
        status.value = 'failed'
      } finally {
        // 只清掉自己：reset 之后重新发起的同条目请求不能被旧请求顺手删掉
        if (inFlight.get(itemId) === task) inFlight.delete(itemId)
      }
    })()
    inFlight.set(itemId, task)
    return task
  }

  async function retry(itemId: string): Promise<void> {
    await load(itemId, true)
  }

  function reset(): void {
    requestSeq += 1
    // 在飞请求作废：旧结果会因代次不符被丢弃，但它的 promise 也不能再被复用；
    // 否则 reset 后重新打开同一原文会一直停在加载态（代次已变、结果永不落地）。
    inFlight.clear()
    status.value = 'idle'
    view.value = null
    error.value = null
  }

  return { status, view, error, load, retry, reset }
}
