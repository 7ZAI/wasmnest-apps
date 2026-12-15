<template>
  <div
    class="wb-files-root h-full min-h-0 flex"
    :style="codeThemeVars"
    data-testid="project-files-workspace"
  >
    <div
      id="wb-files-explorer"
      class="wb-files-tree shrink-0 min-h-0 flex flex-col border-r border-[var(--border)]"
      :class="{ 'wb-files-tree--collapsed': explorerCollapsed }"
      data-testid="workspace-file-tree"
    >
      <!-- 折叠后的窄轨：常驻恢复入口，不把唯一动作藏在 hover 里 -->
      <aside
        v-if="explorerCollapsed"
        class="wb-tree-rail min-h-0 flex-1 flex flex-col items-center"
        :aria-label="t('project.files.explorerTitle')"
        data-testid="files-explorer-rail"
      >
        <div class="wb-tree-rail-head">
          <button
            ref="explorerExpandEl"
            class="wb-tree-rail-action"
            :aria-expanded="false"
            aria-controls="wb-files-explorer"
            :aria-label="t('project.files.expandExplorer')"
            :title="t('project.files.expandExplorer')"
            data-testid="files-explorer-expand"
            @click="toggleExplorer()"
          >
            <svg
              class="w-3.5 h-3.5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <rect x="3.5" y="5" width="17" height="14" rx="2" stroke-width="1.5" />
              <path stroke-width="1.5" d="M9.5 5v14" />
            </svg>
          </button>
        </div>
        <span class="wb-tree-rail-label" aria-hidden="true">
          {{ t('project.files.explorerTitle') }}
        </span>
      </aside>

      <ProjectFileTree
        v-show="!explorerCollapsed"
        ref="treeRef"
        :project-id="projectId"
        :working-dir="workingDir"
        :active="active && !explorerCollapsed"
        :active-path="treeActivePath"
        :settings-open="settingsOpen"
        @open="onTreeOpen"
        @collapse="toggleExplorer()"
        @settings-toggle="toggleSettings"
        @copy-path="onCopyPath"
        @open-diff="openDiff"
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
          :changed-paths="changes.changedPaths.value"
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
          @open-diff="openDiff"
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
          :changed-paths="changes.changedPaths.value"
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
          @open-diff="openDiff"
        />
      </div>
    </div>

    <ProjectFileDiffDialog
      v-if="projectId"
      :project-id="projectId"
      :path="diffPath"
      :theme-id="codeSettings.settings.value.themeId"
      :appearance="codeSettings.settings.value.appearance"
      @close="diffPath = ''"
    />

    <CodeSettingsPanel
      :open="settingsOpen"
      :anchor-rect="settingsAnchor"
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
import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ContextMenu from '@/components/ui/ContextMenu.vue'
import CodeSettingsPanel from '@/components/projects/CodeSettingsPanel.vue'
import { useContextMenu } from '@/composables/useContextMenu'
import { useCodeViewerSettings } from '@/composables/useCodeViewerSettings'
import { useFileContentCache } from '@/composables/useFileContentCache'
import { useFileTabPanes } from '@/composables/useFileTabPanes'
import { CODE_FOLD_KEY, useCodeFoldStore } from '@/composables/useCodeFold'
import { PROJECT_FILE_WATCH_KEY, useProjectFileWatch } from '@/composables/useProjectFileWatch'
import { PROJECT_CHANGES_KEY, useProjectChanges } from '@/composables/useProjectChanges'
import { PROJECT_FILE_TREE_KEY, type ProjectFileTreeReveal } from '@/composables/useProjectFiles'
import {
  FILE_NAVIGATION_KEY,
  useFileNavigation,
  type FileNavigation,
} from '@/composables/useFileNavigation'
import { joinAbsolutePath } from '@/utils/projects/absolutePath'
import { resolveThemeColors } from '@/utils/projects/codeThemes'
import ProjectFileTree from './ProjectFileTree.vue'
import ProjectFilePane from './ProjectFilePane.vue'
import ProjectFileDiffDialog from './ProjectFileDiffDialog.vue'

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

