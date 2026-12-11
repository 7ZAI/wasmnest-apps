/**
 * 项目文件内容读取与语法高亮（只读查看器 / 工程文件多标签共用）
 *
 * 读文件走 `project.file-content`（后端复用 file_browse 的 2MB 上限、越界与
 * 二进制判定）；错误显性展示，不用空正文冒充「文件是空的」。
 *
 * 传入内容缓存时，同路径的读取会在多个标签 / 分屏两侧之间复用；未传缓存时
 * 仍逐次读取，保持旧组件的调用契约。
 *
 * 高亮是渐进增强：正文先以纯文本出现，高亮完成后原地替换；超大 / 未知语言 /
 * 高亮失败都退回纯文本，不阻断阅读。主题或高亮开关变化时只重算着色，不重读文件。
 */
import { computed, ref, watch, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { useProjectFiles } from '@/composables/useProjectFiles'
import type {
  CachedFileEntry,
  FileContentCache,
  HighlightState,
} from '@/composables/useFileContentCache'
import type { CodeViewerSettings } from '@/utils/projects/codeViewerSettings'
import { DEFAULT_CODE_THEME_ID } from '@/utils/projects/codeThemes'
import { resolvePluginErrorText } from '@/utils/pluginError'
import { logger } from '@/utils/frontendLogger'

function mapHighlightState(status: string): HighlightState {
  if (status === 'highlighted') return 'on'
  if (status === 'too-large') return 'too-large'
  if (status === 'unsupported') return 'unsupported'
  if (status === 'disabled') return 'off'
  return 'failed'
}

export function useProjectFileContent(
  context: PluginContext,
  projectId: Ref<string>,
  path: Ref<string>,
  cache?: FileContentCache,
  codeSettings?: { readonly value: Pick<CodeViewerSettings, 'themeId' | 'highlight'> },
) {
  const { readFile } = useProjectFiles(context, projectId)

  const isLoading = ref(false)
  const error = ref<unknown>(null)
  const content = ref('')
  const fileName = ref('')
  const highlightedHtml = ref('')
  const highlightTooLarge = ref(false)
  const highlightState = ref<HighlightState>('on')
  let loadSeq = 0
  let highlightSeq = 0

  const errorText = computed(() =>
    resolvePluginErrorText(context, error.value, 'project.fileViewer.loadFailed'),
  )

  const lineCount = computed(() => (content.value === '' ? 0 : content.value.split('\n').length))
  const lineNumbers = computed(() =>
    Array.from({ length: lineCount.value }, (_, index) => index + 1).join('\n'),
  )
  const gutterWidth = computed(
    () => `calc(${Math.max(2, String(lineCount.value).length)}ch + 1.5rem)`,
  )

  function acceptEntry(entry: CachedFileEntry, seq: number): boolean {
    if (seq !== loadSeq) return false
    content.value = entry.content
    fileName.value = entry.fileName
    return true
  }

  async function applyHighlight(seq: number, text: string, file: string): Promise<void> {
    const themeId = codeSettings?.value.themeId ?? DEFAULT_CODE_THEME_ID
    const highlight = codeSettings?.value.highlight ?? true
    const mySeq = ++highlightSeq
    try {
      const { highlightFileContent } = await import('@/utils/codeHighlight')
      const result = await highlightFileContent(text, file, { themeId, highlight })
      if (mySeq !== highlightSeq || seq !== loadSeq) return

      highlightedHtml.value = ''
      highlightState.value = mapHighlightState(result.status)
      highlightTooLarge.value = result.status === 'too-large'

      if (result.status === 'highlighted') {
        highlightedHtml.value = result.html
        cache?.setHighlight(path.value, result.signature, result.html)
      } else if (result.status === 'too-large' || result.status === 'unsupported') {
        cache?.setHighlightState(path.value, highlightState.value)
      }
    } catch (e) {
      if (mySeq !== highlightSeq || seq !== loadSeq) return
      highlightState.value = 'failed'
      logger.warn('[Project File] syntax highlight failed, falling back to plain text:', e)
    }
  }

  /**
   * 缓存条目同步落到视图上
   *
   * 缓存命中时不做「清空 → loading → 再填充」：标签来回切换不应让已看过的文件
   * 重新闪一次刷新态。高亮还没算完（例如上次还没着色就被切走）时补算，正文先
   * 以纯文本呈现。
   */
  function present(entry: CachedFileEntry, seq: number): void {
    if (!acceptEntry(entry, seq)) return
    highlightedHtml.value = entry.highlight?.html ?? ''
    highlightState.value = entry.highlightState
    highlightTooLarge.value = entry.highlightState === 'too-large'
    if (!entry.highlight && entry.highlightState === 'on') {
      void applyHighlight(seq, entry.content, entry.fileName)
    }
  }

  async function load(): Promise<void> {
    const filePath = path.value
    if (!filePath) return
    const seq = ++loadSeq
    error.value = null

    const cached = cache?.get(filePath)
    if (cached) {
      isLoading.value = false
      present(cached, seq)
      return
    }

    isLoading.value = true
    content.value = ''
    fileName.value = ''
    highlightedHtml.value = ''
    highlightTooLarge.value = false
    highlightState.value = 'on'
    try {
      let entry: CachedFileEntry
      if (cache) {
        entry = await cache.ensureLoaded(filePath)
      } else {
        const file = await readFile(filePath)
        entry = {
          content: file.content,
          fileName: file.fileName,
          highlight: null,
          highlightState: 'on',
        }
      }
      present(entry, seq)
    } catch (e) {
      if (seq !== loadSeq) return
      logger.error('[Project File] read file failed:', e)
      error.value = e
    } finally {
      if (seq === loadSeq) isLoading.value = false
    }
  }

  function invalidate(): void {
    loadSeq += 1
  }

  if (codeSettings) {
    watch(
      () => [codeSettings.value.themeId, codeSettings.value.highlight] as const,
      () => {
        if (!content.value) return
        void applyHighlight(loadSeq, content.value, fileName.value)
      },
    )
  }

  return {
    isLoading,
    error,
    errorText,
    content,
    fileName,
    highlightedHtml,
    highlightTooLarge,
    highlightState,
    lineCount,
    lineNumbers,
    gutterWidth,
    load,
    invalidate,
  }
}
