/**
 * 工程文件内容缓存
 *
 * 同一文件可能在左右两侧同时打开，也可能被反复切换。缓存以路径为键，未命中时
 * 合并并发请求，保证一次会话里同一文件只发一次读取命令。条目上限 12，超出淘汰
 * 最久未访问项；读取失败不写缓存，下次仍可重试。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import type { Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'

export type HighlightState = 'on' | 'off' | 'too-large' | 'unsupported' | 'failed'

export interface CachedFileEntry {
  content: string
  fileName: string
  /** 高亮 HTML 与其签名；null 表示尚未高亮 */
  highlight: { html: string; signature: string } | null
  highlightState: HighlightState
}

export type FileContentCache = ReturnType<typeof useFileContentCache>

const MAX_ENTRIES = 12

export function useFileContentCache(context: PluginContext, projectId: Ref<string>) {
  const entries = new Map<string, CachedFileEntry>()
  const inflight = new Map<string, Promise<CachedFileEntry>>()
  let accessOrder: string[] = []

  function touch(path: string): void {
    accessOrder = accessOrder.filter((item) => item !== path)
    accessOrder.push(path)
  }

  function evictOverflow(keepPath: string): void {
    while (entries.size > MAX_ENTRIES) {
      const victim = accessOrder.find((path) => path !== keepPath && entries.has(path))
      if (!victim) break
      entries.delete(victim)
      accessOrder = accessOrder.filter((path) => path !== victim)
    }
  }

  function get(path: string): CachedFileEntry | undefined {
    const entry = entries.get(path)
    if (entry) touch(path)
    return entry
  }

  async function readFromCommand(path: string): Promise<CachedFileEntry> {
    const raw = (await invokeCommand(context, COMMANDS.PROJECT_FILE_CONTENT, {
      projectId: projectId.value,
      filePath: path,
    })) as { content?: unknown; fileName?: unknown } | null

    if (typeof raw?.content !== 'string') {
      throw new Error('project.file-content returned no content')
    }

    return {
      content: raw.content,
      fileName:
        typeof raw.fileName === 'string' && raw.fileName
          ? raw.fileName
          : path.split('/').pop() || path,
      highlight: null,
      highlightState: 'on',
    }
  }

  /** 读取文件；同路径并发请求共用同一个 Promise */
  function ensureLoaded(path: string): Promise<CachedFileEntry> {
    const cached = entries.get(path)
    if (cached) {
      touch(path)
      return Promise.resolve(cached)
    }

    const pending = inflight.get(path)
    if (pending) return pending

    const promise = readFromCommand(path)
      .then((entry) => {
        entries.set(path, entry)
        touch(path)
        evictOverflow(path)
        return entry
      })
      .finally(() => {
        inflight.delete(path)
      })

    inflight.set(path, promise)
    return promise
  }

  function setHighlight(path: string, signature: string, html: string): void {
    const entry = entries.get(path)
    if (!entry) return
    entry.highlight = { html, signature }
    entry.highlightState = 'on'
    touch(path)
  }

  function setHighlightState(path: string, state: HighlightState): void {
    const entry = entries.get(path)
    if (!entry) return
    entry.highlightState = state
    touch(path)
  }

  function invalidate(path: string): void {
    entries.delete(path)
    accessOrder = accessOrder.filter((item) => item !== path)
  }

  function clear(): void {
    entries.clear()
    inflight.clear()
    accessOrder = []
  }

  return { get, ensureLoaded, setHighlight, setHighlightState, invalidate, clear }
}
