<template>
  <div ref="treeRoot" class="wb-file-tree flex flex-col h-full min-h-0" data-testid="project-files">
    <!-- 动作区：树上方不显示工作目录路径，目录信息收进代码显示设置 -->
    <div
      class="wb-tree-toolbar shrink-0 flex items-center gap-1 border-b border-[var(--border)]"
      data-testid="project-files-toolbar"
    >
      <button
        ref="collapseButtonEl"
        class="wb-tree-action"
        :aria-expanded="true"
        aria-controls="wb-files-explorer"
        :aria-label="t('project.files.collapseExplorer')"
        :title="t('project.files.collapseExplorer')"
        data-testid="files-explorer-collapse"
        @click="emit('collapse')"
      >
        <!-- 侧栏图形：填充的左列 = 面板当前展开，与 aria-expanded 同义 -->
        <svg
          class="w-3.5 h-3.5"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <rect x="3.5" y="5" width="17" height="14" rx="2" stroke-width="1.5" />
          <path stroke-width="1.5" d="M9.5 5v14" />
          <rect
            x="5.5"
            y="6.8"
            width="2.2"
            height="10.4"
            rx="1.1"
            fill="currentColor"
            stroke="none"
            opacity="0.45"
          />
        </svg>
      </button>
      <span class="wb-tree-title">{{ t('project.files.explorerTitle') }}</span>
      <span
        v-if="changesNote"
        class="wb-tree-note"
        role="status"
        data-testid="files-changes-unavailable"
        :title="t('project.files.changesUnavailableHint')"
      >
        {{ changesNote }}
      </span>
      <span class="flex-1"></span>
      <button
        class="wb-tree-action"
        :title="t('project.files.refresh')"
        :aria-label="t('project.files.refresh')"
        data-testid="files-refresh"
        @click="reload"
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.75"
            d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
          />
        </svg>
      </button>
      <button
        class="wb-tree-action"
        :title="t('project.files.collapseAll')"
        :aria-label="t('project.files.collapseAll')"
        data-testid="files-collapse-all"
        @click="collapseAll"
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.75"
            d="M5 15l7-7 7 7"
          />
        </svg>
      </button>
      <button
        class="wb-tree-action"
        :title="t('project.files.settings')"
        :aria-label="t('project.files.settings')"
        :aria-expanded="settingsOpen ? 'true' : 'false'"
        aria-controls="files-code-settings"
        data-testid="files-settings-toggle"
        @click="emit('settings-toggle')"
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.6"
            d="M12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z"
          />
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.6"
            d="M19.4 15a1.7 1.7 0 00.34 1.87l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.7 1.7 0 00-1.87-.34 1.7 1.7 0 00-1.03 1.56V21a2 2 0 11-4 0v-.09a1.7 1.7 0 00-1.11-1.56 1.7 1.7 0 00-1.87.34l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.7 1.7 0 004.6 15a1.7 1.7 0 00-1.56-1.03H3a2 2 0 110-4h.09A1.7 1.7 0 004.6 8.86a1.7 1.7 0 00-.34-1.87l-.06-.06a2 2 0 112.83-2.83l.06.06a1.7 1.7 0 001.87.34H9a1.7 1.7 0 001.03-1.56V3a2 2 0 114 0v.09A1.7 1.7 0 0015.14 4.6a1.7 1.7 0 001.87-.34l.06-.06a2 2 0 112.83 2.83l-.06.06a1.7 1.7 0 00-.34 1.87V9c.34.6.94 1 1.56 1.03H21a2 2 0 110 4h-.09A1.7 1.7 0 0019.4 15z"
          />
        </svg>
      </button>
    </div>

    <!-- 加载 / 错误 / 空态：全部显性，空白面板不冒充「没有文件」 -->
    <div
      v-if="isLoading"
      class="flex-1 flex items-center justify-center gap-2"
      data-testid="files-loading"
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
      <span class="text-[calc(11.5px*var(--ui-scale))] text-[var(--text-secondary)]">
        {{ t('project.files.loading') }}
      </span>
    </div>

    <div
      v-else-if="error"
      class="flex-1 min-h-0 overflow-y-auto px-3 py-4 text-center"
      data-testid="files-error"
    >
      <p class="text-[calc(12px*var(--ui-scale))] text-[var(--text-primary)]">
        {{ errorText }}
      </p>
      <button class="wb-btn-ghost mt-3" data-testid="files-retry" @click="reload">
        {{ t('project.files.retry') }}
      </button>
    </div>

    <div
      v-else-if="tree.length === 0"
      class="flex-1 flex items-center justify-center px-6 text-center"
      data-testid="files-empty"
    >
      <p class="text-[calc(11.5px*var(--ui-scale))] text-[var(--text-secondary)]">
        {{ t('project.files.empty') }}
      </p>
    </div>

    <div
      v-else
      class="flex-1 min-h-0 overflow-y-auto px-0 py-1"
      role="tree"
      :aria-label="t('project.files.ariaLabel')"
      data-testid="project-file-tree"
    >
      <ProjectFileTreeNode
        v-for="node in tree"
        :key="node.path || node.name"
        :node="node"
        :depth="0"
        :active-path="activePath"
        :context-target-path="menuTargetPath"
        :changed-paths="changedPaths"
        :changed-statuses="changedStatuses"
        @toggle="onToggle"
        @open="(name, path) => emit('open', name, path)"
        @menu="onNodeMenu"
        @open-diff="(path) => emit('open-diff', path)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 项目文件树（工作台右栏「文件」页签）
 *
 * 生命周期：页签可见时才读根目录（`active`），收起面板或停在「变更」页签不触发
 * 取数——也就不在用户没看到文件树时弹 fs 授权框。树状态留在本组件：页签切换
 * 用 `v-show` 保活，不因一次切走就丢掉展开态与已加载的子目录。
 */
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileTreeNode from './ProjectFileTreeNode.vue'
import { useProjectFiles, type ProjectFileNode } from '@/composables/useProjectFiles'
import { useContextMenu, type ContextMenuItem } from '@/composables/useContextMenu'
import { PROJECT_FILE_WATCH_KEY, type ProjectFileWatch } from '@/composables/useProjectFileWatch'
import {
  PROJECT_CHANGES_KEY,
  type ProjectChangeStatus,
  type ProjectChanges,
} from '@/composables/useProjectChanges'
import { joinAbsolutePath } from '@/utils/projects/absolutePath'
import { parentDirOf } from '@/utils/projects/changeMarks'
import { resolvePluginErrorText } from '@/utils/pluginError'

