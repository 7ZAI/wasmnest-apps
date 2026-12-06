<template>
  <div class="wb-tree-node">
    <div
      ref="rowEl"
      class="wb-tree-row"
      :class="{
        'wb-tree-row--context': isContextTarget,
        'wb-tree-row--active': isActive,
      }"
      :style="rowStyle"
      role="treeitem"
      :aria-level="depth + 1"
      :aria-selected="isActive"
      :aria-expanded="node.type === 'folder' ? !!node.expanded : undefined"
      :title="node.path || node.name"
      tabindex="0"
      data-testid="file-tree-item"
      :data-node-type="node.type"
      :data-path="node.path"
      :data-active="isActive ? 'true' : undefined"
      :data-context-target="isContextTarget ? 'true' : undefined"
      @click="activate"
      @keydown="onKeydown"
      @contextmenu.prevent="openMenu"
    >
      <span class="wb-tree-chevron">
        <svg v-if="node.loading" class="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
          <circle
            class="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            stroke-width="2"
          ></circle>
          <path
            class="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8v2a6 6 0 00-6 6H4z"
          ></path>
        </svg>
        <svg
          v-else-if="node.type === 'folder'"
          class="w-3.5 h-3.5 transition-transform duration-150"
          :class="node.expanded && 'rotate-90'"
          viewBox="0 0 16 16"
          fill="currentColor"
        >
          <path d="M6 4l4 4-4 4" />
        </svg>
      </span>

      <!-- 文件夹使用 VSCode 资源管理器的实心开合图标 -->
      <svg
        v-if="node.type === 'folder'"
        class="wb-tree-folder-icon"
        viewBox="0 0 16 16"
        fill="currentColor"
        aria-hidden="true"
      >
        <path
          v-if="node.expanded"
          d="M1.4 4.1c0-.7.57-1.26 1.26-1.26h2.9c.34 0 .66.14.9.38l.96.96h5.62c.7 0 1.26.57 1.26 1.26v.74H1.4V4.1z"
          opacity="0.72"
        />
        <path
          v-if="node.expanded"
          d="M1.4 6.18h13.2l-1.22 6.55c-.1.57-.6.98-1.18.98H3.2c-.7 0-1.26-.57-1.26-1.26V6.18h-.54z"
        />
        <path
          v-else
          d="M1.4 4.1c0-.7.57-1.26 1.26-1.26h2.9c.34 0 .66.14.9.38l.96.96h5.62c.7 0 1.26.57 1.26 1.26v6.46c0 .7-.57 1.26-1.26 1.26H2.66c-.7 0-1.26-.57-1.26-1.26V4.1z"
        />
      </svg>
      <FileTypeIcon v-else :name="node.name" />

      <span class="wb-tree-label" :class="node.type === 'folder' && 'wb-tree-label--folder'">
        {{ node.name }}
      </span>

      <!-- 改动点：文件自身有改动、目录其下有改动；无改动不渲染任何标记。
           文件上的点可点开 diff；目录上的点只作汇总提示（目录本身没有 diff）。 -->
      <button
        v-if="changed && node.type === 'file'"
        type="button"
        class="wb-tree-changed wb-tree-changed--action"
        :title="t('project.files.viewDiff')"
        :aria-label="t('project.files.viewDiff')"
        :data-path="node.path"
        data-testid="file-tree-changed"
        @click.stop="emit('open-diff', nodePath)"
        @keydown.stop
      ></button>
      <span
        v-else-if="changed"
        class="wb-tree-changed"
        :title="t('project.files.changedBadge')"
        :aria-label="t('project.files.changedBadge')"
        data-testid="file-tree-changed"
      ></span>
    </div>

    <!-- 子节点：文件夹展开才挂载，收起不保留 DOM（children 缓存留在数据层） -->
    <div v-if="node.type === 'folder' && node.expanded && node.children?.length" role="group">
      <ProjectFileTreeNode
        v-for="child in node.children"
        :key="child.path || child.name"
        :node="child"
        :depth="depth + 1"
        :active-path="activePath"
        :context-target-path="contextTargetPath"
        :changed-paths="changedPaths"
        @toggle="(target) => emit('toggle', target)"
        @open="(name, path) => emit('open', name, path)"
        @menu="(payload) => emit('menu', payload)"
        @open-diff="(path) => emit('open-diff', path)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 项目文件树节点（递归）
 *
 * 只负责展示与交互：展开/加载/读文件全部由父级 `ProjectFileTree` 的 composable
 * 承担。行是 `role="treeitem"` + `tabindex=0`，Enter / Space 与点击同义——
 * 文件树要能全程键盘走完，焦点可见、顺序与视觉一致。
 *
 * 视觉按 VSCode 资源管理器收口：22px 行高、每级 10px 缩进、行内缩进参考线、
 * 当前打开文件的行选中态。选中态只做视觉标记，不改变树的数据与展开状态。
 */
