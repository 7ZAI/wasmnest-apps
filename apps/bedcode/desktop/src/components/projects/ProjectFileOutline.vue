<template>
  <div
    v-if="open"
    class="wb-outline"
    role="dialog"
    :aria-label="t('project.outline.title')"
    data-testid="file-outline-panel"
    @keydown.stop
  >
    <div class="wb-outline-head">
      <input
        ref="filterEl"
        type="text"
        class="wb-outline-filter"
        :value="filter"
        :placeholder="t('project.outline.placeholder')"
        :aria-label="t('project.outline.placeholder')"
        spellcheck="false"
        autocomplete="off"
        data-testid="file-outline-filter"
        @input="onInput"
        @keydown="onKeydown"
      />
      <button
        type="button"
        class="wb-outline-close"
        :title="t('project.outline.close')"
        :aria-label="t('project.outline.close')"
        data-testid="file-outline-close"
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

    <!-- 大纲经 worker 异步解析：状态区是礼貌播报区（role="status"），加载完成 /
         不可用的状态变化由读屏播报，不必抢焦点 -->
    <div
      v-if="isLoading"
      class="wb-outline-note"
      role="status"
      data-testid="file-outline-loading"
    >
      {{ t('project.outline.loading') }}
    </div>
    <div
      v-else-if="notice"
      class="wb-outline-note"
      role="status"
      data-testid="file-outline-notice"
      :data-reason="reason"
    >
      {{ notice }}
    </div>
    <div
      v-else-if="filtered.length === 0"
      class="wb-outline-note"
      role="status"
      data-testid="file-outline-empty"
    >
      {{ t('project.outline.empty') }}
    </div>

    <div
      v-else
      class="wb-outline-list"
      role="listbox"
      data-testid="file-outline-list"
      :style="{ '--wb-kind-ch': kindColumns }"
    >
      <button
        v-for="(item, index) in filtered"
        :key="`${item.startLine}-${item.name}-${index}`"
        type="button"
        class="wb-outline-item"
        :class="{ 'wb-outline-item--active': index === cursor }"
        :style="{ paddingLeft: `${8 + item.depth * 12}px` }"
        role="option"
        :aria-selected="index === cursor"
        :data-line="item.startLine"
        :data-kind="item.kind"
        data-testid="file-outline-item"
        @click="select(index)"
        @mousemove="cursor = index"
      >
        <span class="wb-outline-kind" :data-kind="item.kind">{{ item.kind }}</span>
        <span class="wb-outline-name">{{ item.name }}</span>
        <span class="wb-outline-line">{{ item.startLine }}</span>
      </button>
    </div>

    <div v-if="truncated" class="wb-outline-foot" data-testid="file-outline-truncated">
      {{ t('project.outline.truncated') }}
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 符号大纲浮层（下拉，不新增常驻布局列）
 *
 * 纯受控 + 本地筛选：符号数组由父级传入（懒加载的结果），这里只管过滤、键盘游标
 * 与「选中即跳」。浮层与查找条互斥（同位置，父级负责关掉另一个）。
 */
