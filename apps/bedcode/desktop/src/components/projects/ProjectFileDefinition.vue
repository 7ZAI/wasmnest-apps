<template>
  <div
    v-if="open"
    ref="panelEl"
    class="wb-definition"
    role="dialog"
    :aria-label="t('project.definition.title')"
    :aria-activedescendant="activeDescendant"
    data-testid="file-definition-panel"
    tabindex="-1"
    @keydown="onKeydown"
  >
    <div class="wb-definition-head">
      <span class="wb-definition-title">{{ t('project.definition.title') }}</span>
      <span v-if="word" class="wb-definition-word">{{ word }}</span>
      <button
        type="button"
        class="wb-definition-close"
        :title="t('project.definition.close')"
        :aria-label="t('project.definition.close')"
        data-testid="file-definition-close"
        @click="emit('close')"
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

    <div
      v-if="isLoading"
      class="wb-definition-note"
      role="status"
      data-testid="file-definition-loading"
    >
      {{ t('project.definition.loading') }}
    </div>
    <div
      v-else-if="errorText"
      class="wb-definition-note"
      role="status"
      data-testid="file-definition-error"
    >
      {{ errorText }}
    </div>
    <div
      v-else-if="status === null"
      class="wb-definition-note"
      role="status"
      data-testid="file-definition-no-cursor"
    >
      {{ t('project.definition.noCursor') }}
    </div>
    <div
      v-else-if="status === 'not-found'"
      class="wb-definition-note"
      role="status"
      data-testid="file-definition-not-found"
    >
      {{ word ? t('project.definition.notFound', { word }) : t('project.definition.noCursor') }}
    </div>
    <div
      v-else-if="candidates.length === 0"
      class="wb-definition-note"
      role="status"
      data-testid="file-definition-empty"
    >
      {{ t('project.definition.notFound', { word: word ?? '' }) }}
    </div>

    <div
      v-else
      class="wb-definition-list"
      role="listbox"
      data-testid="file-definition-list"
    >
      <button
        v-for="(item, index) in candidates"
        :id="optionId(index)"
        :key="`${item.path}-${item.line}-${item.name}-${index}`"
        type="button"
        class="wb-definition-item"
        :class="{ 'wb-definition-item--active': index === cursor }"
        role="option"
        :aria-selected="index === cursor"
        tabindex="-1"
        :data-path="item.path"
        :data-line="item.line"
        data-testid="file-definition-item"
        @focus="onOptionFocus(index)"
        @click="select(index)"
        @mousemove="cursor = index"
      >
        <span class="wb-definition-kind" :data-kind="item.kind">{{ item.kind }}</span>
        <span class="wb-definition-name">{{ item.name }}</span>
        <span class="wb-definition-location">{{ item.path }}:{{ item.line }}</span>
        <span class="wb-definition-snippet">{{ item.snippet }}</span>
      </button>
    </div>

    <div v-if="truncated" class="wb-definition-foot" data-testid="file-definition-truncated">
      {{ t('project.definition.truncated') }}
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 定义跳转候选浮层（歧义时列出候选，不让工具替用户挑）
 *
 * 纯受控：候选与状态由 `useCodeDefinition` 注入，这里只做键盘游标与「选中即跳」。
 * 与大纲 / 查找条互斥（同位置），互斥由代码区负责。
 */
