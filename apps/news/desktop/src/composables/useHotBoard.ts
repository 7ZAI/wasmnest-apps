/**
 * 热榜取数（桌面端组合式）
 *
 * 平台清单与榜面都经插件命令面取回；缓存与失败窗口在后端，前端只负责
 * 「选中平台 → 读一次 → 显示快照 / 失败分类」。失败不抛成空列表：
 * `news.get-hot-board` 返回 `state=failed` 时照样落在 `board` 上。
 */
import { ref, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { HotBoard, HotEntry, HotProvider } from '../types'
import { parseError, type NewsError } from '../utils/errors'

export interface HotBoardController {
  providers: Ref<HotProvider[]>
  provider: Ref<string>
  board: Ref<HotBoard | null>
  loading: Ref<boolean>
  error: Ref<NewsError | null>
  selected: Ref<HotEntry | null>
  ensureLoaded: () => Promise<void>
  selectProvider: (id: string) => Promise<void>
  refresh: () => Promise<void>
  openEntry: (entry: HotEntry) => void
  closeEntry: () => void
}

/**
 * 创建热榜控制器。
 *
 * 首次载入由界面在切到热榜分段时调用；组合式本身不发起网络。
 */
export function useHotBoard(context: PluginContext): HotBoardController {
  const providers = ref<HotProvider[]>([])
  const provider = ref('')
  const board = ref<HotBoard | null>(null)
  const loading = ref(false)
  const error = ref<NewsError | null>(null)
  const selected = ref<HotEntry | null>(null)
  /** 请求序号：连续切换平台时只让最后一次响应落地。 */
  let requestSeq = 0

  async function loadProviders(): Promise<void> {
    const result = (await context.commands.execute('news.list-hot-providers')) as {
      providers: HotProvider[]
    }
    providers.value = result.providers ?? []
    if (!provider.value && providers.value.length) {
      provider.value = providers.value[0].id
    }
  }

  async function loadBoard(id: string, force: boolean): Promise<void> {
    if (!id) return
    const seq = ++requestSeq
    loading.value = true
    error.value = null
    try {
      const result = (await context.commands.execute('news.get-hot-board', {
        provider: id,
        force,
        nowMs: Date.now(),
      })) as HotBoard
      if (seq !== requestSeq) return
      board.value = result
    } catch (e) {
      if (seq !== requestSeq) return
      // 命令层报错时保留上一次榜单快照，不把它降级成空榜。
      error.value = parseError(e)
    } finally {
      if (seq === requestSeq) loading.value = false
    }
  }

  async function ensureLoaded(): Promise<void> {
    if (!providers.value.length) {
      loading.value = true
      try {
        await loadProviders()
      } catch (e) {
        error.value = parseError(e)
        loading.value = false
        return
      }
    }
    if (provider.value) {
      await loadBoard(provider.value, false)
    } else {
      loading.value = false
    }
  }

  async function selectProvider(id: string): Promise<void> {
    if (!id) return
    provider.value = id
    selected.value = null
    board.value = null
    await loadBoard(id, false)
  }

  async function refresh(): Promise<void> {
    await loadBoard(provider.value, true)
  }

  function openEntry(entry: HotEntry): void {
    selected.value = entry
  }

  function closeEntry(): void {
    selected.value = null
  }

  return {
    providers,
    provider,
    board,
    loading,
    error,
    selected,
    ensureLoaded,
    selectProvider,
    refresh,
    openEntry,
    closeEntry,
  }
}
