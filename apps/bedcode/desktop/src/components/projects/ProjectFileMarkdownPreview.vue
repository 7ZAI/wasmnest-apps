<template>
  <div
    ref="bodyEl"
    class="wb-md-preview"
    :style="{ colorScheme: appearance }"
    data-scroll="project-file-tab"
    data-testid="project-file-tab-preview"
  >
    <div class="wb-md-preview-page wb-md" v-html="bodyHtml"></div>
  </div>
</template>

<script setup lang="ts">
/**
 * 工程文件 Markdown 渲染预览
 *
 * 复用会话日志的 Markdown 子集渲染器：它先转义原文再拼白名单标签，输出不产生
 * `href` / `img`，因此这里 `v-html` 的注入面不含可执行标记，也不触碰前端的
 * 网络与资源访问红线。样式对齐 VS Code 的 Markdown 预览（限宽正文、标题分隔线、
 * 代码块 / 表格 / 引用块），颜色全部取代码面板的 `--code-*` 变量。
 */
import { computed, ref } from 'vue'
import { renderMarkdown } from '@/agents/utils/markdown'
import type { CodeAppearance } from '@/utils/projects/codeThemes'

const props = defineProps<{
  content: string
  /** 代码面板的深 / 浅外观：让预览里的滚动条等原生 UI 跟着一起变 */
  appearance: CodeAppearance
}>()

const bodyEl = ref<HTMLElement | null>(null)
const bodyHtml = computed(() => renderMarkdown(props.content))

defineExpose({ bodyElement: () => bodyEl.value })
</script>

<style scoped>
.wb-md-preview {
  height: 100%;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--code-bg, var(--bg-page));
  color: var(--code-fg, var(--text-primary));
}

.wb-md-preview-page {
  max-width: 920px;
  margin: 0 auto;
  padding: 22px 36px 56px;
  font-size: calc(14px * var(--ui-scale));
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.wb-md-preview-page :deep(> :first-child) {
  margin-top: 0;
}

.wb-md-preview-page :deep(h1),
.wb-md-preview-page :deep(h2),
.wb-md-preview-page :deep(h3),
.wb-md-preview-page :deep(h4),
.wb-md-preview-page :deep(h5),
.wb-md-preview-page :deep(h6) {
  margin: 1.6em 0 0.6em;
  font-weight: 600;
  line-height: 1.3;
}

.wb-md-preview-page :deep(h1) {
  padding-bottom: 0.3em;
  border-bottom: 1px solid var(--code-border, var(--border));
  font-size: 1.75em;
}

.wb-md-preview-page :deep(h2) {
  padding-bottom: 0.25em;
  border-bottom: 1px solid var(--code-border, var(--border));
  font-size: 1.4em;
}

.wb-md-preview-page :deep(h3) {
  font-size: 1.2em;
}

.wb-md-preview-page :deep(h4) {
  font-size: 1.05em;
}

.wb-md-preview-page :deep(h5),
.wb-md-preview-page :deep(h6) {
  font-size: 0.95em;
  color: var(--code-fg-muted, var(--text-secondary));
}

.wb-md-preview-page :deep(p) {
  margin: 0.7em 0;
}

.wb-md-preview-page :deep(ul),
.wb-md-preview-page :deep(ol) {
  margin: 0.7em 0;
  padding-left: 1.7em;
}

.wb-md-preview-page :deep(li) {
  margin: 0.25em 0;
}

.wb-md-preview-page :deep(li > p) {
  margin: 0;
}

.wb-md-preview-page :deep(blockquote) {
  margin: 0.9em 0;
  padding: 0.1em 1em;
  border-left: 3px solid color-mix(in srgb, var(--code-fg, currentColor) 30%, transparent);
  color: var(--code-fg-muted, var(--text-secondary));
}

.wb-md-preview-page :deep(hr) {
  margin: 1.6em 0;
  border: 0;
  border-top: 1px solid var(--code-border, var(--border));
}

.wb-md-preview-page :deep(pre) {
  margin: 0.9em 0;
  padding: 12px 14px;
  overflow-x: auto;
  border: 1px solid var(--code-border, var(--border));
  border-radius: 5px;
  background: var(--code-bg-elevated, var(--bg-card));
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 0.9em;
  line-height: 1.55;
  overscroll-behavior-x: contain;
}

.wb-md-preview-page :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: inherit;
}

.wb-md-preview-page :deep(code) {
  padding: 0.15em 0.35em;
  border-radius: 3px;
  background: color-mix(in srgb, var(--code-fg, currentColor) 12%, transparent);
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 0.9em;
}

.wb-md-preview-page :deep(table) {
  display: block;
  margin: 1em 0;
  overflow-x: auto;
  border-collapse: collapse;
  overscroll-behavior-x: contain;
}

.wb-md-preview-page :deep(th),
.wb-md-preview-page :deep(td) {
  padding: 6px 12px;
  border: 1px solid var(--code-border, var(--border));
  text-align: left;
}

.wb-md-preview-page :deep(th) {
  background: var(--code-bg-elevated, var(--bg-card));
  font-weight: 600;
}

.wb-md-preview-page :deep(span[data-md-link]) {
  color: var(--color-primary);
  text-decoration: underline dotted;
  text-underline-offset: 2px;
  cursor: help;
}

.wb-md-preview-page :deep(del) {
  color: var(--code-fg-muted, var(--text-secondary));
}

.wb-md-preview-page :deep(strong) {
  font-weight: 650;
}

.wb-md-preview-page ::selection {
  background: color-mix(in srgb, var(--color-primary) 30%, transparent);
}
</style>
