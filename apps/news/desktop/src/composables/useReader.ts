import { ref, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { ClearMode, ClearedStats, ReaderStats, ReaderView } from '../types'
import { parseError, type NewsError } from '../utils/errors'
import { createLifecycleGuard, isDeactivatedRejection, type LifecycleGuard } from './useLifecycle'

export type ReaderStatus = 'idle' | 'loading' | 'ready' | 'failed' | 'disabled'

export interface ReaderController {
  status: Ref<ReaderStatus>
  view: Ref<ReaderView | null>
  error: Ref<NewsError | null>
  stats: Ref<ReaderStats | null>
  open: (itemId: string, force?: boolean) => Promise<void>
  archive: (itemId: string) => Promise<void>
  retry: (itemId: string) => Promise<void>
  reset: () => void
  loadStats: () => Promise<void>
  clear: (mode: ClearMode) => Promise<ClearedStats>
}

export function useReader(
  context: PluginContext,
  guard: LifecycleGuard = createLifecycleGuard(),
): ReaderController {
  const status = ref<ReaderStatus>('idle')
  const view = ref<ReaderView | null>(null)
  const error = ref<NewsError | null>(null)
  const stats = ref<ReaderStats | null>(null)

  function applyView(next: ReaderView): void {
    view.value = next
    if (next.state === 'failed') {
      status.value = 'failed'
      error.value = {
        code: next.errorKind ?? 'unknown',
        detail: next.errorDetail ?? '',
      }
      return
    }
    status.value = 'ready'
    error.value = next.stale
      ? { code: next.errorKind ?? 'unknown', detail: next.errorDetail ?? '' }
      : null
  }

  const inFlight = new Map<string, Promise<void>>()
  let requestSeq = 0

  async function open(itemId: string, force = false): Promise<void> {
    if (!guard.isActive()) return
    const pending = inFlight.get(itemId)
    if (pending) return pending
    const seq = ++requestSeq
    status.value = 'loading'
    view.value = null
    error.value = null
    const task = (async () => {
      try {
        const payload: Record<string, unknown> = { itemId, nowMs: Date.now() }
        if (force) payload.force = true
        const next = (await context.commands.execute('news.read-item', payload)) as ReaderView
        if (!guard.assertActive() || seq !== requestSeq) return
        applyView(next)
      } catch (e) {
        if (!guard.assertActive() || seq !== requestSeq) return
        if (isDeactivatedRejection(e)) {
          guard.deactivate('command-rejected')
          return
        }
        const parsed = parseError(e)
        error.value = parsed
        status.value = parsed.code === 'reader.disabled' ? 'disabled' : 'failed'
      } finally {
        inFlight.delete(itemId)
      }
    })()
    inFlight.set(itemId, task)
    return task
  }

  async function archive(itemId: string): Promise<void> {
    if (!guard.isActive()) return
    try {
      const next = (await context.commands.execute('news.archive-item-content', {
        itemId,
        nowMs: Date.now(),
      })) as ReaderView
      if (!guard.assertActive()) return
      applyView(next)
    } catch (e) {
      if (!guard.assertActive()) return
      if (isDeactivatedRejection(e)) {
        guard.deactivate('command-rejected')
        return
      }
      status.value = 'failed'
      error.value = parseError(e)
    }
  }

  async function retry(itemId: string): Promise<void> {
    await open(itemId, true)
  }

  function reset(): void {
    status.value = 'idle'
    view.value = null
    error.value = null
  }

  async function loadStats(): Promise<void> {
    if (!guard.isActive()) return
    try {
      const next = (await context.commands.execute('news.reader-stats')) as ReaderStats
      if (!guard.assertActive()) return
      stats.value = next
    } catch {
      if (!guard.isActive()) return
      stats.value = null
    }
  }

  async function clear(mode: ClearMode): Promise<ClearedStats> {
    if (!guard.isActive()) {
      return { clearedItems: 0, clearedBytes: 0 } as ClearedStats
    }
    const result = (await context.commands.execute('news.clear-reader-cache', {
      mode,
    })) as ClearedStats
    if (!guard.assertActive()) return result
    await loadStats()
    return result
  }

  return { status, view, error, stats, open, archive, retry, reset, loadStats, clear }
}
