<template>
  <div class="h-full min-h-0 flex flex-col" @click="onFoldClick">
    <div class="flex-1 min-h-0 relative">
      <ProjectFileContent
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
        :show-line-numbers="settings.lineNumbers && !settings.wordWrap"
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
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileContent from './ProjectFileContent.vue'
import ProjectFileFindBar from './ProjectFileFindBar.vue'
import ProjectFileOutline from './ProjectFileOutline.vue'
import { useProjectFileContent } from '@/composables/useProjectFileContent'
import { useCodeViewerSettings } from '@/composables/useCodeViewerSettings'
import { useProjectFiles } from '@/composables/useProjectFiles'
import { PROJECT_FILE_TREE_KEY, type ProjectFileTreeReveal } from '@/composables/useProjectFiles'
import { useCodeSearch } from '@/composables/useCodeSearch'
import { useCodeOutline } from '@/composables/useCodeOutline'
import { CODE_FOLD_KEY, useCodeFold, type CodeFoldStore } from '@/composables/useCodeFold'
import { FILE_NAVIGATION_KEY, type FileNavigation } from '@/composables/useFileNavigation'
import { PROJECT_FILE_WATCH_KEY, type ProjectFileWatch } from '@/composables/useProjectFileWatch'
import type { FileContentCache } from '@/composables/useFileContentCache'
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
  }>(),
  { keyboardTarget: true, cache: undefined },
)

const emit = defineEmits<{
  /** 内容加载结束（成功 / 失败 / 空文件），供分屏侧恢复滚动位置 */
  ready: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const { settings, ensureLoaded } = useCodeViewerSettings(context)
onMounted(() => {
  void ensureLoaded()
})

const pathRef = computed(() => props.path)
const pathSegments = computed(() => props.path.split('/').filter(Boolean))
const {
  isLoading,
  error,
  errorText,
  content,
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
const search = useCodeSearch(content, () => contentRef.value?.bodyElement() ?? null)

const findOpen = ref(false)
const findMode = ref<'find' | 'goto'>('find')
const gotoValue = ref('')

function openFind(): void {
  findOpen.value = true
  findMode.value = 'find'
}

function openGoto(): void {
  findOpen.value = true
  findMode.value = 'goto'
  gotoValue.value = ''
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

// 着色就绪会让正文整块重建：查找标记要跟着重画，否则命中高亮会被换掉
watch(highlightedHtml, () => {
  if (search.query.value.trim() === '') return
  search.refresh()
})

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

/** 打开才取数：解析成本只在用户要大纲时付出（见 issue 04 实测） */
function openOutline(): void {
  findOpen.value = false
  search.clear()
  outlineOpen.value = true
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

function onWindowKeydown(event: KeyboardEvent): void {
  if (!props.active || !props.keyboardTarget) return
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  if (isForeignEditable(event.target)) return
  const key = event.key.toLowerCase()
  if (key === 'o' && event.shiftKey) {
    event.preventDefault()
    openOutline()
    return
  }
  if (event.shiftKey) return
  if (key === 'f') {
    event.preventDefault()
    closeOutline()
    openFind()
  } else if (key === 'g') {
    event.preventDefault()
    closeOutline()
    openGoto()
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

// 换标签 / 换项目：查找条与标记一并作废（旧文件的命中位置对新文件没有意义）
watch(
  () => [props.path, props.projectId] as const,
  () => {
    closeFind()
    closeOutline()
    outline.reset()
  },
)

// ==================== 变更感知（内容随磁盘自动更新） ====================

const fileWatch = inject<ProjectFileWatch | null>(PROJECT_FILE_WATCH_KEY, null)
/** 文件已被外部删除：显性提示，宁可露出「文件没了」也不显示一份已经不存在的旧内容 */
const missing = ref(false)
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
    if (!props.active || missing.value) return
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