import FileTypeIcon from './FileTypeIcon.vue'
import { computed, inject, ref, type CSSProperties } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { ProjectFileNode } from '@/composables/useProjectFiles'
import { hasChangedUnder, isPathChanged } from '@/utils/projects/changeMarks'

defineOptions({ name: 'ProjectFileTreeNode' })

const props = defineProps<{
  node: ProjectFileNode
  depth: number
  /** 当前激活文件的路径（用于资源管理器选中态） */
  activePath?: string
  /** 当前右键目标路径（整棵树共享，用于高亮操作对象） */
  contextTargetPath?: string
  /** 相对最近一次提交有改动的路径集合（缺省 = 无标记） */
  changedPaths?: ReadonlySet<string>
}>()

const emit = defineEmits<{
  toggle: [node: ProjectFileNode]
  open: [name: string, path: string]
  menu: [payload: { x: number; y: number; node: ProjectFileNode; target: HTMLElement | null }]
  'open-diff': [path: string]
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const rowEl = ref<HTMLElement | null>(null)
const nodePath = computed(() => props.node.path || props.node.name)
const isActive = computed(() => !!props.activePath && props.activePath === nodePath.value)
const isContextTarget = computed(
  () => !!props.contextTargetPath && props.contextTargetPath === nodePath.value,
)

/** 文件看自身、目录看其下（空集合时恒 false，不给无改动文件加噪音） */
const changed = computed(() => {
  const paths = props.changedPaths
  if (!paths || paths.size === 0) return false
  return props.node.type === 'folder'
    ? hasChangedUnder(nodePath.value, paths)
    : isPathChanged(nodePath.value, paths)
})

const rowStyle = computed<CSSProperties>(() => ({
  paddingLeft: `${props.depth * 10 + 4}px`,
  '--tree-depth': String(props.depth),
}))

function activate(): void {
  if (props.node.type === 'folder') {
    emit('toggle', props.node)
    return
  }
  emit('open', props.node.name, nodePath.value)
}

function openMenu(event: MouseEvent): void {
  emit('menu', {
    x: event.clientX,
    y: event.clientY,
    node: props.node,
    target: rowEl.value,
  })
}

/** Shift+F10 / 菜单键打开同一菜单；Enter / Space 仍是展开或打开 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault()
    const rect = rowEl.value?.getBoundingClientRect()
    emit('menu', {
      x: rect ? rect.left + 24 : 0,
      y: rect ? rect.bottom : 0,
      node: props.node,
      target: rowEl.value,
    })
    return
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    activate()
  }
}
</script>

<style scoped>
.wb-tree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: calc(22px * var(--ui-scale));
  padding-right: 8px;
  color: var(--text-primary);
  cursor: pointer;
  user-select: none;
  background-color: transparent;
  background-image: repeating-linear-gradient(
    to right,
    var(--tree-indent-guide) 0 1px,
    transparent 1px 10px
  );
  background-position: 4px 0;
  background-size: calc(var(--tree-depth, 0) * 10px) 100%;
  background-repeat: no-repeat;
}

.wb-tree-row:hover {
  background-color: var(--bg-hover);
}

.wb-tree-row--active {
  background-color: color-mix(in srgb, var(--color-primary) 20%, transparent);
}

.wb-tree-row--active:hover {
  background-color: color-mix(in srgb, var(--color-primary) 25%, transparent);
}

.wb-tree-row--context {
  background-color: var(--bg-hover);
  box-shadow: inset 2px 0 0 var(--color-primary);
}

.wb-tree-row:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.wb-tree-chevron {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-tertiary);
}

.wb-tree-folder-icon {
  width: calc(16px * var(--ui-scale));
  height: calc(16px * var(--ui-scale));
  flex-shrink: 0;
  color: #519aba;
}

.wb-tree-label {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(13px * var(--ui-scale));
  color: var(--text-primary);
  line-height: 1;
}

.wb-tree-label--folder {
  font-weight: 500;
}

/* 改动点：与标签同一行的小圆点，颜色取主色（与标签栏的改动点同一口径） */
.wb-tree-changed {
  width: calc(6px * var(--ui-scale));
  height: calc(6px * var(--ui-scale));
  flex-shrink: 0;
  margin-left: auto;
  border-radius: 50%;
  background: var(--color-primary);
}

/* 可点的改动点：点小，命中区由 padding 撑到 18px，避免点不中 */
.wb-tree-changed--action {
  padding: 0;
  border: 0;
  width: calc(18px * var(--ui-scale));
  height: calc(18px * var(--ui-scale));
  background-clip: content-box;
  border-radius: 4px;
}

.wb-tree-changed--action::before {
  content: '';
  display: block;
  width: calc(6px * var(--ui-scale));
  height: calc(6px * var(--ui-scale));
  margin: auto;
  border-radius: 50%;
  background: var(--color-primary);
}

.wb-tree-changed--action:hover {
  background-color: color-mix(in srgb, var(--color-primary) 24%, transparent);
}

.wb-tree-changed--action:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}
</style>
