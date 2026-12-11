<template>
  <Teleport to="body">
    <Transition name="news-mobile-crawl">
      <div
        v-if="shown"
        class="news-mobile-crawl-layer"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-busy="true"
        data-mobile-news-crawl-loading
        data-testid="mobile-news-crawl-loading"
      >
        <div class="news-mobile-crawl-panel">
          <div class="news-mobile-crawl-visual" aria-hidden="true">
            <span class="news-mobile-crawl-track"></span>
            <span class="news-mobile-crawl-orbit"><span class="news-mobile-crawl-dot"></span></span>
            <svg class="news-mobile-crawl-globe" viewBox="0 0 32 32" fill="none">
              <circle cx="16" cy="16" r="10" stroke="currentColor" stroke-width="1.4" />
              <path
                d="M6 16h20M16 6c4 4 4 16 0 20M16 6c-4 4-4 16 0 20M8.5 10c4 2 11 2 15 0M8.5 22c4-2 11-2 15 0"
                stroke="currentColor"
                stroke-width="1.1"
                stroke-linecap="round"
              />
            </svg>
          </div>
          <div class="news-mobile-crawl-copy">
            <b>{{ label }}</b>
            <span>{{ hint }}</span>
          </div>
          <div class="news-mobile-crawl-dots" aria-hidden="true">
            <span></span><span></span><span></span>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

defineProps<{
  label: string
  hint: string
}>()
const emit = defineEmits<{ shown: [boolean] }>()

const shown = ref(false)
let showTimer: ReturnType<typeof setTimeout> | null = null

onMounted(() => {
  showTimer = setTimeout(() => {
    shown.value = true
    showTimer = null
    emit('shown', true)
  }, 180)
})

onBeforeUnmount(() => {
  if (showTimer) clearTimeout(showTimer)
  emit('shown', false)
})
</script>

<style scoped>
.news-mobile-crawl-layer {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: var(--news-space-6);
  background: color-mix(in srgb, var(--news-bg-page) 78%, transparent);
  backdrop-filter: blur(4px);
  overscroll-behavior: contain;
}
.news-mobile-crawl-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: min(300px, 100%);
  padding: var(--news-space-6) var(--news-space-4) var(--news-space-4);
  border: 1px solid var(--news-border);
  border-radius: var(--news-radius-card);
  background: var(--news-bg-card);
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.22);
  text-align: center;
}
.news-mobile-crawl-visual {
  position: relative;
  width: 72px;
  height: 72px;
  display: grid;
  place-items: center;
  color: var(--news-accent);
}
.news-mobile-crawl-track,
.news-mobile-crawl-orbit {
  position: absolute;
  inset: 0;
  border-radius: 50%;
}
.news-mobile-crawl-track {
  border: 1px solid color-mix(in srgb, var(--news-accent) 20%, transparent);
}
.news-mobile-crawl-orbit {
  animation: news-mobile-crawl-spin 1.8s linear infinite;
}
.news-mobile-crawl-dot {
  position: absolute;
  top: -3px;
  left: calc(50% - 3px);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--news-accent);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--news-accent) 12%, transparent);
}
.news-mobile-crawl-globe {
  width: 32px;
  height: 32px;
}
.news-mobile-crawl-copy {
  display: flex;
  flex-direction: column;
  gap: var(--news-space-1);
  margin-top: var(--news-space-4);
}
.news-mobile-crawl-copy b {
  color: var(--news-text-primary);
  font-size: var(--news-text-title);
  font-weight: 600;
}
.news-mobile-crawl-copy span {
  color: var(--news-text-secondary);
  font-size: var(--news-text-body);
  line-height: 1.6;
}
.news-mobile-crawl-dots {
  display: flex;
  gap: var(--news-space-1);
  margin-top: var(--news-space-4);
}
.news-mobile-crawl-dots span {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--news-accent);
  animation: news-mobile-crawl-pulse 1.2s ease-in-out infinite;
}
.news-mobile-crawl-dots span:nth-child(2) {
  animation-delay: 0.15s;
}
.news-mobile-crawl-dots span:nth-child(3) {
  animation-delay: 0.3s;
}
.news-mobile-crawl-enter-active,
.news-mobile-crawl-leave-active {
  transition: opacity 0.16s ease;
}
.news-mobile-crawl-enter-active .news-mobile-crawl-panel,
.news-mobile-crawl-leave-active .news-mobile-crawl-panel {
  transition: transform 0.16s ease;
}
.news-mobile-crawl-enter-from,
.news-mobile-crawl-leave-to {
  opacity: 0;
}
.news-mobile-crawl-enter-from .news-mobile-crawl-panel {
  transform: translateY(8px) scale(0.98);
}
@keyframes news-mobile-crawl-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes news-mobile-crawl-pulse {
  50% {
    opacity: 0.3;
  }
}
@keyframes news-mobile-crawl-breathe {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
/* 系统减弱动态：停转，改为点的明暗呼吸——保留“进行中”语义且不做位移。 */
@media (prefers-reduced-motion: reduce) {
  .news-mobile-crawl-orbit {
    animation: none;
  }
  .news-mobile-crawl-dots span {
    animation: news-mobile-crawl-breathe 1.6s ease-in-out infinite;
  }
  .news-mobile-crawl-enter-active,
  .news-mobile-crawl-leave-active,
  .news-mobile-crawl-enter-active .news-mobile-crawl-panel,
  .news-mobile-crawl-leave-active .news-mobile-crawl-panel {
    transition-duration: 0.01ms;
  }
}
</style>