/**
 * 变更感知与改动标记在**工作区**这一层建：文件树（已展开目录）与两侧代码区
 * （打开的标签）各自登记关注路径，统一一条 stat 命令按 1.5 秒轮询；改动标记
 * 的 git 基线由元数据变化触发防抖刷新，避免 agent 批量写入时打出一串 git。
 */
const fileWatch = useProjectFileWatch(
  context,
  computed(() => props.projectId),
  computed(() => props.active),
)
const changes = useProjectChanges(
  context,
  computed(() => props.projectId),
  computed(() => props.active),
)
provide(PROJECT_FILE_WATCH_KEY, fileWatch)
provide(PROJECT_CHANGES_KEY, changes)

/**
 * 折叠状态按「项目 + 文件」记在工作区：标签切换会重建代码区，状态不能放
 * 组件内部；两个项目之间也不能串味，所以由工作区持有、切项目时清空。
 */
const foldStore = useCodeFoldStore()
provide(CODE_FOLD_KEY, foldStore)

/**
 * 资源管理器折叠：与工作台两侧面板同一交互——收起后留窄轨（常驻恢复入口），
 * 状态写进 app KV，重进工程文件页沿用上次选择。
 */
const EXPLORER_COLLAPSED_KEY = 'project.files.explorerCollapsed'
const explorerCollapsed = ref(false)
const treeRef = ref<InstanceType<typeof ProjectFileTree> | null>(null)
const explorerExpandEl = ref<HTMLButtonElement | null>(null)

async function loadExplorerCollapsed(): Promise<void> {
  try {
    explorerCollapsed.value = (await context.storage.get(EXPLORER_COLLAPSED_KEY)) === true
  } catch (e) {
    // 读不到就按展开算：布局偏好失败不该让文件树打不开
    console.warn('[Project Files] read explorer collapsed state failed:', e)
  }
}

async function persistExplorerCollapsed(collapsed: boolean): Promise<void> {
  try {
    await context.storage.set(EXPLORER_COLLAPSED_KEY, collapsed)
  } catch (e) {
    // 写失败不影响本次交互，下次进入回到默认布局
    console.warn('[Project Files] persist explorer collapsed state failed:', e)
  }
}

async function toggleExplorer(focusControl = true): Promise<void> {
  explorerCollapsed.value = !explorerCollapsed.value
  // 设置浮层锚在资源管理器工具栏上：收起后锚点不可见，浮层一并关掉
  if (explorerCollapsed.value) settingsOpen.value = false
  void persistExplorerCollapsed(explorerCollapsed.value)
  if (!focusControl) return
  // 切换会隐藏当前按钮：把焦点交给另一态的可达入口，别让键盘焦点掉到 body
  await nextTick()
  if (explorerCollapsed.value) explorerExpandEl.value?.focus()
  else treeRef.value?.focusCollapse()
}

/**
 * 文件树在兄弟子树里：通过组件实例把「展开并定位」能力提到工作区，
 * 面包屑（代码区）与其它子级都经这一个 provider 使用，不复制树状态。
 * 浏览器收起时先展开，否则定位结果落在用户看不见的树上。
 */
provide<ProjectFileTreeReveal>(PROJECT_FILE_TREE_KEY, {
  reveal: async (path) => {
    // 定位是用户主动操作：展开资源管理器但不要把焦点从面包屑抢走
    if (explorerCollapsed.value) await toggleExplorer(false)
    await nextTick()
    await treeRef.value?.reveal(path)
  },
})

const stopWatchChanges = fileWatch.onStatChange(() => changes.refreshSoon())

/**
 * 跳转通道：大纲 / 跳行的落点统一走它。这里只负责「把目标文件摆到当前侧」，
 * 真正的滚动与高亮由代码区在正文就绪后执行（见 `ProjectFileTabPane`）。
 */
const navigation: FileNavigation = useFileNavigation({
  onJump: (entry) => {
    const current =
      state.value.split && state.value.activePane === 'right'
        ? state.value.right.activePath
        : state.value.left.activePath
    if (entry.path && entry.path !== current) {
      open({ path: entry.path, name: entry.path.split('/').pop() || entry.path })
    }
  },
})
provide(FILE_NAVIGATION_KEY, navigation)

