<template>
  <div
    class="wb-files-root h-full min-h-0 flex"
    :style="codeThemeVars"
    data-testid="project-files-workspace"
  >
    <div
      class="wb-files-tree shrink-0 min-h-0 flex flex-col border-r border-[var(--border)]"
      data-testid="workspace-file-tree"
    >
      <ProjectFileTree
        :project-id="projectId"
        :working-dir="workingDir"
        :active="active"
        :active-path="treeActivePath"
        :settings-open="settingsOpen"
        @open="onTreeOpen"
        @settings-toggle="toggleSettings"
        @copy-path="onCopyPath"
      />
    </div>

    <div ref="codeAreaEl" class="min-w-0 min-h-0 flex-1 flex flex-col">
      <div
        v-if="splitNarrow"
        class="wb-split-narrow shrink-0"
        role="status"
        data-testid="file-split-narrow-hint"
      >
        {{ t('project.files.splitNarrowHint') }}
      </div>

      <div class="flex-1 min-h-0 grid" :class="state.split ? 'grid-cols-2' : 'grid-cols-1'">
        <ProjectFilePane
          class="min-w-0 min-h-0"
          :class="state.split ? 'border-r border-[var(--border-strong)]' : ''"
          pane="left"
          :tabs="state.left.tabs"
          :active-path="state.left.activePath"
          :active="state.activePane === 'left'"
          :visible="active"
          :project-id="projectId"
          :working-dir="workingDir"
          :split="state.split"
          :can-split="canSplit"
          :cache="cache"
          @activate="activate"
          @close="close"
          @close-others="closeOthers"
          @close-right="closeRight"
          @close-all="closeAll"
          @copy-path="onCopyPath"
          @open-right="openInRight"
          @split-toggle="toggleSplit"
          @merge-split="mergeSplit"
          @focus-pane="focusPane"
        />

        <ProjectFilePane
          v-if="state.split"
          class="min-w-0 min-h-0"
          pane="right"
          :tabs="state.right.tabs"
          :active-path="state.right.activePath"
          :active="state.activePane === 'right'"
          :visible="active"
          :project-id="projectId"
          :working-dir="workingDir"
          :split="state.split"
          :can-split="canSplit"
          :cache="cache"
          @activate="activate"
          @close="close"
          @close-others="closeOthers"
          @close-right="closeRight"
          @close-all="closeAll"
          @copy-path="onCopyPath"
          @open-right="openInRight"
          @split-toggle="toggleSplit"
          @merge-split="mergeSplit"
          @focus-pane="focusPane"
        />
      </div>
    </div>

    <CodeSettingsPanel
      :open="settingsOpen"
      :anchor-rect="settingsAnchor"
      :working-dir="workingDir"
      :settings="codeSettings.settings.value"
      @close="settingsOpen = false"
      @patch="codeSettings.patch"
      @reset="codeSettings.resetToDefaults"
    />

    <ContextMenu
      :open="!!menu.active.value"
      :x="menu.active.value?.x ?? 0"
      :y="menu.active.value?.y ?? 0"
      :label="menu.active.value?.label ?? ''"
      :items="menu.active.value?.items ?? []"
      :estimated-width="menu.active.value?.estimated.width ?? 180"
      :test-id="menu.active.value?.testId ?? 'context-menu'"
      @close="menu.close"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 工程文件视图
 *
 * 左文件树 + 右侧一或两个代码区。标签、分屏与活动侧全部由 `useFileTabPanes`
 * 持有；复制路径与菜单关闭统一在本组件收口。主视图切换时由父级 `v-show` 保活，
 * 不卸载已加载的目录与标签。
 */
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ContextMenu from '@/components/ui/ContextMenu.vue'
import CodeSettingsPanel from '@/components/projects/CodeSettingsPanel.vue'
import { useContextMenu } from '@/composables/useContextMenu'
import { useCodeViewerSettings } from '@/composables/useCodeViewerSettings'
import { useFileContentCache } from '@/composables/useFileContentCache'
import { useFileTabPanes } from '@/composables/useFileTabPanes'
import { joinAbsolutePath } from '@/utils/projects/absolutePath'
import { resolveThemeColors } from '@/utils/projects/codeThemes'
import ProjectFileTree from './ProjectFileTree.vue'
import ProjectFilePane from './ProjectFilePane.vue'

