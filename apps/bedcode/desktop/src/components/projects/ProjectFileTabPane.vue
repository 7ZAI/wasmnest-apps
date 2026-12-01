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
        :font-family="settings.fontFamily"
        :tab-size="settings.tabSize"
        :theme-id="settings.themeId"
        :highlight-state="highlightState"
        :highlight-notice="highlightNotice"
        @retry="load"
      />
    </div>
    <div class="wb-file-statusbar shrink-0 flex items-center gap-2" :title="path">
      <span class="wb-file-breadcrumb min-w-0 flex-1">
        <template v-for="(segment, index) in pathSegments" :key="index">
          <span v-if="index > 0" class="wb-file-breadcrumb-sep" aria-hidden="true">›</span>
          <span class="wb-file-breadcrumb-segment">{{ segment }}</span>
        </template>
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
</script>
<style scoped>
.wb-file-statusbar {
  height: calc(22px * var(--ui-scale));
  padding: 0 calc(10px * var(--ui-scale));
  border-top: 1px solid var(--border);
  background: var(--bg-sidebar);
}

.wb-file-breadcrumb {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  white-space: nowrap;
  font-size: calc(11px * var(--ui-scale));
  color: var(--text-tertiary);
}

.wb-file-breadcrumb-segment {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wb-file-breadcrumb-segment:last-child {
  color: var(--text-secondary);
}

.wb-file-breadcrumb-sep {
  flex-shrink: 0;
  opacity: 0.7;
}
</style>