import { computed, inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { OutlineReason, OutlineSymbol } from '@/composables/useCodeOutline'

const props = withDefaults(
  defineProps<{
    open: boolean
    isLoading?: boolean
    symbols?: OutlineSymbol[]
    reason?: OutlineReason
    truncated?: boolean
    errorText?: string
  }>(),
  {
    isLoading: false,
    symbols: () => [],
    reason: null,
    truncated: false,
    errorText: '',
  },
)

const emit = defineEmits<{
  jump: [line: number]
  close: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const filterEl = ref<HTMLInputElement | null>(null)
const filter = ref('')
const cursor = ref(0)

/** 说明文案：能力边界要说清是哪一种，不能只说「没有符号」 */
const notice = computed(() => {
  if (props.errorText) return props.errorText
  if (props.reason === 'unsupported-language') return t('project.outline.unsupportedLanguage')
  if (props.reason === 'too-large') return t('project.outline.tooLarge')
  if (props.reason === 'parse-failed') return t('project.outline.parseFailed')
  return ''
})

const filtered = computed(() => {
  const keyword = filter.value.trim().toLowerCase()
  if (!keyword) return props.symbols
  return props.symbols.filter((symbol) => symbol.name.toLowerCase().includes(keyword))
})

/**
 * 种类芯片的列宽（字符数）：取本文件最长种类名，各行芯片等宽、名称列对齐。
 * 按**全部**符号算而不是按筛选结果算——边打字边变宽会让整列抖。
 * 种类名跨语言长短差很多（`fn` vs `interface`），写死一个宽度要么浪费要么装不下。
 */
const kindColumns = computed(() =>
  props.symbols.reduce((widest, symbol) => Math.max(widest, symbol.kind.length), 2),
)

watch(
  () => [props.open, props.symbols] as const,
  async ([open]) => {
    if (!open) {
      filter.value = ''
      cursor.value = 0
      return
    }
    await nextTick()
    filterEl.value?.focus()
  },
  { immediate: true },
)

watch(filtered, () => {
  cursor.value = 0
})

function onInput(event: Event): void {
  filter.value = (event.target as HTMLInputElement).value
}

function select(index: number): void {
  const item = filtered.value[index]
  if (!item) return
  emit('jump', item.startLine)
}

function move(step: 1 | -1): void {
  const total = filtered.value.length
  if (total === 0) return
  cursor.value = (cursor.value + step + total) % total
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
/* 浮层贴在代码区顶部，颜色取代码面板那一套（与查找条同口径） */
.wb-outline {
  position: absolute;
  top: calc(6px * var(--ui-scale));
  right: calc(18px * var(--ui-scale));
  z-index: 4;
  display: flex;
  flex-direction: column;
  width: calc(320px * var(--ui-scale));
  max-height: 60%;
  border: 1px solid var(--code-border, var(--border));
  border-radius: 6px;
  background: var(--code-bg-elevated, var(--bg-card));
  box-shadow: 0 8px 20px rgb(0 0 0 / 32%);
  overflow: hidden;
}

.wb-outline-head {
  display: flex;
  align-items: center;
  gap: calc(4px * var(--ui-scale));
  padding: calc(4px * var(--ui-scale));
  border-bottom: 1px solid var(--code-border, var(--border));
}

.wb-outline-filter {
  flex: 1;
  min-width: 0;
  height: calc(22px * var(--ui-scale));
  padding: 0 calc(6px * var(--ui-scale));
  border: 1px solid var(--code-border, var(--border));
  border-radius: 4px;
  background: var(--code-bg, var(--bg-page));
  color: var(--code-fg, var(--text-primary));
  font-size: calc(12px * var(--ui-scale));
  outline: none;
}

.wb-outline-filter:focus-visible {
  border-color: var(--color-primary);
  outline: 1px solid var(--color-primary);
}

.wb-outline-close {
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

.wb-outline-close:hover {
  background: color-mix(in srgb, var(--code-fg, currentColor) 12%, transparent);
  color: var(--code-fg, var(--text-primary));
}

.wb-outline-note {
  padding: calc(8px * var(--ui-scale)) calc(10px * var(--ui-scale));
  color: var(--code-fg-muted, var(--text-secondary));
  font-size: calc(11.5px * var(--ui-scale));
  line-height: 1.6;
}

.wb-outline-list {
  min-height: 0;
  overflow-y: auto;
  padding: calc(2px * var(--ui-scale)) 0;
}

.wb-outline-item {
  width: 100%;
  display: flex;
  align-items: baseline;
  gap: calc(6px * var(--ui-scale));
  padding-top: calc(3px * var(--ui-scale));
  padding-bottom: calc(3px * var(--ui-scale));
  padding-right: calc(8px * var(--ui-scale));
  border: 0;
  background: transparent;
  color: var(--code-fg, var(--text-primary));
  text-align: left;
  cursor: pointer;
}

.wb-outline-item--active {
  background: color-mix(in srgb, var(--color-primary) 22%, transparent);
}

.wb-outline-kind {
  flex-shrink: 0;
  /* 列宽由 JS 按最长种类名给出（`--wb-kind-ch`），这里只加内边距与边框 */
  min-width: calc(var(--wb-kind-ch, 2) * 1ch + 8px);
  padding: 0 calc(3px * var(--ui-scale));
  border: 1px solid var(--code-border, var(--border));
  border-radius: 3px;
  color: var(--code-fg-muted, var(--text-secondary));
  font-family: var(--font-mono, monospace);
  font-size: calc(9.5px * var(--ui-scale));
  text-align: center;
  text-transform: lowercase;
}

.wb-outline-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(12px * var(--ui-scale));
}

.wb-outline-line {
  flex-shrink: 0;
  color: var(--code-fg-muted, var(--text-tertiary));
  font-family: var(--font-mono, monospace);
  font-size: calc(10.5px * var(--ui-scale));
  font-variant-numeric: tabular-nums;
}

.wb-outline-foot {
  padding: calc(3px * var(--ui-scale)) calc(10px * var(--ui-scale));
  border-top: 1px solid var(--code-border, var(--border));
  color: var(--code-fg-muted, var(--text-tertiary));
  font-size: calc(10.5px * var(--ui-scale));
}
</style>
