<template>
  <div v-if="open" class="wb-find-bar" role="search" data-testid="file-find-bar" @keydown.stop>
    <input
      ref="inputEl"
      type="text"
      class="wb-find-input"
      :value="mode === 'goto' ? gotoValue : query"
      :placeholder="placeholder"
      :aria-label="placeholder"
      :data-mode="mode"
      data-testid="file-find-input"
      spellcheck="false"
      autocomplete="off"
      @input="onInput"
      @keydown="onKeydown"
    />

    <template v-if="mode === 'find'">
      <span
        class="wb-find-count"
        :class="{ 'wb-find-count--empty': total === 0 }"
        role="status"
        :data-current="current"
        :data-total="total"
        data-testid="file-find-count"
      >
        {{ countText }}
      </span>
      <button
        type="button"
        class="wb-find-action"
        :title="t('project.fileFind.prev')"
        :aria-label="t('project.fileFind.prev')"
        :disabled="total === 0"
        data-testid="file-find-prev"
        @click="emit('prev')"
      >
        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
        </svg>
      </button>
      <button
        type="button"
        class="wb-find-action"
        :title="t('project.fileFind.next')"
        :aria-label="t('project.fileFind.next')"
        :disabled="total === 0"
        data-testid="file-find-next"
        @click="emit('next')"
      >
        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M19 9l-7 7-7-7"
          />
        </svg>
      </button>
    </template>

    <span v-else class="wb-find-count" role="status" data-testid="file-goto-hint">
      {{ t('project.fileFind.gotoHint', { n: lineTotal }) }}
    </span>

    <button
      type="button"
      class="wb-find-action"
      :title="t('project.fileFind.close')"
      :aria-label="t('project.fileFind.close')"
      data-testid="file-find-close"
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
</template>

<script setup lang="ts">
/**
 * 文件内查找 / 跳行条
 *
 * 纯受控组件：状态全在父级（代码区），这里只负责输入、计数展示与按键分派。
 * 浮在代码区右上角，不占常驻布局列——不碰分屏状态机与 640px 宽度门禁。
 */
import { computed, inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'

const props = withDefaults(
  defineProps<{
    open: boolean
    mode?: 'find' | 'goto'
    query?: string
    gotoValue?: string
    current?: number
    total?: number
    lineTotal?: number
  }>(),
  {
    mode: 'find',
    query: '',
    gotoValue: '',
    current: 0,
    total: 0,
    lineTotal: 0,
  },
)

const emit = defineEmits<{
  'update:query': [value: string]
  'update:gotoValue': [value: string]
  next: []
  prev: []
  close: []
  submit: [raw: string]
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const inputEl = ref<HTMLInputElement | null>(null)

const placeholder = computed(() =>
  props.mode === 'goto' ? t('project.fileFind.gotoPlaceholder') : t('project.fileFind.placeholder'),
)

/** 计数：有命中给「第 n / 共 m」，一个都没有给显性「无匹配」（不静默留空） */
const countText = computed(() =>
  props.total === 0
    ? t('project.fileFind.noResults')
    : t('project.fileFind.count', {
        n: props.current,
        m: props.total,
      }),
)

function focusInput(): void {
  const el = inputEl.value
  if (!el) return
  el.focus()
  el.select()
}

watch(
  () => [props.open, props.mode] as const,
  async ([open]) => {
    if (!open) return
    await nextTick()
    focusInput()
  },
  { immediate: true },
)

function onInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  if (props.mode === 'goto') emit('update:gotoValue', value)
  else emit('update:query', value)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    if (props.mode === 'goto') {
      emit('submit', (event.target as HTMLInputElement).value)
      return
    }
    if (event.shiftKey) emit('prev')
    else emit('next')
  }
}
</script>

<style scoped>
/* 浮层颜色取代码区那一套变量：深色代码区上不会压着一条浅色输入栏 */
.wb-find-bar {
  position: absolute;
  top: calc(6px * var(--ui-scale));
  right: calc(18px * var(--ui-scale));
  z-index: 3;
  display: flex;
  align-items: center;
  gap: calc(2px * var(--ui-scale));
  padding: calc(3px * var(--ui-scale));
  border: 1px solid var(--code-border, var(--border));
  border-radius: 6px;
  background: var(--code-bg-elevated, var(--bg-card));
  box-shadow: 0 4px 14px rgb(0 0 0 / 28%);
}

.wb-find-input {
  width: calc(180px * var(--ui-scale));
  height: calc(22px * var(--ui-scale));
  padding: 0 calc(6px * var(--ui-scale));
  border: 1px solid var(--code-border, var(--border));
  border-radius: 4px;
  background: var(--code-bg, var(--bg-page));
  color: var(--code-fg, var(--text-primary));
  font-family: var(--font-mono, monospace);
  font-size: calc(12px * var(--ui-scale));
  outline: none;
}

.wb-find-input:focus-visible {
  border-color: var(--color-primary);
  outline: 1px solid var(--color-primary);
}

.wb-find-count {
  min-width: calc(64px * var(--ui-scale));
  padding: 0 calc(4px * var(--ui-scale));
  color: var(--code-fg-muted, var(--text-secondary));
  font-size: calc(11px * var(--ui-scale));
  font-variant-numeric: tabular-nums;
  text-align: center;
  white-space: nowrap;
}

.wb-find-count--empty {
  color: var(--color-warning);
}

.wb-find-action {
  width: calc(20px * var(--ui-scale));
  height: calc(20px * var(--ui-scale));
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--code-fg-muted, var(--text-secondary));
}

.wb-find-action:hover:not(:disabled) {
  background: color-mix(in srgb, var(--code-fg, currentColor) 12%, transparent);
  color: var(--code-fg, var(--text-primary));
}

.wb-find-action:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -1px;
}

.wb-find-action:disabled {
  opacity: 0.4;
}
</style>
