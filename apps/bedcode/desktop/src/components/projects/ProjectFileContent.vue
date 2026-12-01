<template>
  <div
    class="wb-code-surface"
    :class="variant === 'panel' ? 'h-full min-h-0' : ''"
    :style="codeStyle"
  >
    <div
      v-if="isLoading"
      class="flex items-center justify-center gap-2"
      :class="variant === 'panel' ? 'h-full' : 'py-16'"
      :data-testid="`${testIdPrefix}-loading`"
    >
      <svg
        class="w-4 h-4 animate-spin text-[var(--text-secondary)]"
        fill="none"
        viewBox="0 0 24 24"
      >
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
      <span class="text-[calc(12px*var(--ui-scale))] text-[var(--text-secondary)]">
        {{ t('project.fileViewer.loading') }}
      </span>
    </div>

    <div
      v-else-if="hasError"
      class="px-2 text-center"
      :class="variant === 'panel' ? 'h-full flex flex-col items-center justify-center' : 'py-10'"
      :data-testid="`${testIdPrefix}-error`"
    >
      <p class="text-[calc(12.5px*var(--ui-scale))] text-[var(--text-primary)]">
        {{ errorText }}
      </p>
      <button
        class="wb-btn-ghost mt-3"
        :data-testid="`${testIdPrefix}-retry`"
        @click="emit('retry')"
      >
        {{ t('project.files.retry') }}
      </button>
    </div>

    <div
      v-else-if="content === ''"
      class="text-center text-[calc(12px*var(--ui-scale))] text-[var(--text-secondary)]"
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
      <div class="flex min-w-max items-stretch">
        <pre
          v-if="showLineNumbers"
          class="wb-code wb-code-gutter shrink-0 select-none"
          :style="{ width: gutterWidth }"
          aria-hidden="true"
          >{{ lineNumbers }}</pre>
        <div
          v-if="highlightedHtml"
          class="wb-code wb-code-host"
          :class="wordWrap && 'wb-code--wrap'"
          :data-testid="`${testIdPrefix}-highlighted`"
          v-html="highlightedHtml"
        ></div>
        <pre
          v-else
          class="wb-code wb-code-body"
          :class="wordWrap && 'wb-code--wrap'"
        ><code>{{ content }}</code></pre>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { HighlightState } from '@/composables/useFileContentCache'
import { resolveThemeColors, type CodeThemeId } from '@/utils/projects/codeThemes'
import type { CodeFontFamily } from '@/utils/projects/codeViewerSettings'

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
    themeId: 'auto',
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

const themeColors = computed(() => resolveThemeColors(props.themeId))

const codeStyle = computed(() => ({
  '--code-font-size': `${props.fontSize}px`,
  '--code-tab-size': `${props.tabSize}`,
  '--code-font-family': FONT_STACKS[props.fontFamily],
  '--code-ligatures': props.fontFamily === 'ligatures' ? 'contextual' : 'none',
  '--code-bg-light': themeColors.value.light.background,
  '--code-bg-dark': themeColors.value.dark.background,
  '--code-fg-light': themeColors.value.light.foreground,
  '--code-fg-dark': themeColors.value.dark.foreground,
}))

const emit = defineEmits<{
  retry: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)
</script>

<style scoped>
.wb-code-surface {
  background: var(--code-bg-light, var(--bg-page));
}

html.dark .wb-code-surface {
  background: var(--code-bg-dark, var(--code-bg-light, var(--bg-page)));
}

.wb-code {
  margin: 0;
  font-family: var(--code-font-family, var(--font-mono, monospace));
  font-size: calc(var(--code-font-size, 13px) * var(--ui-scale));
  font-variant-ligatures: var(--code-ligatures, none);
  line-height: 1.5;
  tab-size: var(--code-tab-size, 4);
}

.wb-code--wrap,
.wb-code--wrap :deep(.shiki),
.wb-code--wrap :deep(code) {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.wb-code-notice {
  position: sticky;
  left: 0;
  padding: 4px 12px;
  border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  background: color-mix(in srgb, var(--text-primary) 6%, transparent);
  color: color-mix(in srgb, var(--code-fg-light, var(--text-tertiary)) 70%, transparent);
  font-size: calc(11px * var(--ui-scale));
}

html.dark .wb-code-notice {
  color: color-mix(in srgb, var(--code-fg-dark, var(--text-tertiary)) 70%, transparent);
}

.wb-code-gutter {
  position: sticky;
  left: 0;
  z-index: 1;
  padding: 8px 14px 8px 8px;
  text-align: right;
  color: color-mix(in srgb, var(--code-fg-light, var(--text-tertiary)) 52%, transparent);
  background: var(--code-bg-light, var(--bg-page));
}

html.dark .wb-code-gutter {
  color: color-mix(in srgb, var(--code-fg-dark, var(--text-tertiary)) 52%, transparent);
  background: var(--code-bg-dark, var(--code-bg-light, var(--bg-page)));
}

.wb-code-body,
.wb-code-host :deep(.shiki) {
  padding: 8px 14px 8px 12px;
  color: var(--code-fg-light, var(--text-primary));
  background-color: transparent !important;
  background-image: repeating-linear-gradient(
    to right,
    var(--code-indent-guide) 0 1px,
    transparent 1px calc(var(--code-tab-size, 4) * 1ch)
  );
  background-position: 12px 0;
  background-repeat: repeat-x;
}

html.dark .wb-code-body,
html.dark .wb-code-host :deep(.shiki) {
  color: var(--code-fg-dark, var(--text-primary));
}

.wb-code-body code {
  font: inherit;
  white-space: pre;
}

.wb-code-host :deep(.shiki) {
  margin: 0;
  font: inherit;
}

.wb-code-host :deep(code) {
  font: inherit;
  white-space: pre;
}

.wb-code-host :deep(.shiki span) {
  color: var(--shiki-light);
}

.wb-code ::selection,
.wb-code-body ::selection,
.wb-code-host :deep(.shiki) ::selection {
  background: color-mix(in srgb, var(--color-primary) 30%, transparent);
}

.wb-code-surface {
  --code-indent-guide: color-mix(in srgb, var(--text-primary) 10%, transparent);
}
</style>

<style>
html.dark .wb-code-host .shiki,
html.dark .wb-code-host .shiki span {
  color: var(--shiki-dark);
}
</style>
