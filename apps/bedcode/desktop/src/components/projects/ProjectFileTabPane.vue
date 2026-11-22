<template>
  <div class="h-full min-h-0 flex flex-col">
    <div class="flex-1 min-h-0">
      <ProjectFileContent
        variant="panel"
        test-id-prefix="project-file-tab"
        :is-loading="isLoading"
        :has-error="!!error"
        :error-text="errorText"
        :content="content"
        :highlighted-html="highlightedHtml"
        :line-numbers="lineNumbers"
        :gutter-width="gutterWidth"
        :show-line-numbers="settings.lineNumbers"
        :word-wrap="settings.wordWrap"
        :font-size="settings.fontSize"
        :tab-size="settings.tabSize"
        :highlight-state="highlightState"
        :highlight-notice="highlightNotice"
        @retry="load"
      />
    </div>
    <div
      class="h-6 shrink-0 flex items-center gap-2 px-2 border-t border-[var(--border)] bg-[var(--bg-card)]"
    >
      <span
        class="min-w-0 flex-1 truncate wb-mono text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]"
        :title="path"
      >
        {{ path }}
      </span>
      <span
        v-if="!isLoading && !error && lineCount > 0"
        class="wb-mono shrink-0 text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]"
      >
        {{ t('project.fileViewer.lines', { n: lineCount }) }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileContent from './ProjectFileContent.vue'
import { useProjectFileContent } from '@/composables/useProjectFileContent'
import { useCodeViewerSettings } from '@/composables/useCodeViewerSettings'
import type { FileContentCache } from '@/composables/useFileContentCache'

const props = defineProps<{
  projectId: string
  path: string
  active: boolean
  /** 同一工作区共享的内容缓存（同文件双开只读一次） */
  cache?: FileContentCache
}>()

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
</script>
