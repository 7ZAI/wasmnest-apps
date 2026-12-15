<template>
  <Teleport to="body">
    <Transition name="news-crawl">
      <div
        v-if="shown"
        class="news-crawl-layer"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-busy="true"
        data-news-crawl-loading
        data-testid="news-crawl-loading"
      >
        <div class="news-crawl-panel">
          <div class="news-crawl-visual" aria-hidden="true">
            <span class="news-crawl-track"></span>
            <span class="news-crawl-orbit"><span class="news-crawl-dot"></span></span>
            <svg class="news-crawl-globe" viewBox="0 0 32 32" fill="none">
              <circle cx="16" cy="16" r="10" stroke="currentColor" stroke-width="1.4" />
              <path
                d="M6 16h20M16 6c4 4 4 16 0 20M16 6c-4 4-4 16 0 20M8.5 10c4 2 11 2 15 0M8.5 22c4-2 11-2 15 0"
                stroke="currentColor"
                stroke-width="1.1"
                stroke-linecap="round"
              />
            </svg>
          </div>
          <div class="news-crawl-copy">
            <b>{{ label }}</b>
            <span>{{ hint }}</span>
          </div>
          <div class="news-crawl-dots" aria-hidden="true">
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
.news-crawl-layer {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, var(--bg-page) 72%, transparent);
  backdrop-filter: blur(4px);
  overscroll-behavior: contain;
}
.news-crawl-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: min(320px, 100%);
  padding: 28px 24px 22px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
  box-shadow: var(--shadow-card, 0 12px 32px rgb(0 0 0 / 0.18));
  text-align: center;
}
.news-crawl-visual {
  position: relative;
  width: 72px;
  height: 72px;
  display: grid;
  place-items: center;
  color: var(--color-info);
}
.news-crawl-track,
.news-crawl-orbit {
  position: absolute;
  inset: 0;
  border-radius: 50%;
}
.news-crawl-track {
  border: 1px solid color-mix(in srgb, var(--color-info) 20%, transparent);
}
.news-crawl-orbit {
  animation: news-crawl-spin 1.8s linear infinite;
}
.news-crawl-dot {
  position: absolute;
  top: -3px;
  left: calc(50% - 3px);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-info);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-info) 12%, transparent);
}
.news-crawl-globe {
  width: 32px;
  height: 32px;
}
.news-crawl-copy {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 18px;
}
.news-crawl-copy b {
  color: var(--text-primary);
  font-size: var(--font-size-h2, 15px);
  font-weight: 600;
}
.news-crawl-copy span {
  color: var(--text-secondary);
  font-size: var(--font-size-label, 12px);
  line-height: 1.6;
}
.news-crawl-dots {
  display: flex;
  gap: 5px;
  margin-top: 18px;
}
.news-crawl-dots span {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--color-info);
  animation: news-crawl-pulse 1.2s ease-in-out infinite;
}
.news-crawl-dots span:nth-child(2) {
  animation-delay: 0.15s;
}
.news-crawl-dots span:nth-child(3) {
  animation-delay: 0.3s;
}
.news-crawl-enter-active,
.news-crawl-leave-active {
  transition: opacity 0.16s ease;
}
.news-crawl-enter-active .news-crawl-panel,
.news-crawl-leave-active .news-crawl-panel {
  transition: transform 0.16s ease;
}
.news-crawl-enter-from,
.news-crawl-leave-to {
  opacity: 0;
}
.news-crawl-enter-from .news-crawl-panel {
  transform: translateY(8px) scale(0.98);
}
@keyframes news-crawl-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes news-crawl-pulse {
  50% {
    opacity: 0.3;
  }
}
@keyframes news-crawl-breathe {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
/* 系统的「减弱动态」把旋转换成不位移的明暗呼吸（见下）；
   宿主「动画效果」总开关是用户显式选择，保持权威——不在此处用 !important 反压。 */
/* 系统减弱动态：停转，改为点的明暗呼吸——保留“进行中”语义且不做位移。 */
@media (prefers-reduced-motion: reduce) {
  .news-crawl-orbit {
    animation: none;
  }
  .news-crawl-dots span {
    animation: news-crawl-breathe 1.6s ease-in-out infinite;
  }
  .news-crawl-enter-active,
  .news-crawl-leave-active,
  .news-crawl-enter-active .news-crawl-panel,
  .news-crawl-leave-active .news-crawl-panel {
    transition-duration: 0.01ms;
  }
}
</style>
