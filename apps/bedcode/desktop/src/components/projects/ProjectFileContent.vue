<template>
  <div
    class="wb-code-surface"
    :class="[`wb-code-surface--${appearance}`, variant === 'panel' ? 'h-full min-h-0' : '']"
    :style="codeStyle"
  >
    <div
      v-if="isLoading"
      class="flex items-center justify-center gap-2"
      :class="variant === 'panel' ? 'h-full' : 'py-16'"
      :data-testid="`${testIdPrefix}-loading`"
    >
      <svg class="w-4 h-4 animate-spin wb-code-muted" fill="none" viewBox="0 0 24 24">
        <circle
          class="opacity-25"
          cx="12"
          cy="12"
          r="10"
          stroke="currentColor"
          stroke-width="2"
        ></circle>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v2a6 6 0 00-6 6H4z"></path>
      </svg>
      <span class="text-[calc(12px*var(--ui-scale))] wb-code-muted">
        {{ t('project.fileViewer.loading') }}
      </span>
    </div>

    <div
      v-else-if="hasError"
      class="px-2 text-center"
      :class="variant === 'panel' ? 'h-full flex flex-col items-center justify-center' : 'py-10'"
      :data-testid="`${testIdPrefix}-error`"
    >
      <p class="text-[calc(12.5px*var(--ui-scale))] wb-code-strong">
        {{ errorText }}
      </p>
      <button
        class="wb-btn-ghost wb-code-retry mt-3"
        :data-testid="`${testIdPrefix}-retry`"
        @click="emit('retry')"
      >
        {{ t('project.files.retry') }}
      </button>
    </div>

    <div
      v-else-if="content === ''"
      class="text-center text-[calc(12px*var(--ui-scale))] wb-code-muted"
      :class="variant === 'panel' ? 'h-full flex items-center justify-center' : 'py-16'"
      :data-testid="`${testIdPrefix}-empty`"
    >
      {{ t('project.fileViewer.empty') }}
    </div>

    <div
      v-else
      :class="
        variant === 'panel'
          ? 'h-full overflow-auto'
          : 'max-h-[58vh] overflow-auto rounded-input border border-[var(--border)]'
      "
      :data-testid="`${testIdPrefix}-content`"
      :data-scroll="testIdPrefix"
    >
      <div
        v-if="highlightNotice"
        class="wb-code-notice"
        role="status"
        :data-testid="`${testIdPrefix}-highlight-notice`"
      >
        {{ highlightNotice }}
      </div>
      <!-- 不换行时行宽取 max-content（长行横向滚动）；换行时必须让代码列能收缩，
           否则父级的 max-content 宽度会让 pre-wrap 没有可折的边界。
           行号与正文同属一个行元素（行号由 `::before` 渲染），折行后按逻辑行对齐；
           行号开关只决定行元素带不带 `data-line-label`。 -->
      <div class="flex items-stretch" :class="wordWrap ? 'w-full' : 'min-w-max'">
        <div
          ref="bodyEl"
          class="wb-code wb-code-host wb-code-lines"
          :class="[wordWrap && 'wb-code--wrap min-w-0 flex-1', showLineNumbers && 'wb-code--gutter']"
          :style="showLineNumbers ? { '--code-gutter-width': gutterWidth } : undefined"
          :data-testid="isHighlighted ? `${testIdPrefix}-highlighted` : undefined"
          v-html="bodyHtml"
        ></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { HighlightState } from '@/composables/useFileContentCache'
import {
  DEFAULT_CODE_APPEARANCE,
  DEFAULT_CODE_THEME_ID,
  resolveThemeColors,
  type CodeAppearance,
  type CodeThemeId,
} from '@/utils/projects/codeThemes'
import type { CodeFontFamily } from '@/utils/projects/codeViewerSettings'
import {
  clampLine,

  linkHighlightedLines,
  plainLinesHtml,
  splitLines,
  TARGET_LINE_CLASS,
} from '@/utils/projects/codeLines'

