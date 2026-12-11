<template>
  <div class="h-full min-h-0 flex flex-col" @click="onRootClick">
    <!-- 大文件提示：作为内容区之上的静态条，不遮住正文首行 -->
    <div
      v-if="showPreviewDisabledNotice"
      class="wb-file-preview-notice"
      role="status"
      data-testid="file-markdown-preview-too-large"
    >
      {{ t('project.files.markdownPreviewTooLarge') }}
    </div>

    <div class="flex-1 min-h-0 relative">
      <ProjectFileMarkdownPreview
        v-if="effectiveMode === 'preview'"
        :content="content"
        :appearance="settings.appearance"
      />
      <ProjectFileContent
        v-else
        ref="contentRef"
        variant="panel"
        test-id-prefix="project-file-tab"
        :is-loading="isLoading"
        :has-error="!!error || missing"
        :error-text="missing ? t('project.fileViewer.deleted') : errorText"
        :content="content"
        :highlighted-html="highlightedHtml"
        :line-numbers="lineNumbers"
        :gutter-width="gutterWidth"
        :show-line-numbers="settings.lineNumbers"
        :word-wrap="settings.wordWrap"
        :font-size="settings.fontSize"
        :font-family="settings.fontFamily"
        :tab-size="settings.tabSize"
        :theme-id="settings.themeId"
        :appearance="settings.appearance"
        :highlight-state="highlightState"
        :highlight-notice="highlightNotice"
        @retry="reload"
      />

      <button
        v-if="showViewToggle"
        type="button"
        class="wb-file-view-toggle"
        :title="
          effectiveMode === 'preview'
            ? t('project.files.switchToSource')
            : t('project.files.switchToPreview')
        "
        data-testid="file-markdown-view-toggle"
        @click="toggleViewMode"
      >
        <svg
          class="w-3 h-3"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <template v-if="effectiveMode === 'preview'">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.8"
              d="M8 9l-3 3 3 3M16 9l3 3-3 3"
            />
          </template>
          <template v-else>
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.8"
              d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"
            />
            <circle cx="12" cy="12" r="2.6" stroke-width="1.8" />
          </template>
        </svg>
        {{
          effectiveMode === 'preview'
            ? t('project.files.markdownSource')
            : t('project.files.markdownPreview')
        }}
      </button>
      <ProjectFileOutline
        :open="outlineOpen"
        :is-loading="outline.isLoading.value"
        :symbols="outline.symbols.value"
        :reason="outline.reason.value"
        :truncated="outline.truncated.value"
        :error-text="outlineErrorText"
        @jump="jumpFromOutline"
        @close="closeOutline"
      />
      <ProjectFileFindBar
        :open="findOpen"
        :mode="findMode"
        :query="search.query.value"
        :goto-value="gotoValue"
        :current="search.current.value"
        :total="search.total.value"
        :line-total="lineCount"
        @update:query="onFindQuery"
        @update:goto-value="gotoValue = $event"
        @next="search.next()"
        @prev="search.prev()"
        @close="closeFind"
        @submit="submitGoto"
      />
      <ProjectFileDefinition
        :open="definitionOpen"
        :is-loading="definition.isLoading.value"
        :status="definition.status.value"
        :word="definition.word.value"
        :candidates="definition.candidates.value"
        :truncated="definition.truncated.value"
        :error-text="definitionErrorText"
        @select="jumpToDefinition"
        @close="closeDefinition"
      />
    </div>
    <div class="wb-file-statusbar shrink-0 flex items-center gap-2" :title="path">
      <nav
        class="wb-file-breadcrumb min-w-0 flex-1"
        :aria-label="t('project.fileViewer.breadcrumb')"
        data-testid="file-breadcrumb"
      >
        <template v-for="(segment, index) in pathSegments" :key="index">
          <span v-if="index > 0" class="wb-file-breadcrumb-sep" aria-hidden="true">›</span>
          <button
            type="button"
            class="wb-file-breadcrumb-segment"
            :data-path="segmentPath(index)"
            :aria-current="index === pathSegments.length - 1 ? 'true' : undefined"
            data-testid="file-breadcrumb-segment"
            @click="onBreadcrumbClick(index)"
          >
            {{ segment }}
          </button>
        </template>
      </nav>
      <span
        v-if="!isLoading && !error && lineCount > 0"
        class="wb-mono shrink-0 wb-file-statusbar-lines"
      >
        {{ t('project.fileViewer.lines', { n: lineCount }) }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileContent from './ProjectFileContent.vue'
import ProjectFileMarkdownPreview from './ProjectFileMarkdownPreview.vue'
import ProjectFileDefinition from './ProjectFileDefinition.vue'
import ProjectFileFindBar from './ProjectFileFindBar.vue'
import ProjectFileOutline from './ProjectFileOutline.vue'
import { useProjectFileContent } from '@/composables/useProjectFileContent'
import { useCodeViewerSettings } from '@/composables/useCodeViewerSettings'
import {
  PROJECT_FILE_TREE_KEY,
  useProjectFiles,
  type ProjectFileTreeReveal,
} from '@/composables/useProjectFiles'
import { useCodeSearch } from '@/composables/useCodeSearch'
import { useCodeOutline } from '@/composables/useCodeOutline'
import { CODE_FOLD_KEY, useCodeFold, type CodeFoldStore } from '@/composables/useCodeFold'
import {
  useCodeDefinition,
  type DefinitionCandidate,
} from '@/composables/useCodeDefinition'
import { FILE_NAVIGATION_KEY, type FileNavigation } from '@/composables/useFileNavigation'
import { PROJECT_FILE_WATCH_KEY, type ProjectFileWatch } from '@/composables/useProjectFileWatch'
import type { FileContentCache } from '@/composables/useFileContentCache'
import { isMarkdownFilename } from '@/utils/projects/fileKinds'
import type { FileViewMode } from '@/utils/projects/workspaceState'
import { resolvePluginErrorText } from '@/utils/pluginError'

const props = withDefaults(
  defineProps<{
    projectId: string
    path: string
    active: boolean
    /** 同一工作区共享的内容缓存（同文件双开只读一次） */
    cache?: FileContentCache
    /**
     * 快捷键归属：分屏时只有活动侧接管 `Ctrl+F` / `Ctrl+G`。
     * 缺省 true——单屏与独立挂载（含单测）行为不变。
     */
    keyboardTarget?: boolean
    /**
     * 查看模式：Markdown 文档可切到渲染预览。
     * 缺省源码，独立挂载（含单测）时不改变旧行为。
     */
    mode?: FileViewMode
  }>(),
  { keyboardTarget: true, cache: undefined, mode: 'source' },
)

const emit = defineEmits<{
  /** 内容加载结束（成功 / 失败 / 空文件），供分屏侧恢复滚动位置 */
  ready: []
  /** 用户切换源码 / 预览；模式记忆由所属代码区持有 */
  'update:mode': [mode: FileViewMode]
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const { settings, ensureLoaded } = useCodeViewerSettings(context)
onMounted(() => {
  void ensureLoaded()
})

const pathRef = computed(() => props.path)
const pathSegments = computed(() => props.path.split('/').filter(Boolean))
const treeReveal = inject<ProjectFileTreeReveal | null>(PROJECT_FILE_TREE_KEY, null)

/** 面包屑第 `index` 段对应的项目内相对路径（`src` → `src`，`a.ts` → `src/a.ts`） */
function segmentPath(index: number): string {
  return pathSegments.value.slice(0, index + 1).join('/')
}

function onBreadcrumbClick(index: number): void {
  void treeReveal?.reveal(segmentPath(index))
}
const {
  isLoading,
  error,
  errorText,
  content,
  fileName,
  highlightedHtml,
  highlightState,
  lineCount,
  lineNumbers,
  gutterWidth,
  load,
} = useProjectFileContent(
  context,
  computed(() => props.projectId),
  pathRef,
  props.cache,
  settings,
)

/** 文件已被外部删除：显性提示，宁可露出「文件没了」也不显示一份已经不存在的旧内容 */
const missing = ref(false)

// ==================== 源码 / Markdown 预览 ====================

/** 超过这个长度不渲染预览：整篇解析会长时间占用主线程，排版收益抵不过卡顿 */
const MARKDOWN_PREVIEW_MAX_CHARS = 200_000

const isMarkdown = computed(() => isMarkdownFilename(fileName.value || props.path))
/** 内容已就绪才谈得上预览；加载中 / 失败 / 空文件 / 已被删除都留在源码态 */
const canPreview = computed(
  () =>
    isMarkdown.value && !isLoading.value && !error.value && !missing.value && content.value !== '',
)
const previewTooLarge = computed(
  () => isMarkdown.value && content.value.length > MARKDOWN_PREVIEW_MAX_CHARS,
)
/** 请求模式 + 可预览性 → 实际渲染模式（大文件与未就绪状态一律回落源码） */
const effectiveMode = computed<FileViewMode>(() =>
  props.mode === 'preview' && canPreview.value && !previewTooLarge.value ? 'preview' : 'source',
)
const showViewToggle = computed(() => canPreview.value && !previewTooLarge.value)
const showPreviewDisabledNotice = computed(
  () => previewTooLarge.value && !isLoading.value && !error.value && !missing.value,
)

function toggleViewMode(): void {
  emit('update:mode', effectiveMode.value === 'preview' ? 'source' : 'preview')
}

const highlightNotice = computed(() => {
  if (highlightState.value === 'too-large') return t('project.fileViewer.highlightSkipped')
  if (highlightState.value === 'off') return t('project.fileViewer.highlightOff')
  if (highlightState.value === 'failed') return t('project.fileViewer.highlightFailed')
  return ''
})

let started = false

watch(
  () => props.active,
  (active) => {
    if (!active || started) return
    started = true
    void load()
  },
  { immediate: true },
)

watch(isLoading, (loading) => {
  if (!loading) emit('ready')
})

// ==================== 文件内查找 / 跳行 ====================

const contentRef = ref<InstanceType<typeof ProjectFileContent> | null>(null)
const search = useCodeSearch(
  content,
  () => contentRef.value?.bodyElement() ?? null,
  // 命中可能落在折叠区间里：定位前先展开，否则滚不到隐藏行
  (line) => {
    fold.reveal(line)
    fold.apply()
  },
)

const findOpen = ref(false)
const findMode = ref<'find' | 'goto'>('find')
const gotoValue = ref('')

function openFind(): void {
  findOpen.value = true
  findMode.value = 'find'
  definitionOpen.value = false
}

function openGoto(): void {
  findOpen.value = true
  findMode.value = 'goto'
  gotoValue.value = ''
  definitionOpen.value = false
}

/** 关闭 = 清空查询与全部高亮（不留下任何残留标记） */
function closeFind(): void {
  findOpen.value = false
  search.clear()
  gotoValue.value = ''
}

function onFindQuery(value: string): void {
  findOpen.value = true
  findMode.value = 'find'
  outlineOpen.value = false
  search.setQuery(value)
}

// 正文整块重建（着色就绪 / 换行与行号开关变化）后：查找标记与折叠都要跟着重画，
// 否则会被新 DOM 换掉。
watch(
  () => [highlightedHtml.value, settings.value.wordWrap, settings.value.lineNumbers] as const,
  () => {
    if (search.query.value.trim() !== '') search.refresh()
    fold.apply()
  },
  { flush: 'post' },
)

// ==================== 符号大纲（懒加载） ====================

const nav = inject<FileNavigation | null>(FILE_NAVIGATION_KEY, null)
const outline = useCodeOutline(
  context,
  computed(() => props.projectId),
  pathRef,
)
const outlineOpen = ref(false)
const outlineErrorText = computed(() =>
  outline.error.value
    ? resolvePluginErrorText(context, outline.error.value, 'project.outline.loadFailed')
    : '',
)

// ==================== 折叠（按符号跨度） ====================

const foldStore = inject<CodeFoldStore | null>(CODE_FOLD_KEY, null)
const fold = useCodeFold({
  store: foldStore,
  projectId: computed(() => props.projectId),
  path: pathRef,
  symbols: outline.symbols,
  // 正文一变，旧符号行号就不再可信；`useCodeOutline` 清空后折叠自然隐藏
  settled: computed(() => !outline.isLoading.value),
  bodyEl: () => contentRef.value?.bodyElement() ?? null,

  t,
})

/** 根节点事件委托：折叠开关与占位行是正文重建后动态插入的，不能逐个绑事件 */
function onRootClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  const foldTrigger = target?.closest<HTMLElement>('[data-fold-key]')
  const key = foldTrigger?.dataset.foldKey
  if (key) {
    event.stopPropagation()
    fold.toggle(key)
    return
  }
  const point = pointFromEvent(event)
  if (!point) return
  // 普通点击记住落点，F12 用「最近一次点击的符号」触发，不要求先按组合键
  lastPoint.value = point
  if (!(event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  void lookupDefinition(point)
}

// ==================== 定义跳转（Ctrl+点击 / F12） ====================

const definition = useCodeDefinition(context)
const definitionOpen = ref(false)
const definitionErrorText = computed(() =>
  definition.error.value
    ? resolvePluginErrorText(context, definition.error.value, 'project.definition.loadFailed')
    : '',
)

interface CodePoint {
  line: number
  column: number
}

const lastPoint = ref<CodePoint | null>(null)

type CaretDocument = Document & {
  caretRangeFromPoint?: (x: number, y: number) => Range | null
  caretPositionFromPoint?: (x: number, y: number) => {
    offsetNode: Node
    offset: number
  } | null
}

/** 浏览器插入点（Chromium / WebKit 用 Range，Firefox 用 position） */
function caretRangeAt(x: number, y: number): Range | null {
  const doc = document as CaretDocument
  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y)
    if (range) return range
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const position = doc.caretPositionFromPoint(x, y)
    if (!position) return null
    const range = document.createRange()
    range.setStart(position.offsetNode, position.offset)
    range.collapse(true)
    return range
  }
  return null
}

/**
 * 点击点在行内的字符列（1 起，与后端 `line/column` 同口径）。
 *
 * 用「行首到插入点的文本长度」而不是像素换算：自动换行、token span 嵌套、折叠
 * 开关插在行首都不会改变文本本身；取不到插入点（点在行外 / 纯空白）返回 null，
 * 此时不触发查询，避免猜一个列把用户送到别处。
 */
function columnAt(lineEl: HTMLElement, x: number, y: number): number | null {
  const range = caretRangeAt(x, y)
  if (!range || !lineEl.contains(range.startContainer)) return null
  try {
    const measured = document.createRange()
    measured.selectNodeContents(lineEl)
    measured.setEnd(range.startContainer, range.startOffset)
    // 后端按 Unicode 标量（Rust `char`）数列，JS 的 `length` 是 UTF-16 码元：
    // 直接取 length 会在 emoji 等代理对之后差一列
    return [...measured.toString()].length + 1
  } catch {
    return null
  }
}

function pointFromEvent(event: MouseEvent): CodePoint | null {
  const body = contentRef.value?.bodyElement()
  const target = event.target as Node | null
  if (!body || !target) return null
  const element = target.nodeType === Node.ELEMENT_NODE ? (target as Element) : target.parentElement
  const lineEl = element?.closest<HTMLElement>('[data-line]') ?? null
  if (!lineEl || !body.contains(lineEl)) return null
  const line = Number(lineEl.dataset.line)
  if (!Number.isFinite(line) || line <= 0) return null
  const column = columnAt(lineEl, event.clientX, event.clientY)
  if (column === null) return null
  return { line, column }
}

/**
 * 关闭浮层后把焦点还给打开前的元素：键盘用户不应该在面板消失后「丢焦点」。
 * 点击代码区本身不会改变 activeElement，记录的是更早的焦点位置；元素已随
 * 切标签卸载时不再强行聚焦。
 */
let focusReturn: HTMLElement | null = null

function rememberFocus(): void {
  const active = document.activeElement
  focusReturn = active instanceof HTMLElement && active !== document.body ? active : null
}

function restoreFocus(): void {
  const target = focusReturn
  focusReturn = null
  if (target?.isConnected) target.focus()
}

function closeDefinition(): void {
  definitionOpen.value = false
  restoreFocus()
}

/**
 * 三态：找到即跳；歧义 / 未找到打开候选面板。查询前关掉大纲与查找条——
 * 它们占同一块顶部空间，叠在一起会互相遮挡。
 */
async function lookupDefinition(point: CodePoint | null): Promise<void> {
  rememberFocus()
  closeOutline()
  closeFind()
  definitionOpen.value = true
  if (!point) {
    definition.reset()
    return
  }
  const result = await definition.lookup(
    props.projectId,
    props.path,
    point.line,
    point.column,
  )
  if (!result) return
  if (result.status === 'found' && result.candidates.length === 1) {
    definitionOpen.value = false
    jumpToDefinition(result.candidates[0])
  }
}

/** 跳转走统一通道：记入跳转栈，跨文件由工作区切标签后再定位 */
function jumpToDefinition(candidate: DefinitionCandidate): void {
  definitionOpen.value = false
  if (!candidate.path) return
  // 打开文件本身不产生历史：把点击位置作为来源一起入栈，Alt+← 才能回到原处
  const origin = { path: props.path, line: lastPoint.value?.line ?? 1 }
  if (nav) nav.requestJump(candidate.path, candidate.line, origin)
  else jumpTo(candidate.line)
  restoreFocus()
}

// 正文更新（自动刷新 / 切文件）后旧符号不再对应当前行号：清掉，等下一次大纲取数
watch(content, () => {
  if (outline.symbols.value.length > 0) outline.reset()
})

/** 打开才取数：解析成本只在用户要大纲时付出（见 issue 04 实测） */
function openOutline(): void {
  findOpen.value = false
  search.clear()
  outlineOpen.value = true
  definitionOpen.value = false
  void outline.load()
}

function closeOutline(): void {
  outlineOpen.value = false
}

function jumpFromOutline(line: number): void {
  closeOutline()
  // 走统一的跳转通道：记历史 + 由落点自己决定何时执行（同一文件内也一样）
  if (nav) nav.requestJump(props.path, line)
  else jumpTo(line)
}

/**
 * 落点：正文没就绪时先记下来（`pendingLine`），加载完再跳——否则会跳到还没渲染
 * 出来的行上。注册交给工作区的跳转通道，由它在新代码区挂载后再调用。
 */
const pendingLine = ref(0)

function jumpTo(line: number): void {
  if (isLoading.value || content.value === '') {
    pendingLine.value = Math.max(1, line)
    return
  }
  pendingLine.value = 0
  fold.reveal(line)
  fold.apply()
  contentRef.value?.gotoLine(line)
}

watch(
  () => [pendingLine.value, content.value, isLoading.value] as const,
  () => {
    if (!pendingLine.value || isLoading.value || content.value === '') return
    const line = pendingLine.value
    pendingLine.value = 0
    contentRef.value?.gotoLine(line)
  },
)

function submitGoto(raw: string): void {
  const line = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(line)) return
  // 先关条（清掉查找标记），再跳：避免两条高亮抢同一行
  closeFind()
  fold.reveal(line)
  fold.apply()
  contentRef.value?.gotoLine(line)
}

