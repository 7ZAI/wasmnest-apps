<template>
  <div class="wb-file-tabbar" data-testid="file-tab-bar" :data-pane="pane">
    <div ref="tabListEl" class="wb-file-tabs" role="tablist" :aria-label="t('project.files.tabs')">
      <div
        v-for="(tab, index) in tabs"
        :id="tabId(index)"
        :key="tab.path"
        ref="tabEls"
        class="wb-file-tab"
        :class="{ 'wb-file-tab--active': tab.path === activePath }"
        role="tab"
        :aria-selected="tab.path === activePath"
        :tabindex="tab.path === activePath ? 0 : -1"
        :title="tab.path"
        :data-pane="pane"
        :data-path="tab.path"
        data-testid="file-tab"
        @click="emit('activate', pane, tab.path)"
        @keydown="onKeydown($event, index)"
        @auxclick.prevent="onAuxClick"
        @contextmenu.prevent="openMenu($event, tab, index)"
      >
        <FileTypeIcon :name="tab.name" />
        <span class="wb-file-tab-name">{{ tab.name }}</span>
        <button
          v-if="isChanged(tab.path)"
          type="button"
          class="wb-file-tab-changed"
          :title="t('project.files.viewDiff')"
          :aria-label="t('project.files.viewDiff')"
          :data-path="tab.path"
          data-testid="file-tab-changed"
          @click.stop="emit('open-diff', tab.path)"
          @keydown.stop
        ></button>
        <button
          type="button"
          class="wb-file-tab-close"
          :title="t('project.files.closeTab', { name: tab.name })"
          :aria-label="t('project.files.closeTab', { name: tab.name })"
          :data-pane="pane"
          data-testid="file-tab-close"
          @click.stop="emit('close', pane, tab.path)"
          @keydown.stop
        >
          <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.75"
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      </div>
    </div>

    <button
      v-if="pane === 'left' && tabs.length > 0"
      type="button"
      class="wb-file-tabbar-split"
      :class="{ 'wb-file-tabbar-split--active': split }"
      :disabled="!split && !canSplit"
      :aria-pressed="split ? 'true' : 'false'"
      :aria-label="split ? t('project.files.splitActive') : t('project.files.splitToggle')"
      :title="split ? t('project.files.splitActive') : t('project.files.splitUnavailable')"
      data-testid="file-tabs-split-toggle"
      @click="onSplitClick"
    >
      <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="1.6"
          d="M4 5.5h16v13H4zM12 5.5v13"
        />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
/**
 * 单侧标签栏
 *
 * 视觉对齐 VS Code 编辑器标签：文件图标 + 文件名 + 常显关闭按钮，激活项有底部
 * 形状标识。每侧独立 tablist 与 roving tabindex；分屏按钮只出现在主（左）侧。
 */
import { inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import FileTypeIcon from './FileTypeIcon.vue'
import { useContextMenu, type ContextMenuItem } from '@/composables/useContextMenu'
import { joinAbsolutePath } from '@/utils/projects/absolutePath'
import { isPathChanged } from '@/utils/projects/changeMarks'
import type { FileTab, PaneId } from '@/utils/projects/workspaceState'

const props = defineProps<{
  pane: PaneId
  tabs: FileTab[]
  activePath: string
  canSplit: boolean
  split: boolean
  workingDir: string
  /** 相对最近一次提交有改动的路径集合（缺省 = 不显示改动点） */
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
  'open-diff': [path: string]
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const tabListEl = ref<HTMLElement | null>(null)
const tabEls = ref<HTMLElement[]>([])
const menu = useContextMenu()

function tabId(index: number): string {
  return `wb-tab-${props.pane}-${index}`
}

function isChanged(path: string): boolean {
  return props.changedPaths ? isPathChanged(path, props.changedPaths) : false
}

watch(
  () => props.activePath,
  async () => {
    await nextTick()
    const el = tabListEl.value?.querySelector<HTMLElement>(
      '[data-testid="file-tab"][aria-selected="true"]',
    )
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  },
)

function focusTab(index: number): void {
  void nextTick(() => tabEls.value[index]?.focus())
}

function onKeydown(event: KeyboardEvent, index: number): void {
  const tab = props.tabs[index]
  if (!tab) return

  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault()
    const target = tabEls.value[index]
    const rect = target?.getBoundingClientRect()
    openMenuAt(tab, index, rect ? rect.left + 24 : 0, rect ? rect.bottom : 0, target)
    return
  }

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    emit('activate', props.pane, tab.path)
    return
  }

  if (
    event.key !== 'ArrowLeft' &&
    event.key !== 'ArrowRight' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  ) {
    return
  }
  event.preventDefault()

  const last = props.tabs.length - 1
  let next = index
  if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1
  else if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = last

  const nextTab = props.tabs[next]
  if (!nextTab) return
  emit('activate', props.pane, nextTab.path)
  focusTab(next)
}

function onAuxClick(event: MouseEvent): void {
  if (event.button !== 1) return
  const path = (event.currentTarget as HTMLElement | null)?.dataset.path
  if (path) emit('close', props.pane, path)
}

function onSplitClick(): void {
  if (props.split) emit('merge-split')
  else emit('split-toggle')
}

function openMenu(event: MouseEvent, tab: FileTab, index: number): void {
  const target = event.currentTarget as HTMLElement | null
  openMenuAt(tab, index, event.clientX, event.clientY, target)
}