const props = withDefaults(
  defineProps<{
    isLoading: boolean
    hasError: boolean
    errorText: string
    content: string
    highlightedHtml: string
    lineNumbers: string
    gutterWidth: string
    variant?: 'modal' | 'panel'
    testIdPrefix?: string
    showLineNumbers?: boolean
    wordWrap?: boolean
    fontSize?: number
    fontFamily?: CodeFontFamily
    tabSize?: 2 | 4 | 8
    themeId?: CodeThemeId
    appearance?: CodeAppearance
    highlightState?: HighlightState
    highlightNotice?: string
  }>(),
  {
    variant: 'modal',
    testIdPrefix: 'project-file-viewer',
    showLineNumbers: true,
    wordWrap: false,
    fontSize: 13,
    fontFamily: 'vscode',
    tabSize: 4,
    themeId: DEFAULT_CODE_THEME_ID,
    appearance: DEFAULT_CODE_APPEARANCE,
    highlightState: 'on',
    highlightNotice: '',
  },
)

const FONT_STACKS: Record<CodeFontFamily, string> = {
  vscode:
    "var(--font-mono, ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Courier New', monospace)",
  system:
    "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', 'Ubuntu Mono', 'Noto Sans Mono', monospace",
  ligatures:
    "'Cascadia Code', 'JetBrains Mono', 'Fira Code', 'SF Mono', Menlo, Consolas, 'Courier New', monospace",
}

const themeColors = computed(() => resolveThemeColors(props.themeId, props.appearance))

/**
 * 代码区是一块自成一体的面板：底色 / 前景成对取自同一套主题色，
 * 不跟随宿主明暗。`color-scheme` 让面板内的滚动条等原生 UI 跟着一起变。
 */
const codeStyle = computed(() => ({
  '--code-font-size': `${props.fontSize}px`,
  '--code-tab-size': `${props.tabSize}`,
  '--code-font-family': FONT_STACKS[props.fontFamily],
  '--code-ligatures': props.fontFamily === 'ligatures' ? 'contextual' : 'none',
  '--code-bg': themeColors.value.background,
  '--code-fg': themeColors.value.foreground,
  colorScheme: props.appearance,
}))

const emit = defineEmits<{
  retry: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

// ==================== 行可寻址 ====================

const bodyEl = ref<HTMLElement | null>(null)

const lineTotal = computed(() => splitLines(props.content).length)
const isHighlighted = computed(() => props.highlightedHtml.length > 0)

/**
 * 正文 HTML：高亮与纯文本两条分支都落成逐行元素（`data-line`），因此跳行、查找
 * 高亮与后续折叠都只依赖同一套行标识，不为降级分支另写一套定位逻辑。
 *
 * 行号作为行的 `data-line-label` 一起生成（伪元素渲染），所以换行与行号开关互不
 * 牵制：关行号只是不输出标签，正文行结构不变。
 */
const bodyHtml = computed(() =>
  isHighlighted.value
    ? linkHighlightedLines(props.highlightedHtml, props.showLineNumbers ? props.lineNumbers : '')
    : plainLinesHtml(props.content, props.showLineNumbers ? props.lineNumbers : ''),
)

/**
 * 当前高亮行。高亮是 DOM 上的视图态，而正文会在「高亮着色就绪」时整块重建
 * （纯文本 → shiki HTML），所以要把目标行记住、在重建后补一次——
 * 否则「先跳行、后着色」会把高亮吃掉。
 */
const targetLine = ref(0)

function lineElementAt(line: number): HTMLElement | null {
  const root = bodyEl.value
  if (!root) return null
  return root.querySelector<HTMLElement>(`[data-line="${line}"]`)
}

/** 清除当前行高亮（无残留：只认本组件加的那个类） */
function clearTarget(): void {
  targetLine.value = 0
  const root = bodyEl.value
  if (!root) return
  for (const el of root.querySelectorAll(`.${TARGET_LINE_CLASS}`)) {
    el.classList.remove(TARGET_LINE_CLASS)
  }
}

/**
 * 跳到第 `line` 行：越界钳制到有效范围（不报错），滚动到视区中部并高亮该行。
 *
 * 返回真正落到的行号——调用方据此更新自己的「当前行」记录，不必再算一遍钳制。
 */
function gotoLine(line: number): number {
  const target = clampLine(line, lineTotal.value)
  clearTarget()
  // 先记目标行再找元素：正文可能还没渲染出来（刚切标签 / 着色重建中），
  // 记下来后由 bodyHtml 的 watch 在渲染完补一次高亮
  targetLine.value = target
  const el = lineElementAt(target)
  if (!el) return target
  el.classList.add(TARGET_LINE_CLASS)
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
  return target
}

/** 正文容器（查找标记与跳转都作用在它内部的行元素上） */
function bodyElement(): HTMLElement | null {
  return bodyEl.value
}

// 正文重建（着色就绪 / 自动更新 / 切折行 / 行号开关）后补回目标行高亮
watch(bodyHtml, async () => {
  const line = targetLine.value
  if (!line) return
  await nextTick()
  lineElementAt(line)?.classList.add(TARGET_LINE_CLASS)
})

defineExpose({ gotoLine, clearTarget, lineTotal, bodyElement })
</script>

<style scoped>
.wb-code-surface {
  background: var(--code-bg, var(--bg-page));
  color: var(--code-fg, var(--text-primary));
}

/* 空态 / 加载 / 错误都落在代码区底色上，文字必须取代码主题前景，
   否则浅色应用主题 + 深色代码区时会出现深底深字。 */
.wb-code-muted {
  color: color-mix(in srgb, var(--code-fg, var(--text-secondary)) 62%, transparent);
}

.wb-code-strong {
  color: var(--code-fg, var(--text-primary));
}

.wb-code-retry {
  color: var(--code-fg, var(--text-secondary));
  border-color: color-mix(in srgb, var(--code-fg, currentColor) 30%, transparent);
}

.wb-code-retry:hover {
  background: color-mix(in srgb, var(--code-fg, currentColor) 10%, transparent);
  color: var(--code-fg, var(--text-primary));
}

.wb-code {
  margin: 0;
  font-family: var(--code-font-family, var(--font-mono, monospace));
  font-size: calc(var(--code-font-size, 13px) * var(--ui-scale));
  font-variant-ligatures: var(--code-ligatures, none);
  line-height: 1.5;
  tab-size: var(--code-tab-size, 4);
}

.wb-code-notice {
  position: sticky;
  left: 0;
  padding: 4px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--code-fg, currentColor) 14%, transparent);
  background: color-mix(in srgb, var(--code-fg, currentColor) 7%, transparent);
  color: color-mix(in srgb, var(--code-fg, currentColor) 70%, transparent);
  font-size: calc(11px * var(--ui-scale));
}