/** 输入类元素里不抢快捷键（自己的查找输入框除外，Ctrl+F 要能重新聚焦它） */
function isForeignEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.closest !== 'function') return false
  if (el.closest('[data-testid="file-find-bar"]')) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}

watch(effectiveMode, async (mode) => {
  // 预览里没有源码行 DOM：查找 / 大纲 / 定义浮层留着只会遮挡阅读，切到预览时
  // 一并收起；需要它们时按快捷键会自动切回源码。
  if (mode === 'preview') {
    closeFind()
    closeOutline()
    closeDefinition()
    return
  }
  // 从预览切回源码：代码区是新挂载的 DOM，按文件记着的折叠状态要重新画上去
  await nextTick()
  fold.apply()
})

/**
 * 源码态专用面板（查找 / 跳行 / 大纲 / 定义）在 Markdown 预览里没有可作用的
 * 行 DOM：先切回源码再执行，避免按键落空。
 */
async function withSourceMode(action: () => void | Promise<void>): Promise<void> {
  if (effectiveMode.value === 'preview') {
    emit('update:mode', 'source')
    await nextTick()
  }
  await action()
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!props.active || !props.keyboardTarget) return
  if (isForeignEditable(event.target)) return
  if (event.key === 'F12') {
    event.preventDefault()
    // 功能键用「最近一次点击的符号」：只读视图没有编辑器光标，最近落点就是用户
    // 正在看的位置；从没点过时由面板提示先点击一个符号。
    void withSourceMode(() => lookupDefinition(lastPoint.value))
    return
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  const key = event.key.toLowerCase()
  if (key === 'o' && event.shiftKey) {
    event.preventDefault()
    void withSourceMode(() => openOutline())
    return
  }
  if (event.shiftKey) return
  if (key === 'f') {
    event.preventDefault()
    void withSourceMode(() => {
      closeOutline()
      openFind()
    })
  } else if (key === 'g') {
    event.preventDefault()
    void withSourceMode(() => {
      closeOutline()
      openGoto()
    })
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown)
  stopJumpTarget = nav?.registerTarget(props.path, jumpTo) ?? null
})

