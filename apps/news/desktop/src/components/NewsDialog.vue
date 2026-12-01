<template>
  <Teleport to="body">
    <Transition name="news-dialog" appear>
      <div
        v-if="open"
        class="news-dialog-layer"
        :data-testid="testId"
        @mousedown.self="layerPressed = true"
        @mouseup="onLayerMouseUp"
      >
        <div
          ref="panel"
          class="news-dialog-panel"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          @keydown="onPanelKeydown"
        >
          <header class="news-dialog-head">
            <h2 :id="titleId">{{ title }}</h2>
            <button
              type="button"
              class="news-dialog-close"
              :aria-label="t('news.toolbar.close')"
              :title="t('news.toolbar.close')"
              :data-testid="closeTestId"
              @click="emit('cancel')"
            >
              ✕
            </button>
          </header>
          <div class="news-dialog-body">
            <slot />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 设置页表单弹窗外壳（源 / 圈子共用）。
 *
 * 自绘覆盖层并 Teleport 到 body：宿主挂载面自身 overflow 裁剪，内联表单
 * 既会被滚动位置藏住，也会受宿主题容器影响。原生 `<dialog>` 在本仓被禁用
 * （系统绘制弹层不吃 token），因此这里按宿主组件的既有做法自持
 * role / aria-modal / 初始焦点 / Tab 循环 / Esc / 遮罩关闭与焦点回还。
 */
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { consumeOpenSelect, resetSelectOpenState } from '../composables/selectOpenState'

const props = defineProps<{
  open: boolean
  title: string
  testId: string
}>()
const emit = defineEmits<{ cancel: [] }>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const titleId = computed(() => `${props.testId}-title`)
const closeTestId = computed(() => `${props.testId}-close`)

const panel = ref<HTMLElement | null>(null)
let restoreTarget: HTMLElement | null = null
let layerPressed = false

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** 表单里标记 `data-autofocus` 的字段优先，退化时取面板内首个可聚焦元素。 */
function focusableItems(): HTMLElement[] {
  if (!panel.value) return []
  return Array.from(panel.value.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.checkVisibility?.() ?? true,
  )
}

/** Tab 循环锁在面板内，避免焦点跑到遮罩后的设置页。 */
function onPanelKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return
  const items = focusableItems()
  if (items.length === 0) return
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (active === first || !panel.value?.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

/**
 * document 级 Esc：焦点在输入框里也要能关。
 *
 * 宿主共享 Select 的触发器自带 Esc 收起下拉，但它不拦冒泡；下拉**展开**时
 * 这次 Esc 只归下拉所有，否则用户收起下拉会连带丢掉整份表单。触发器收起时
 * Esc 同样冒泡到这里，此时按「关弹窗」处理——是否展开由 Select 的 open 事件
 * 记录（见 selectOpenState），不靠 class / DOM 结构猜测。
 * isComposing 同样放过：组合输入中的 Esc 是取消候选词。
 */
function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing || !props.open) return
  const target = event.target
  if (target instanceof HTMLElement && target.closest('.form-group') && consumeOpenSelect()) {
    return
  }
  event.stopPropagation()
  emit('cancel')
}

/** 按下与抬起都落在遮罩上才关闭；从遮罩上拖入面板的选区不被判成关闭。 */
function onLayerMouseUp(event: MouseEvent): void {
  if (layerPressed && event.target === event.currentTarget) emit('cancel')
  layerPressed = false
}

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      restoreTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null
      resetSelectOpenState()
      document.addEventListener('keydown', onDocumentKeydown)
      document.addEventListener('mousedown', resetSelectOpenState, true)
      window.addEventListener('resize', resetSelectOpenState)
      await nextTick()
      const target =
        panel.value?.querySelector<HTMLElement>('[data-autofocus]') ?? focusableItems()[0]
      target?.focus()
    } else {
      document.removeEventListener('keydown', onDocumentKeydown)
      document.removeEventListener('mousedown', resetSelectOpenState, true)
      window.removeEventListener('resize', resetSelectOpenState)
      await nextTick()
      restoreTarget?.focus()
      restoreTarget = null
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onDocumentKeydown)
  document.removeEventListener('mousedown', resetSelectOpenState, true)
  window.removeEventListener('resize', resetSelectOpenState)
  restoreTarget?.focus()
})
</script>

<style scoped>
.news-dialog-layer {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 0.5);
  overflow: hidden;
  overscroll-behavior: contain;
}
.news-dialog-panel {
  display: flex;
  flex-direction: column;
  width: min(680px, 100%);
  max-height: min(80vh, 720px);
  border: 1px solid var(--border);
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
  color: var(--text-primary);
  box-shadow: var(--shadow-card, 0 12px 32px rgb(0 0 0 / 0.18));
  font-size: var(--font-size-body, 13px);
  overscroll-behavior: contain;
}
.news-dialog-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--border);
}
.news-dialog-head h2 {
  margin: 0;
  font-size: var(--font-size-h2, 15px);
  font-weight: 600;
}
.news-dialog-close {
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  margin-inline-start: auto;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: none;
  color: var(--text-tertiary);
  font-size: var(--font-size-body, 13px);
  cursor: pointer;
}
.news-dialog-close:hover {
  color: var(--text-primary);
}
.news-dialog-close:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 1px;
}
.news-dialog-body {
  min-height: 0;
  padding: 16px 20px 20px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.news-dialog-enter-active {
  transition: opacity 0.18s ease;
}
.news-dialog-enter-active .news-dialog-panel {
  transition: transform 0.18s ease;
}
.news-dialog-enter-from {
  opacity: 0;
}
.news-dialog-enter-from .news-dialog-panel {
  transform: translateY(8px) scale(0.98);
}
@media (prefers-reduced-motion: reduce) {
  .news-dialog-enter-active,
  .news-dialog-enter-active .news-dialog-panel {
    transition-duration: 0.01ms;
  }
}
@media (max-width: 720px) {
  .news-dialog-layer {
    padding: 12px;
  }
  .news-dialog-panel {
    max-height: calc(100vh - 24px);
  }
}
</style>