import { computed, inject, nextTick, ref, useId, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { DefinitionCandidate, DefinitionStatus } from '@/composables/useCodeDefinition'

const props = withDefaults(
  defineProps<{
    open: boolean
    isLoading?: boolean
    status?: DefinitionStatus | null
    word?: string | null
    candidates?: DefinitionCandidate[]
    truncated?: boolean
    errorText?: string
  }>(),
  {
    isLoading: false,
    status: null,
    word: null,
    candidates: () => [],
    truncated: false,
    errorText: '',
  },
)

const emit = defineEmits<{
  select: [candidate: DefinitionCandidate]
  close: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const panelEl = ref<HTMLElement | null>(null)
const cursor = ref(0)
/** listbox 的活动项：焦点留在容器，由 `aria-activedescendant` 把当前候选项报给读屏 */
const baseId = useId()
const optionId = (index: number) => `${baseId}-opt-${index}`
const activeDescendant = computed(() =>
  props.candidates[cursor.value] ? optionId(cursor.value) : undefined,
)

const total = computed(() => props.candidates.length)

watch(
  () => props.open,
  async (open) => {
    if (!open) {
      cursor.value = 0
      return
    }
    await nextTick()
    panelEl.value?.focus()
  },
  { immediate: true },
)

watch(
  () => props.candidates,
  () => {
    cursor.value = 0
  },
)

function select(index: number): void {
  const item = props.candidates[index]
  if (!item) return
  emit('select', item)
}

/** 候选项被指针聚焦时把焦点交回容器：真正的键盘游标只有一个 */
function onOptionFocus(index: number): void {
  cursor.value = index
  panelEl.value?.focus()
}

function move(step: 1 | -1): void {
  if (total.value === 0) return
  cursor.value = (cursor.value + step + total.value) % total.value
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    move(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    move(-1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    select(cursor.value)
  }
}
</script>

<style scoped>
/* 浮层贴在代码区顶部，颜色取代码面板那一套（与大纲 / 查找条同口径） */
.wb-definition {
  position: absolute;
  top: calc(6px * var(--ui-scale));
  right: calc(18px * var(--ui-scale));
  z-index: 5;
  display: flex;
  flex-direction: column;
  width: calc(420px * var(--ui-scale));
  max-height: 62%;
  border: 1px solid var(--code-border, var(--border));
  border-radius: 6px;
  background: var(--code-bg-elevated, var(--bg-card));
  box-shadow: 0 8px 20px rgb(0 0 0 / 32%);
  overflow: hidden;
  outline: none;
}

/* 容器是编程聚焦的键盘作用域：保留可见焦点，别让「焦点去哪了」失去线索 */
.wb-definition:focus-visible {
  outline: 1px solid var(--color-primary);
  outline-offset: -2px;
}

.wb-definition-head {
  display: flex;
  align-items: center;
  gap: calc(6px * var(--ui-scale));
  padding: calc(5px * var(--ui-scale)) calc(8px * var(--ui-scale));
  border-bottom: 1px solid var(--code-border, var(--border));
}

.wb-definition-title {
  color: var(--code-fg-muted, var(--text-secondary));
  font-size: calc(11px * var(--ui-scale));
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.wb-definition-word {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--code-fg, var(--text-primary));
  font-family: var(--font-mono, monospace);
  font-size: calc(12px * var(--ui-scale));
}

.wb-definition-close {
  width: calc(24px * var(--ui-scale));
  height: calc(24px * var(--ui-scale));
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--code-fg-muted, var(--text-secondary));
}

.wb-definition-close:hover {
  background: color-mix(in srgb, var(--code-fg, currentColor) 12%, transparent);
  color: var(--code-fg, var(--text-primary));
}

.wb-definition-note {
  padding: calc(10px * var(--ui-scale)) calc(10px * var(--ui-scale));
  color: var(--code-fg-muted, var(--text-secondary));
  font-size: calc(11.5px * var(--ui-scale));
  line-height: 1.6;
}

.wb-definition-list {
  min-height: 0;
  overflow-y: auto;
  padding: calc(2px * var(--ui-scale)) 0;
}

.wb-definition-item {
  width: 100%;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: baseline;
  gap: calc(6px * var(--ui-scale));
  padding: calc(5px * var(--ui-scale)) calc(8px * var(--ui-scale));
  border: 0;
  background: transparent;
  color: var(--code-fg, var(--text-primary));
  text-align: left;
  cursor: pointer;
}

.wb-definition-item--active {
  background: color-mix(in srgb, var(--color-primary) 22%, transparent);
}

.wb-definition-kind {
  padding: 0 calc(3px * var(--ui-scale));
  border: 1px solid var(--code-border, var(--border));
  border-radius: 3px;
  color: var(--code-fg-muted, var(--text-secondary));
  font-family: var(--font-mono, monospace);
  font-size: calc(9.5px * var(--ui-scale));
  text-transform: lowercase;
}

.wb-definition-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(12px * var(--ui-scale));
}

.wb-definition-location {
  color: var(--code-fg-muted, var(--text-tertiary));
  font-family: var(--font-mono, monospace);
  font-size: calc(10.5px * var(--ui-scale));
  font-variant-numeric: tabular-nums;
}

.wb-definition-snippet {
  grid-column: 2 / -1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--code-fg-muted, var(--text-secondary));
  font-family: var(--font-mono, monospace);
  font-size: calc(10.5px * var(--ui-scale));
}

.wb-definition-foot {
  padding: calc(3px * var(--ui-scale)) calc(10px * var(--ui-scale));
  border-top: 1px solid var(--code-border, var(--border));
  color: var(--code-fg-muted, var(--text-tertiary));
  font-size: calc(10.5px * var(--ui-scale));
}
</style>