<template>
  <Teleport to="body">
    <Transition name="wb-menu">
      <div
        v-if="open"
        ref="menuEl"
        class="wb-context-menu"
        role="menu"
        :aria-label="label"
        :style="{ left: `${rect.left}px`, top: `${rect.top}px` }"
        tabindex="-1"
        :data-testid="testId"
        @keydown="onKeydown"
        @contextmenu.prevent
      >
        <template v-for="item in items" :key="item.id">
          <div v-if="item.separatorBefore" class="wb-menu-separator" role="separator"></div>
          <button
            ref="itemEls"
            type="button"
            class="wb-menu-item"
            :class="{ 'wb-menu-item--danger': item.danger }"
            role="menuitem"
            :aria-disabled="item.disabled ? 'true' : undefined"
            :tabindex="-1"
            :title="item.disabled ? item.disabledHint : undefined"
            :data-testid="item.testId"
            @click="activate(item)"
            @keydown.enter.prevent="activate(item)"
            @keydown.space.prevent="activate(item)"
          >
            {{ item.label }}
          </button>
        </template>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 通用右键菜单
 *
 * 单实例、Teleport 到 body（不被文件树的 overflow 裁切）。打开后按估算尺寸定位，
 * 下一帧用真实尺寸再校正；方向键在可执行项之间循环，禁用项不参与焦点。
 */
import { computed, nextTick, ref, watch } from 'vue'
import {
  clampMenuRect,
  firstEnabledIndex,
  lastEnabledIndex,
  nextEnabledIndex,
  type ContextMenuItem,
  type MenuRect,
} from '@/composables/useContextMenu'
import { useDismissablePopover } from '@/composables/useDismissablePopover'

const props = withDefaults(
  defineProps<{
    open: boolean
    x: number
    y: number
    label: string
    items: ContextMenuItem[]
    estimatedWidth?: number
    /** 容器锚点；调用方按来源传 file-tree-menu / file-tab-menu */
    testId?: string
  }>(),
  { estimatedWidth: 180, testId: 'context-menu' },
)

const emit = defineEmits<{
  close: []
}>()

const menuEl = ref<HTMLElement | null>(null)
const itemEls = ref<HTMLButtonElement[]>([])

const estimatedHeight = computed(
  () => props.items.length * 30 + props.items.filter((item) => item.separatorBefore).length * 9 + 8,
)

const request = computed(() => ({
  x: props.x,
  y: props.y,
  label: props.label,
  items: props.items,
  estimated: { width: props.estimatedWidth, height: estimatedHeight.value },
}))

const rect = ref<MenuRect>({ left: props.x, top: props.y, flippedX: false, flippedY: false })

function reposition(): void {
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const el = menuEl.value
  const actual = el
    ? { width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height }
    : undefined
  rect.value = clampMenuRect(request.value, viewport, actual)
}

function focusIndex(index: number): void {
  if (index < 0) return
  const el = itemEls.value[index]
  if (el && typeof el.focus === 'function') el.focus()
}

function currentIndex(): number {
  const active = document.activeElement
  return itemEls.value.findIndex((el) => el === active)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'Tab') {
    // 把焦点还给触发元素，不把 Tab 锁死在菜单里
    event.preventDefault()
    emit('close')
    return
  }

  let target = -1
  const current = currentIndex()
  if (event.key === 'ArrowDown') target = nextEnabledIndex(props.items, current, 1)
  else if (event.key === 'ArrowUp') target = nextEnabledIndex(props.items, current, -1)
  else if (event.key === 'Home') target = firstEnabledIndex(props.items)
  else if (event.key === 'End') target = lastEnabledIndex(props.items)
  else return

  event.preventDefault()
  focusIndex(target)
}

function activate(item: ContextMenuItem): void {
  if (item.disabled) return
  emit('close')
  void item.onSelect()
}

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    rect.value = clampMenuRect(request.value, {
      width: window.innerWidth,
      height: window.innerHeight,
    })
    await nextTick()
    reposition()
    focusIndex(firstEnabledIndex(props.items))
  },
  { immediate: true },
)

watch(
  () => [props.x, props.y, props.items],
  () => {
    if (props.open) reposition()
  },
)

useDismissablePopover({
  isOpen: computed(() => props.open),
  onClose: () => emit('close'),
  inside: () => [menuEl.value],
})
</script>

<style scoped>
.wb-context-menu {
  position: fixed;
  z-index: 45;
  min-width: calc(160px * var(--ui-scale));
  max-width: calc(260px * var(--ui-scale));
  padding: 4px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: 0 12px 28px color-mix(in srgb, #000 24%, transparent);
}

.wb-menu-item {
  display: flex;
  align-items: center;
  width: 100%;
  height: calc(28px * var(--ui-scale));
  padding: 0 calc(10px * var(--ui-scale));
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-primary);
  font-size: calc(12px * var(--ui-scale));
  text-align: left;
  white-space: nowrap;
  cursor: default;
}

.wb-menu-item:hover,
.wb-menu-item:focus-visible {
  background: var(--bg-hover);
  outline: none;
}

.wb-menu-item[aria-disabled='true'] {
  color: var(--text-tertiary);
  cursor: default;
}

.wb-menu-item[aria-disabled='true']:hover,
.wb-menu-item[aria-disabled='true']:focus-visible {
  background: transparent;
}

.wb-menu-item--danger {
  color: var(--color-danger-ink);
}

.wb-menu-separator {
  height: 1px;
  margin: 4px 6px;
  background: var(--border);
}

.wb-menu-enter-active,
.wb-menu-leave-active {
  transition:
    opacity 120ms ease,
    transform 120ms ease;
}

.wb-menu-enter-from,
.wb-menu-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .wb-menu-enter-active,
  .wb-menu-leave-active {
    transition: none;
  }
}
</style>
