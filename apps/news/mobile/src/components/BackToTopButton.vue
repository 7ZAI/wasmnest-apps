<template>
  <button
    ref="buttonEl"
    type="button"
    class="news-mobile-back-to-top"
    :class="[`is-${mode}`, { 'is-visible': visible }]"
    :aria-label="t('news.toolbar.backToTop')"
    :title="t('news.toolbar.backToTop')"
    :data-testid="testId"
    @click="scrollToTop"
  >
    <svg
      class="news-mobile-back-to-top-ic"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </svg>
  </button>
</template>

<script setup lang="ts">
/**
 * 回到顶部：跟随指定的滚动容器，滚过一段距离后浮出。
 * 点击后按「先加速、后减速、末速为 0」的曲线滚回顶部；系统减少动效时直接跳回。
 * 运行面列表与详情直接传容器；设置页由宿主提供滚动区，挂载后向上查找最近的可滚动祖先。
 */
import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { easeInOutCubic, scrollDuration } from '../utils/scroll'

const props = withDefaults(
  defineProps<{
    target?: HTMLElement | null
    testId?: string
    mode?: 'fab' | 'detail' | 'page'
    autoDetect?: boolean
    threshold?: number
  }>(),
  {
    target: null,
    testId: 'mobile-news-back-to-top',
    mode: 'fab',
    autoDetect: false,
    threshold: 240,
  },
)

const context = inject<PluginContext>('pluginContext')!
const t = (key: string): string => context.i18n.t(key)

const buttonEl = ref<HTMLButtonElement | null>(null)
const visible = ref(false)
let scrollEl: HTMLElement | null = null
let animationFrame: number | null = null
let animationId = 0

function update(): void {
  visible.value = scrollEl !== null && scrollEl.scrollTop > props.threshold
}

function stopScrollAnimation(): void {
  animationId += 1
  if (animationFrame !== null) {
    cancelAnimationFrame(animationFrame)
    animationFrame = null
  }
}

function bind(target: HTMLElement | null): void {
  if (scrollEl === target) {
    update()
    return
  }
  scrollEl?.removeEventListener('scroll', update)
  scrollEl?.removeEventListener('wheel', stopScrollAnimation)
  scrollEl?.removeEventListener('touchstart', stopScrollAnimation)
  scrollEl?.removeEventListener('keydown', stopScrollAnimation)
  stopScrollAnimation()
  scrollEl = target
  scrollEl?.addEventListener('scroll', update, { passive: true })
  scrollEl?.addEventListener('wheel', stopScrollAnimation, { passive: true })
  scrollEl?.addEventListener('touchstart', stopScrollAnimation, { passive: true })
  scrollEl?.addEventListener('keydown', stopScrollAnimation)
  update()
}

function findScrollParent(start: HTMLElement | null): HTMLElement | null {
  let node = start?.parentElement ?? null
  while (node) {
    const overflowY = window.getComputedStyle(node).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return node
    node = node.parentElement
  }
  return null
}

function resolveTarget(): void {
  if (props.target) {
    bind(props.target)
    return
  }
  if (!props.autoDetect) {
    bind(null)
    return
  }
  bind(findScrollParent(buttonEl.value))
}

watch(() => [props.target, props.autoDetect], resolveTarget, { immediate: true })
onMounted(resolveTarget)

function focusScroller(): void {
  if (!scrollEl) return
  if (!scrollEl.hasAttribute('tabindex')) scrollEl.setAttribute('tabindex', '-1')
  scrollEl.focus({ preventScroll: true })
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function scrollToTop(): void {
  const el = scrollEl
  if (!el || el.scrollTop <= 0) return
  focusScroller()
  const start = el.scrollTop
  stopScrollAnimation()
  if (prefersReducedMotion()) {
    el.scrollTop = 0
    update()
    return
  }

  const id = animationId
  const duration = scrollDuration(start)
  let startedAt: number | null = null
  const step = (now: number): void => {
    if (id !== animationId) return
    if (startedAt === null) startedAt = now
    const progress = Math.min(1, (now - startedAt) / duration)
    el.scrollTop = start * (1 - easeInOutCubic(progress))
    if (progress < 1) {
      animationFrame = requestAnimationFrame(step)
      return
    }
    animationFrame = null
    el.scrollTop = 0
    update()
  }
  animationFrame = requestAnimationFrame(step)
}

watch(visible, (shown) => {
  if (shown || document.activeElement !== buttonEl.value) return
  focusScroller()
})

onBeforeUnmount(() => {
  stopScrollAnimation()
  scrollEl?.removeEventListener('scroll', update)
  scrollEl?.removeEventListener('wheel', stopScrollAnimation)
  scrollEl?.removeEventListener('touchstart', stopScrollAnimation)
  scrollEl?.removeEventListener('keydown', stopScrollAnimation)
  scrollEl = null
})
</script>

<style scoped>
.news-mobile-back-to-top {
  display: none;
  place-items: center;
  width: 52px;
  height: 52px;
  padding: 0;
  border: 1px solid var(--news-border-strong);
  border-radius: 50%;
  background: var(--news-bg-card);
  color: var(--news-text-secondary);
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.18);
  cursor: pointer;
  transition: transform 120ms ease-out;
}
.news-mobile-back-to-top.is-visible {
  display: grid;
}
.news-mobile-back-to-top.is-detail {
  position: absolute;
  right: calc(var(--news-inline-pad) + env(safe-area-inset-right, 0px));
  bottom: calc(var(--news-space-6) + env(safe-area-inset-bottom, 0px));
  z-index: 1;
}
.news-mobile-back-to-top.is-page {
  position: fixed;
  right: calc(var(--news-space-4) + env(safe-area-inset-right, 0px));
  bottom: calc(var(--news-space-6) + env(safe-area-inset-bottom, 0px));
  z-index: 30;
}
.news-mobile-back-to-top:active {
  transform: scale(0.94);
}
.news-mobile-back-to-top:focus-visible {
  outline: 2px solid var(--news-accent);
  outline-offset: 2px;
}
.news-mobile-back-to-top-ic {
  width: 18px;
  height: 18px;
}
</style>