const props = defineProps<{
  projectId: string
  workingDir: string
  active: boolean
  /** 仅测试用：直接指定代码区宽度，缺省走真实测量 */
  splitContainerWidth?: number
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const {
  state,
  open,
  openInRight,
  toggleSplit,
  mergeSplit,
  activate,
  close,
  closeOthers,
  closeRight,
  closeAll,
  focusPane,
  reset,
} = useFileTabPanes({ projectId: computed(() => props.projectId) })

const cache = useFileContentCache(
  context,
  computed(() => props.projectId),
)

function onTreeOpen(name: string, path: string): void {
  open({ name: name || path.split('/').pop() || path, path })
}

const menu = useContextMenu()
const codeSettings = useCodeViewerSettings(context)
const settingsOpen = ref(false)
const settingsAnchor = ref<DOMRect | null>(null)

/** 资源管理器选中态：跟随当前活动代码区正在查看的文件 */
const treeActivePath = computed(() =>
  state.value.split && state.value.activePane === 'right'
    ? state.value.right.activePath
    : state.value.left.activePath,
)

/** 代码区底色 / 行号色随高亮主题走，标签栏与代码容器共用同一组变量 */
const codeThemeVars = computed(() => {
  const colors = resolveThemeColors(codeSettings.settings.value.themeId)
  return {
    '--code-bg-light': colors.light.background,
    '--code-bg-dark': colors.dark.background,
    '--code-fg-light': colors.light.foreground,
    '--code-fg-dark': colors.dark.foreground,
  }
})

function toggleSettings(): void {
  if (!settingsOpen.value) {
    const anchor = document.querySelector('[data-testid="files-settings-toggle"]')
    settingsAnchor.value = anchor ? anchor.getBoundingClientRect() : null
    void codeSettings.ensureLoaded()
  }
  settingsOpen.value = !settingsOpen.value
}

/** 复制路径统一在这里收口：相对路径直接用节点路径，绝对路径结合项目目录拼接 */
async function onCopyPath(kind: 'relative' | 'absolute', path: string): Promise<void> {
  const text = kind === 'relative' ? path : joinAbsolutePath(props.workingDir, path)
  if (!text) {
    toast.error(t('project.files.copyFailed'))
    return
  }
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
    await navigator.clipboard.writeText(text)
    toast.success(
      t(kind === 'relative' ? 'project.files.copiedRelative' : 'project.files.copiedAbsolute'),
    )
  } catch (e) {
    // 只记错误类型，不把路径明文写进日志
    console.error('[Project Files] copy path failed:', e)
    toast.error(t('project.files.copyFailed'))
  }
}

// ==================== 分屏宽度门禁 ====================

const codeAreaEl = ref<HTMLElement | null>(null)
/** 首帧先视为足够宽，真实测量在挂载后一帧内完成，避免窄提示闪一下 */
const measuredWidth = ref(Number.POSITIVE_INFINITY)
let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  void codeSettings.ensureLoaded()
  const el = codeAreaEl.value
  if (!el) return
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (typeof width === 'number') measuredWidth.value = width
    })
    resizeObserver.observe(el)
  }
  const width = el.getBoundingClientRect().width
  if (width > 0) measuredWidth.value = width
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  menu.close()
  cache.clear()
  void codeSettings.flush()
})

const containerWidth = computed(() => props.splitContainerWidth ?? measuredWidth.value)
const canSplit = computed(() => containerWidth.value >= 640)
const splitNarrow = computed(() => state.value.split && !canSplit.value)

watch(
  () => props.projectId,
  () => {
    reset()
    cache.clear()
    menu.close()
    settingsOpen.value = false
  },
)
</script>

<style scoped>
.wb-files-root {
  --code-bg: var(--code-bg-light, var(--bg-page));
  --tree-indent-guide: color-mix(in srgb, var(--text-primary) 12%, transparent);
}

html.dark .wb-files-root {
  --code-bg: var(--code-bg-dark, var(--code-bg-light, var(--bg-page)));
}

.wb-files-tree {
  width: clamp(180px, 26%, 320px);
  background: var(--bg-sidebar);
}

.wb-split-narrow {
  padding: 4px 10px;
  border-bottom: 1px solid var(--border);
  color: var(--text-secondary);
  background: var(--bg-card);
  font-size: calc(11px * var(--ui-scale));
}
</style>
