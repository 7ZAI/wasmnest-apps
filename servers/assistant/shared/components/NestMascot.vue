<script setup lang="ts">
/**
 * Nest 形象
 *
 * 抽象「巢 / 陶碗 + 光点」，没有五官与拟人表情。六种状态靠姿态、描边与光感
 * 区分；动效只是第二通道，关闭后仍能辨认。轮廓取主题文字色，光点取品牌暖橙。
 */
import { computed } from 'vue'
import type { MascotState } from '../ui/mascot-state'

const props = withDefaults(
  defineProps<{
    state?: MascotState
    size?: number
    motionEnabled?: boolean
  }>(),
  {
    state: 'idle',
    size: 40,
    motionEnabled: true,
  },
)

const motion = computed(() => (props.motionEnabled ? 'on' : 'off'))
</script>

<template>
  <svg
    class="mascot"
    data-testid="nest-mascot"
    :class="`mascot--${state}`"
    :data-mascot-state="state"
    :data-mascot-motion="motion"
    :width="size"
    :height="size"
    viewBox="0 0 64 64"
    role="img"
    aria-hidden="true"
    focusable="false"
  >
    <g class="mascot__shell">
      <path class="mascot__bowl" d="M10 30c0 14 10 23 22 23s22-9 22-23" />
      <path class="mascot__rim" d="M10 30h44" />
      <path class="mascot__top" d="M25 14c2-5 12-5 14 0" />
    </g>

    <g v-if="state === 'tooling'" class="mascot__orbits">
      <circle class="mascot__orbit" cx="32" cy="34" r="19" />
      <circle class="mascot__satellite" cx="51" cy="34" r="2.6" />
    </g>

    <g v-if="state === 'streaming'" class="mascot__rings">
      <circle class="mascot__ring mascot__ring--1" cx="32" cy="34" r="13" />
      <circle class="mascot__ring mascot__ring--2" cx="32" cy="34" r="19" />
    </g>

    <circle class="mascot__core" cx="32" cy="34" r="6" />

    <g v-if="state === 'thinking'" class="mascot__dots">
      <circle cx="22" cy="22" r="1.8" />
      <circle cx="32" cy="20" r="1.8" />
      <circle cx="42" cy="22" r="1.8" />
    </g>
  </svg>
</template>

<style scoped>
.mascot {
  display: inline-block;
  overflow: visible;
  color: var(--nest-text);
  pointer-events: none;
}

.mascot__bowl {
  fill: var(--nest-primary-soft);
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linejoin: round;
}

.mascot__rim,
.mascot__top {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
}

.mascot__core {
  fill: var(--nest-brand);
  transform-box: fill-box;
  transform-origin: center;
}

.mascot__ring,
.mascot__orbit {
  fill: none;
  stroke: var(--nest-brand);
  stroke-width: 1.6;
}

.mascot__ring {
  opacity: 0.4;
}

.mascot__satellite {
  fill: var(--nest-brand);
}

.mascot__dots circle {
  fill: var(--nest-brand);
}

.mascot--error {
  color: var(--nest-danger);
}

.mascot--error .mascot__core {
  fill: var(--nest-danger);
}

.mascot--error .mascot__rim {
  stroke-dasharray: 5 4;
}

.mascot--thinking .mascot__core {
  opacity: 0.55;
}

.mascot--streaming .mascot__core {
  fill: var(--nest-brand);
}

.mascot--tooling .mascot__bowl,
.mascot--tooling .mascot__rim,
.mascot--tooling .mascot__top {
  stroke: var(--nest-brand);
}

.mascot[data-mascot-motion='on'] .mascot__core {
  animation: mascot-breathe 2.6s ease-in-out infinite;
}

.mascot[data-mascot-motion='on'].mascot--thinking .mascot__dots circle {
  animation: mascot-dot 1.2s ease-in-out infinite;
}

.mascot[data-mascot-motion='on'].mascot--thinking .mascot__dots circle:nth-child(2) {
  animation-delay: 0.15s;
}

.mascot[data-mascot-motion='on'].mascot--thinking .mascot__dots circle:nth-child(3) {
  animation-delay: 0.3s;
}

.mascot[data-mascot-motion='on'].mascot--streaming .mascot__ring--1 {
  animation: mascot-ripple 1.6s ease-out infinite;
}

.mascot[data-mascot-motion='on'].mascot--streaming .mascot__ring--2 {
  animation: mascot-ripple 1.6s ease-out infinite 0.4s;
}

.mascot[data-mascot-motion='on'].mascot--tooling .mascot__orbits {
  transform-box: fill-box;
  transform-origin: center;
  animation: mascot-orbit 4s linear infinite;
}

@keyframes mascot-breathe {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.08);
  }
}

@keyframes mascot-dot {
  0%,
  100% {
    opacity: 0.25;
  }
  50% {
    opacity: 1;
  }
}

@keyframes mascot-ripple {
  0% {
    opacity: 0.5;
    transform: scale(0.8);
  }
  100% {
    opacity: 0;
    transform: scale(1.25);
  }
}

@keyframes mascot-orbit {
  to {
    transform: rotate(360deg);
  }
}

.mascot[data-mascot-motion='on'] .mascot__ring {
  transform-box: fill-box;
  transform-origin: center;
}

@media (prefers-reduced-motion: reduce) {
  .mascot * {
    animation: none !important;
  }
}
</style>