let stopJumpTarget: (() => void) | null = null

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown)
  stopJumpTarget?.()
  stopJumpTarget = null
})

// 换标签 / 换项目：查找条、折叠与定义落点一并作废（旧文件的位置对新文件没有意义）
watch(
  () => [props.path, props.projectId] as const,
  () => {
    closeFind()
    closeOutline()
    closeDefinition()
    outline.reset()
    definition.reset()
    lastPoint.value = null
  },
)

// ==================== 变更感知（内容随磁盘自动更新） ====================

const fileWatch = inject<ProjectFileWatch | null>(PROJECT_FILE_WATCH_KEY, null)
const { readFile } = useProjectFiles(
  context,
  computed(() => props.projectId),
)

async function reload(): Promise<void> {
  missing.value = false
  props.cache?.invalidate(props.path)
  await load()
}

/**
 * 同长度改写的兜底：宿主 stat 没有修改时间，size 相同时轮询看不出差异，
 * 因此只对**当前活动标签**做一次内容比对。比对的成本是一次读取，换来的是
 * 「眼前这屏就是磁盘上的内容」这个可信任的前提。
 */
let comparing = false
async function compareContent(): Promise<void> {
  if (comparing || isLoading.value) return
  comparing = true
  try {
    const file = await readFile(props.path)
    if (file.content === content.value) return
    await reload()
  } catch {
    // 读取失败（删除 / 二进制 / 超限）不在这里改写错误态：下一次 stat 会给出结论
  } finally {
    comparing = false
  }
}

