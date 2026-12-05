<template>
  <div
    class="wb-file-pane"
    :class="{ 'wb-file-pane--active': split && active }"
    data-testid="file-split-pane"
    :data-pane="pane"
    :data-active="active ? 'true' : 'false'"
    @focusin="emit('focus-pane', pane)"
  >
    <div v-if="split && active" class="wb-file-pane-active-line" aria-hidden="true"></div>

    <ProjectFileTabBar
      v-if="tabs.length > 0"
      :pane="pane"
      :tabs="tabs"
      :active-path="activePath"
      :can-split="canSplit"
      :split="split"
      :working-dir="workingDir"
      :changed-paths="changedPaths"
      @activate="(targetPane, path) => emit('activate', targetPane, path)"
      @close="(targetPane, path) => emit('close', targetPane, path)"
      @close-others="(targetPane, path) => emit('close-others', targetPane, path)"
      @close-right="(targetPane, path) => emit('close-right', targetPane, path)"
      @close-all="(targetPane) => emit('close-all', targetPane)"
      @copy-path="(kind, path) => emit('copy-path', kind, path)"
      @open-right="(path) => emit('open-right', path)"
      @split-toggle="emit('split-toggle')"
      @merge-split="emit('merge-split')"
      @open-diff="(path) => emit('open-diff', path)"
    />

    <div
      v-if="tabs.length === 0"
      class="wb-file-pane-empty"
      :data-testid="split && pane === 'right' ? 'file-split-empty' : 'project-files-empty'"
    >
      <p class="text-[calc(12px*var(--ui-scale))] text-[var(--text-primary)]">
        {{ t('project.files.paneEmpty') }}
      </p>
      <p class="mt-1 text-[calc(11px*var(--ui-scale))] text-[var(--text-secondary)]">
        {{ t('project.files.paneEmptyHint') }}
      </p>
      <button
        v-if="split && pane === 'right'"
        class="wb-btn-ghost mt-3"
        data-testid="file-split-close"
        @click="emit('merge-split')"
      >
        {{ t('project.files.splitActive') }}
      </button>
    </div>

    <div
      v-else
      ref="bodyEl"
      class="min-w-0 min-h-0 flex-1"
      :id="panelId"
      role="tabpanel"
      :aria-labelledby="tabId"
      data-testid="file-tab-panel"
    >
      <ProjectFileTabPane
        :key="activePath"
        :project-id="projectId"
        :path="activePath"
        :active="visible"
        :keyboard-target="visible && active"
        :cache="cache"
        @ready="restoreScroll"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 单侧代码区
 *
 * 只渲染当前激活标签的内容面板；标签集合、分屏状态与复制动作全部由父级持有，
 * 这里只做展示与事件转发。副屏空态保留「取消分屏」入口，不自动收起布局。
 */
import { computed, inject, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileTabBar from './ProjectFileTabBar.vue'
import ProjectFileTabPane from './ProjectFileTabPane.vue'
import type { FileContentCache } from '@/composables/useFileContentCache'
import type { FileTab, PaneId } from '@/utils/projects/workspaceState'

const props = defineProps<{
  pane: PaneId
  tabs: FileTab[]
  activePath: string
  /** 该侧是否为活动侧（分屏时用于顶部指示条） */
  active: boolean
  /** 工程文件主视图是否可见（首次加载开关） */
  visible: boolean
  projectId: string
  workingDir: string
  split: boolean
  canSplit: boolean
  cache: FileContentCache
  /** 相对最近一次提交有改动的路径集合（标签改动点） */
  changedPaths?: ReadonlySet<string>
}>()

const emit = defineEmits<{
  activate: [pane: PaneId, path: string]
  close: [pane: PaneId, path: string]
  'close-others': [pane: PaneId, path: string]
  'close-right': [pane: PaneId, path: string]
  'close-all': [pane: PaneId]
  'copy-path': [kind: 'relative' | 'absolute', path: string]
  'open-right': [path: string]
  'split-toggle': []
  'merge-split': []
  'focus-pane': [pane: PaneId]
  'open-diff': [path: string]
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const bodyEl = ref<HTMLElement | null>(null)

const activeIndex = computed(() => props.tabs.findIndex((tab) => tab.path === props.activePath))
const tabId = computed(() =>
  activeIndex.value >= 0 ? `wb-tab-${props.pane}-${activeIndex.value}` : undefined,
)
const panelId = computed(() =>
  activeIndex.value >= 0 ? `wb-panel-${props.pane}-${activeIndex.value}` : undefined,
)

// 标签切换时内容面板会重建：切换前记住旧标签的滚动位置，新内容就绪后恢复。
const scrollPositions = new Map<string, { top: number; left: number }>()

function scrollContainer(): HTMLElement | null {
  return (bodyEl.value?.querySelector('[data-scroll="project-file-tab"]') ??
    null) as HTMLElement | null
}

watch(
  () => props.activePath,
  (_next, previous) => {
    if (!previous) return
    const el = scrollContainer()
    if (el) scrollPositions.set(previous, { top: el.scrollTop, left: el.scrollLeft })
  },
)

function restoreScroll(): void {
  const el = scrollContainer()
  const position = scrollPositions.get(props.activePath)
  if (!el || !position) return
  el.scrollTop = position.top
  el.scrollLeft = position.left
}
</script>

<style scoped>
.wb-file-pane {
  position: relative;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.wb-file-pane-active-line {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--color-primary);
  z-index: 2;
}

.wb-file-pane-empty {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 0 24px;
  text-align: center;
}
</style>