function openMenuAt(
  tab: FileTab,
  index: number,
  x: number,
  y: number,
  target: HTMLElement | null,
): void {
  const absolute = joinAbsolutePath(props.workingDir, tab.path)
  const onlyTab = props.tabs.length <= 1
  const noRight = index < 0 || index >= props.tabs.length - 1

  const items: ContextMenuItem[] = [
    {
      id: 'close',
      label: t('project.files.menuClose'),
      testId: 'file-tab-menu-close',
      onSelect: () => emit('close', props.pane, tab.path),
    },
    {
      id: 'close-others',
      label: t('project.files.menuCloseOthers'),
      testId: 'file-tab-menu-close-others',
      disabled: onlyTab,
      disabledHint: t('project.files.onlyTabHint'),
      onSelect: () => emit('close-others', props.pane, tab.path),
    },
    {
      id: 'close-right',
      label: t('project.files.menuCloseRight'),
      testId: 'file-tab-menu-close-right',
      disabled: noRight,
      disabledHint: t('project.files.noTabRightHint'),
      onSelect: () => emit('close-right', props.pane, tab.path),
    },
    {
      id: 'close-all',
      label: t('project.files.menuCloseAll'),
      testId: 'file-tab-menu-close-all',
      danger: true,
      onSelect: () => emit('close-all', props.pane),
    },
    {
      id: 'copy-relative',
      label: t('project.files.menuCopyRelative'),
      testId: 'file-tab-menu-copy-relative',
      separatorBefore: true,
      onSelect: () => emit('copy-path', 'relative', tab.path),
    },
    {
      id: 'copy-absolute',
      label: t('project.files.menuCopyAbsolute'),
      testId: 'file-tab-menu-copy-absolute',
      disabled: absolute === null,
      disabledHint: t('project.files.absoluteDisabledHint'),
      onSelect: () => emit('copy-path', 'absolute', tab.path),
    },
    {
      id: 'open-right',
      label: t('project.files.menuOpenRight'),
      testId: 'file-tab-menu-open-right',
      separatorBefore: true,
      disabled: !props.canSplit,
      disabledHint: t('project.files.splitUnavailable'),
      onSelect: () => emit('open-right', tab.path),
    },
  ]

  menu.open({
    x,
    y,
    label: t('project.files.tabs'),
    testId: 'file-tab-menu',
    items,
    estimated: { width: 196, height: 240 },
    restoreFocus: () => target?.focus(),
  })
}
</script>

<style scoped>
/* 标签栏属于代码面板：底色 / 文字全部取代码主题那一套（见 ProjectFilesWorkspace
   的 --code-* 变量），否则深色代码区上会压着一条浅色标签栏、或深底配深字。 */
.wb-file-tabbar {
  height: calc(35px * var(--ui-scale));
  flex-shrink: 0;
  display: flex;
  align-items: stretch;
  border-bottom: 1px solid var(--code-border, var(--border));
  background: var(--code-bg-elevated, var(--bg-card));
}

.wb-file-tabs {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: stretch;
  overflow-x: auto;
  scrollbar-width: thin;
  scroll-padding-inline: 8px;
  overscroll-behavior-x: contain;
}

.wb-file-tab {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: calc(90px * var(--ui-scale));
  max-width: calc(240px * var(--ui-scale));
  padding: 0 calc(8px * var(--ui-scale)) 0 calc(10px * var(--ui-scale));
  color: var(--code-fg-muted, var(--text-secondary));
  background: transparent;
  box-shadow: inset -1px 0 0 var(--code-border, var(--border));
  cursor: pointer;
  user-select: none;
}

.wb-file-tab:hover {
  background: color-mix(in srgb, var(--code-fg, currentColor) 8%, transparent);
  color: var(--code-fg, var(--text-primary));
}

.wb-file-tab--active {
  background: var(--code-bg, var(--bg-page));
  color: var(--code-fg, var(--text-primary));
  box-shadow: none;
}

.wb-file-tab--active::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 1px;
  background: var(--color-primary);
}

.wb-file-tab:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.wb-file-tab-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(13px * var(--ui-scale));
}

/* 改动点：与文件树同一口径的小圆点，常显（隐藏起来就失去「一眼看出改过」的意义） */
.wb-file-tab-changed {
  width: calc(6px * var(--ui-scale));
  height: calc(6px * var(--ui-scale));
  flex-shrink: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--color-primary);
}

.wb-file-tab-changed:hover,
.wb-file-tab-changed:focus-visible {
  outline: 1px solid var(--color-primary);
  outline-offset: 2px;
}

.wb-file-tab-close {
  width: calc(16px * var(--ui-scale));
  height: calc(16px * var(--ui-scale));
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--code-fg-muted, var(--text-tertiary));
  opacity: 0;
  transition:
    opacity 100ms ease,
    background-color 100ms ease,
    color 100ms ease;
}

.wb-file-tab:hover .wb-file-tab-close,
.wb-file-tab--active .wb-file-tab-close,
.wb-file-tab-close:focus-visible {
  opacity: 1;
}

.wb-file-tab-close:hover,
.wb-file-tab-close:focus-visible {
  background: color-mix(in srgb, var(--code-fg, currentColor) 14%, transparent);
  color: var(--code-fg, var(--text-primary));
  outline: none;
}

.wb-file-tabbar-split {
  width: calc(24px * var(--ui-scale));
  height: calc(24px * var(--ui-scale));
  align-self: center;
  margin: 0 6px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--code-fg-muted, var(--text-secondary));
}

.wb-file-tabbar-split:hover:not(:disabled) {
  background: color-mix(in srgb, var(--code-fg, currentColor) 10%, transparent);
  color: var(--code-fg, var(--text-primary));
}

.wb-file-tabbar-split:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.wb-file-tabbar-split--active {
  background: color-mix(in srgb, var(--code-fg, currentColor) 10%, transparent);
  color: var(--color-primary);
}

.wb-file-tabbar-split:disabled {
  opacity: 0.4;
}
</style>