let unregisterWatch: (() => void) | null = null
let stopStatChange: (() => void) | null = null
let stopPoll: (() => void) | null = null

if (fileWatch) {
  unregisterWatch = fileWatch.registerSource(() => [props.path])
  stopStatChange = fileWatch.onStatChange((changed, entries) => {
    if (!changed.includes(props.path)) return
    const entry = entries.get(props.path)
    if (!entry || entry.size === null) {
      missing.value = true
      return
    }
    void reload()
  })
  stopPoll = fileWatch.onPoll((entries) => {
    // 分屏两侧都可见时只让活动侧做内容比对：同一文件双开不重复大读取，
    // 非活动侧切回来时仍会走下一轮（`keyboardTarget` 随焦点切换）。
    if (!props.active || !props.keyboardTarget || missing.value) return
    const entry = entries.get(props.path)
    if (!entry) return
    if (entry.size === null) {
      missing.value = true
      return
    }
    if (entry.mtimeMs === null) void compareContent()
  })
}

onBeforeUnmount(() => {
  unregisterWatch?.()
  stopStatChange?.()
  stopPoll?.()
})
</script>
<style scoped>
/* 预览 / 源码切换：悬浮在内容区右上角，固定在滚动容器之外（不随正文滚走）。
   底色取代码面板的抬高色，保证盖在任意内容上仍可读。 */