/** `Alt+←` / `Alt+→` 沿跳转栈回退 / 前进 */
function onNavigationKeydown(event: KeyboardEvent): void {
  if (!props.active || !event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  const target = event.target as HTMLElement | null
  const tag = target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
  const handled = event.key === 'ArrowLeft' ? navigation.back() : navigation.forward()
  if (handled) event.preventDefault()
}

onMounted(() => window.addEventListener('keydown', onNavigationKeydown))

/** 所有已打开标签的路径（两侧标签都算：没显示的那侧切回来也要看到新内容） */
const openTabPaths = computed(() => {
  const paths = new Set<string>()
  for (const tab of state.value.left.tabs) paths.add(tab.path)
  for (const tab of state.value.right.tabs) paths.add(tab.path)
  return [...paths]
})

const stopWatchTabs = fileWatch.registerSource(() => openTabPaths.value)
const stopWatchCache = fileWatch.onStatChange((changed) => {
  for (const path of changed) {
    if (openTabPaths.value.includes(path)) cache.invalidate(path)
  }
})

function onTreeOpen(name: string, path: string): void {
  open({ name: name || path.split('/').pop() || path, path })
}

/**
 * 改动点的落地：点标签 / 树上的改动点直接看该文件相对最近一次提交的 diff。
 * 用一个全屏弹窗承载，不改标签状态机（diff 不是文件，不该占一个「文件标签」）。
 */
const diffPath = ref('')

function openDiff(path: string): void {
  diffPath.value = path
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

/**
 * 代码面板（标签栏 / 代码区 / 状态栏）共用一组由主题派生的颜色。
 *
 * 代码区是自成一体的面板：外观（深 / 浅）由设置决定，不跟随宿主明暗。所有派生色
 * 都从同一套背景 / 前景混出来，保证标签文字、边框在任意主题下都与底色成对。
 */
const codeThemeVars = computed(() => {
  const { themeId, appearance } = codeSettings.settings.value
  const colors = resolveThemeColors(themeId, appearance)
  return {
    '--code-bg': colors.background,
    '--code-fg': colors.foreground,
    '--code-bg-elevated': `color-mix(in srgb, ${colors.foreground} 8%, ${colors.background})`,
    '--code-border': `color-mix(in srgb, ${colors.foreground} 18%, transparent)`,
    '--code-fg-muted': `color-mix(in srgb, ${colors.foreground} 58%, transparent)`,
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
  void loadExplorerCollapsed()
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
  stopWatchChanges()
  stopWatchTabs()
  stopWatchCache()
  window.removeEventListener('keydown', onNavigationKeydown)
  void codeSettings.flush()
})

const containerWidth = computed(() => props.splitContainerWidth ?? measuredWidth.value)
const canSplit = computed(() => containerWidth.value >= 640)
const splitNarrow = computed(() => state.value.split && !canSplit.value)

watch(
  () => props.projectId,
  () => {
    reset()
    navigation.reset()
    cache.clear()
    menu.close()
    settingsOpen.value = false
    foldStore.reset()
  },
)
</script>

<style scoped>
.wb-files-root {
  --tree-indent-guide: color-mix(in srgb, var(--text-primary) 12%, transparent);
}

.wb-files-tree {
  width: clamp(180px, 26%, 320px);
  background: var(--bg-sidebar);
}

/* 收起后与工作台两侧窄轨同宽、同底色 */
.wb-files-tree--collapsed {
  width: 36px;
  background: var(--bg-card);
}

.wb-tree-rail-head {
  height: calc(35px * var(--ui-scale));
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-bottom: 1px solid var(--border);
}

.wb-tree-rail-action {
  width: 1.5rem;
  height: 1.5rem;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.wb-tree-rail-action:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.wb-tree-rail-action:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

.wb-tree-rail-label {
  writing-mode: vertical-rl;
  letter-spacing: 0.02em;
  user-select: none;
  font-size: calc(10px * var(--ui-scale));
  color: var(--text-tertiary);
}

.wb-split-narrow {
  padding: 4px 10px;
  border-bottom: 1px solid var(--border);
  color: var(--text-secondary);
  background: var(--bg-card);
  font-size: calc(11px * var(--ui-scale));
}
</style>