/* 正文由 `v-html` 注入，命中这些选择器必须走 :deep（注入的子节点没有 scope 属性）；
   高亮分支是 shiki 的 `<pre class="shiki">`，纯文本分支是我们自建的
   `<pre class="wb-code-body"><code>`，两者共用同一套内边距与前景色。 */
.wb-code-lines :deep(.shiki),
.wb-code-lines :deep(.wb-code-body) {
  margin: 0;
  padding: 8px 14px 8px 12px;
  color: var(--code-fg, var(--text-primary));
  background-color: transparent !important;
}

/* 行号自己做左内边距，代码内容的左内边距让位（否则横向滚动时行号列切换尺寸） */
.wb-code-lines.wb-code--gutter :deep(.shiki),
.wb-code-lines.wb-code--gutter :deep(.wb-code-body) {
  padding-left: 0;
}

/* 正文容器自身不再是一段文本：行由内部的 `.wb-code-line` 承担断行，
   容器只负责「整体是一个 pre 语义」。 */
.wb-code-lines {
  white-space: pre;
}

/* 逐行元素：flex 横排「行号 + 代码」（行间不保留换行符，否则 pre 会再顶出一行）。
   空行用与行高一致的最小高度撑住。`position: relative` 是折叠开关的定位基准；
   `align-items: flex-start` 让折行后的多行代码与行号一起从逻辑行首开始。 */
.wb-code-lines :deep(.wb-code-line) {
  display: flex;
  align-items: flex-start;
  position: relative;
  min-height: calc(var(--code-font-size, 13px) * var(--ui-scale) * 1.5);
}

/* 代码内容单独成项：换行开关控制它整体折行，行号不会跟着被推走 */
.wb-code-lines :deep(.wb-code-line-content) {
  flex: 1 1 auto;
  min-width: 0;
}

/* 行号由伪元素渲染：不进入文本节点（查找层的行内偏移不受影响），
   吸附在左侧（横向滚动时仍可见），背景取代码底色遮住滚过来的代码。 */