.wb-file-view-toggle {
  position: absolute;
  top: calc(8px * var(--ui-scale));
  right: calc(12px * var(--ui-scale));
  z-index: 5;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: calc(24px * var(--ui-scale));
  padding: 0 calc(9px * var(--ui-scale));
  border: 1px solid var(--code-border, var(--border));
  border-radius: 4px;
  background: var(--code-bg-elevated, var(--bg-card));
  color: var(--code-fg, var(--text-primary));
  font-size: calc(11px * var(--ui-scale));
  transition:
    color 100ms ease,
    border-color 100ms ease;
}

.wb-file-view-toggle:hover,
.wb-file-view-toggle:focus-visible {
  color: var(--code-fg, var(--text-primary));
  border-color: color-mix(in srgb, var(--code-fg, currentColor) 35%, transparent);
}

.wb-file-view-toggle:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

/* 大文件不渲染预览的显性提示：内容区之上的静态条（参与布局，不覆盖正文首行） */
.wb-file-preview-notice {
  flex: none;
  padding: 4px calc(12px * var(--ui-scale));
  border-bottom: 1px solid var(--code-border, var(--border));
  background: var(--code-bg-elevated, var(--bg-card));
  color: var(--code-fg, var(--text-primary));
  font-size: calc(11px * var(--ui-scale));
}

/* 状态栏与代码区同属一块面板：底色 / 文字都取代码主题那一套，深色代码区下面
   不会突然出现一条浅色栏。 */
.wb-file-statusbar {
  height: calc(22px * var(--ui-scale));
  padding: 0 calc(10px * var(--ui-scale));
  border-top: 1px solid var(--code-border, var(--border));
  background: var(--code-bg-elevated, var(--bg-sidebar));
}

.wb-file-breadcrumb {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  white-space: nowrap;
  font-size: calc(11px * var(--ui-scale));
  color: var(--code-fg-muted, var(--text-tertiary));
}

.wb-file-breadcrumb-segment {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wb-file-breadcrumb-segment:last-child {
  color: var(--code-fg, var(--text-secondary));
}

.wb-file-breadcrumb-sep {
  flex-shrink: 0;
  opacity: 0.7;
}

.wb-file-statusbar-lines {
  color: var(--code-fg-muted, var(--text-tertiary));
  font-size: calc(11px * var(--ui-scale));
}
</style>