const props = defineProps<{
  projectId: string
  workingDir: string
  /** 当前页签是否可见：不可见不取数 */
  active: boolean
  /** 当前打开文件的路径（资源管理器选中态） */
  activePath?: string
  /** 代码显示设置浮层是否展开（驱动齿轮的 aria-expanded） */
  settingsOpen?: boolean
}>()

const emit = defineEmits<{
  open: [name: string, path: string]
  collapse: []
  'settings-toggle': []
  'copy-path': [kind: 'relative' | 'absolute', path: string]
  'open-diff': [path: string]
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const {
  tree,
  isLoading,
  error,
  loadRoot,
  toggleNode,
  collapseAll,
  refreshFolder,
  revealPath,
  reset,
} = useProjectFiles(
  context,
  computed(() => props.projectId),
)

const fileWatch = inject<ProjectFileWatch | null>(PROJECT_FILE_WATCH_KEY, null)
const changes = inject<ProjectChanges | null>(PROJECT_CHANGES_KEY, null)

/** 改动标记：非 git / 读取失败都要显性说出来，不能让「没有点」被读成「没有改动」 */
const changesNote = computed(() => {
  if (!changes) return ''
  if (changes.unavailable.value === 'not-repo') return t('project.files.changesUnavailable')
  if (changes.unavailable.value === 'failed') return t('project.files.changesFailed')
  return ''
})
const changedPaths = computed(() => changes?.changedPaths.value ?? new Set<string>())
const changedStatuses = computed<ReadonlyMap<string, ProjectChangeStatus>>(
  () => changes?.changedStatuses?.value ?? new Map<string, ProjectChangeStatus>(),
)

/** 错误文案：优先错误信封业务码，兜底本域文案（技术细节只进 console，不进界面） */
const errorText = computed(() =>
  resolvePluginErrorText(context, error.value, 'project.files.loadFailed'),
)

watch(
  () => props.projectId,
  () => {
    // 项目切换：清空旧树；若页签可见立即读新项目
    reset()
    if (props.active) void loadRoot()
  },
)

watch(
  () => props.active,
  (active) => {
    if (active) void loadRoot()
  },
  { immediate: true },
)

function reload(): void {
  // 手刷 = 全量失效：树重读、改动标记重取、已打开标签的内容下一轮都重新校验
  void loadRoot(true)
  void changes?.refresh()
  fileWatch?.invalidateAll()
}

/**
 * 登记「已展开目录的直接子项」作为轮询关注路径：树只关心条目还在不在，
 * 内容是否变化由代码区的标签各自处理。
 */
function watchedTreePaths(): string[] {
  // 资源管理器收起 / 主视图不可见时不登记树的路径：内容区标签仍由工作区自己登记
  if (!props.active) return []
  const paths: string[] = []
  const walk = (nodes: ProjectFileNode[]): void => {
    for (const node of nodes) {
      if (node.type !== 'folder') continue
      if (!node.expanded) continue
      paths.push(node.path)
      for (const child of node.children ?? []) paths.push(child.path)
      walk(node.children ?? [])
    }
  }
  walk(tree.value)
  return paths
}

let stopStatChange: (() => void) | null = null

if (fileWatch) {
  const unregister = fileWatch.registerSource(watchedTreePaths)
  stopStatChange = fileWatch.onStatChange((changed, entries) => {
    // 只对「消失的条目」重取所属层：新增文件没有元数据可循，靠手刷或重新展开
    const dirs = new Set<string>()
    for (const path of changed) {
      if (entries.get(path)?.size !== null) continue
      dirs.add(parentDirOf(path))
    }
    for (const dir of dirs) {
      void refreshFolder(dir).catch((e) => {
        console.error('[Project Files] refresh folder failed:', e)
      })
    }
  })
  onBeforeUnmount(() => {
    unregister()
    stopStatChange?.()
  })
}

// ==================== 右键菜单 ====================

const menu = useContextMenu()
/** 当前右键目标（关闭菜单后清除高亮） */
const menuTargetPath = ref('')

watch(
  () => menu.active.value,
  (active) => {
    if (!active) menuTargetPath.value = ''
  },
)

function onNodeMenu(payload: {
  x: number
  y: number
  node: ProjectFileNode
  target: HTMLElement | null
}): void {
  const path = payload.node.path || payload.node.name
  menuTargetPath.value = path
  const absolute = joinAbsolutePath(props.workingDir, path)
  const items: ContextMenuItem[] = [
    {
      id: 'copy-relative',
      label: t('project.files.menuCopyRelative'),
      testId: 'file-tree-menu-copy-relative',
      disabled: !path,
      onSelect: () => emit('copy-path', 'relative', path),
    },
    {
      id: 'copy-absolute',
      label: t('project.files.menuCopyAbsolute'),
      testId: 'file-tree-menu-copy-absolute',
      disabled: absolute === null,
      disabledHint: t('project.files.absoluteDisabledHint'),
      onSelect: () => emit('copy-path', 'absolute', path),
    },
  ]

  menu.open({
    x: payload.x,
    y: payload.y,
    label: t('project.files.ariaLabel'),
    testId: 'file-tree-menu',
    items,
    estimated: { width: 168, height: 76 },
    restoreFocus: () => payload.target?.focus(),
  })
}

async function onToggle(node: Parameters<typeof toggleNode>[0]): Promise<void> {
  try {
    await toggleNode(node)
  } catch (e) {
    console.error('[Project Files] load children failed:', e)
    toast.error(resolvePluginErrorText(context, e, 'project.files.loadFailed'))
  }
}

// ==================== 树定位（面包屑 / 外部跳转） ====================

const treeRoot = ref<HTMLElement | null>(null)
const collapseButtonEl = ref<HTMLButtonElement | null>(null)

/** 展开后把焦点送回收起按钮：收起动作本身不应让键盘焦点掉到 body */
function focusCollapse(): void {
  collapseButtonEl.value?.focus()
}

/** 展开父目录后把目标行滚进视区；找不到节点时静默结束（路径可能已不在磁盘上） */
async function reveal(path: string): Promise<void> {
  await revealPath(path)
  await nextTick()
  const rows = treeRoot.value?.querySelectorAll<HTMLElement>('[data-path]') ?? []
  const target = Array.from(rows).find((row) => row.dataset.path === path)
  if (typeof target?.scrollIntoView === 'function') {
    target.scrollIntoView({ block: 'nearest' })
  }
}

defineExpose({ reveal, focusCollapse })
</script>

<style scoped>
.wb-file-tree {
  --tree-indent-guide: color-mix(in srgb, var(--text-primary) 12%, transparent);
}

.wb-tree-toolbar {
  height: calc(35px * var(--ui-scale));
  padding: 0 calc(8px * var(--ui-scale));
}

.wb-tree-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-left: 2px;
  color: var(--text-secondary);
  font-size: calc(11px * var(--ui-scale));
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

/* 能力缺失提示：小字、紧跟在标题后，不占工具栏动作位 */
.wb-tree-note {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-left: 6px;
  color: var(--text-tertiary);
  font-size: calc(10.5px * var(--ui-scale));
}

.wb-tree-action {
  width: 1.5rem;
  height: 1.5rem;
  flex-shrink: 0;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.wb-tree-action:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.wb-tree-action:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}
</style>