.wb-code-lines :deep(.wb-code-line[data-line-label]::before) {
  content: attr(data-line-label);
  flex: 0 0 calc(var(--code-gutter-width, 4ch) + 12px);
  width: calc(var(--code-gutter-width, 4ch) + 12px);
  box-sizing: border-box;
  align-self: stretch;
  position: sticky;
  left: 0;
  z-index: 2;
  padding: 0 14px 0 12px;
  text-align: right;
  color: color-mix(in srgb, var(--code-fg, currentColor) 45%, transparent);
  background: var(--code-bg, var(--bg-page));
  white-space: pre;
  user-select: none;
}

/* 折叠隐藏的行。`.wb-code-line` 的 `display: flex` 会盖掉 UA 的 `[hidden]`，
   必须显式再压一层，否则 `hidden` 属性等于没写。 */
.wb-code-lines :deep(.wb-code-line[hidden]) {
  display: none;
}

/* 折叠开关：绝对定位在行号列与代码之间，不占行内空间 */
.wb-code-lines :deep(.wb-code-fold-toggle) {
  position: absolute;
  left: calc(var(--code-gutter-width, 0ch) + 2px);
  top: 0.75em;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--code-fg-muted, var(--text-tertiary));
  cursor: pointer;
  opacity: 0.55;
}

.wb-code-lines :deep(.wb-code-fold-toggle[aria-expanded='false']) {
  transform: rotate(-90deg);
}

.wb-code-lines :deep(.wb-code-fold-toggle:hover),
.wb-code-lines :deep(.wb-code-fold-toggle:focus-visible) {
  color: var(--code-fg, var(--text-primary));
  opacity: 1;
}

/* 折叠占位行：占住被藏起来那些行的位置，点它展开 */
.wb-code-lines :deep(.wb-code-fold-placeholder) {
  display: block;
  width: 100%;
  min-height: calc(var(--code-font-size, 13px) * var(--ui-scale) * 1.5);
  padding: 0;
  border: 0;
  background: color-mix(in srgb, var(--code-fg, currentColor) 6%, transparent);
  color: var(--code-fg-muted, var(--text-tertiary));
  font-family: inherit;
  font-size: calc(11px * var(--ui-scale));
  text-align: left;
  cursor: pointer;
}

.wb-code-lines :deep(.wb-code-fold-placeholder:hover),
.wb-code-lines :deep(.wb-code-fold-placeholder:focus-visible) {
  color: var(--code-fg, var(--text-primary));
}

/* 跳转目标行：整行底色 + 左侧标记，滚动离开后仍保留（读到这里才清除或跳去别处） */
.wb-code-lines :deep(.wb-code-line--target) {
  background: color-mix(in srgb, var(--color-primary) 22%, transparent);
  box-shadow: inset 2px 0 0 var(--color-primary);
}

/* 查找：非当前命中按行弱高亮（回答「这行有没有」），当前命中精确到字符。
   两种标记都由查找层在 DOM 上挂/摘，不写进高亮结果。 */
.wb-code-lines :deep(.wb-code-line--match) {
  background: color-mix(in srgb, var(--code-fg, currentColor) 9%, transparent);
}

.wb-code-lines :deep(mark.wb-code-find-hit) {
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-primary) 48%, transparent);
  color: inherit;
}

.wb-code-lines :deep(pre) {
  font: inherit;
}

.wb-code-lines :deep(code) {
  font: inherit;
  white-space: pre;
}

.wb-code-surface--light :deep(.shiki span) {
  color: var(--shiki-light);
}

.wb-code-surface--dark :deep(.shiki span) {
  color: var(--shiki-dark);
}

/* 换行规则放在基础规则之后并抬高特异性：shiki 与纯文本分支都给 code 设了
   `white-space: pre`，同特异性下后写的 pre 会覆盖掉换行开关。 */
.wb-code.wb-code--wrap,
.wb-code.wb-code--wrap :deep(.shiki),
.wb-code.wb-code--wrap :deep(code) {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.wb-code ::selection,
.wb-code :deep(.shiki) ::selection {
  background: color-mix(in srgb, var(--color-primary) 30%, transparent);
}
</style>
