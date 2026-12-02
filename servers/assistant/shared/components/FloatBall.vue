<script setup lang="ts">
/**
 * 浮球（光感渐变球）
 *
 * 品牌暖橙球底 + 白色光核 + 暖橙辉光，延续 logo 的橙色首笔与白色线圈；
 * 状态动效区分五种会话姿态，拖拽移动、点击开合小窗。位置由父级夹紧并持久化，
 * 组件本身只上报意图。
 */
import { ref } from 'vue'
import type { MascotState } from '../ui/mascot-state'

const props = withDefaults(
  defineProps<{
    state: MascotState
    x: number
    y: number
    expanded?: boolean
    motionEnabled?: boolean
    label: string
    size?: number
  }>(),
  {
    expanded: false,
    motionEnabled: true,
    size: 52,
  },
)

const emit = defineEmits<{ toggle: []; move: [x: number, y: number] }>()

const dragging = ref(false)
let startX = 0
let startY = 0
let originX = 0
let originY = 0
let moved = false

function onPointerDown(event: PointerEvent): void {
  dragging.value = true
  moved = false
  startX = event.clientX
  startY = event.clientY
  originX = props.x
  originY = props.y
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging.value) return
  const dx = event.clientX - startX
  const dy = event.clientY - startY
  if (Math.abs(dx) + Math.abs(dy) > 4) moved = true
  emit('move', originX + dx, originY + dy)
}

function onPointerUp(): void {
  if (!dragging.value) return
  dragging.value = false
  if (!moved) emit('toggle')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    emit('toggle')
  }
}
</script>

<template>
  <button
    type="button"
    class="nest-floatball"
    data-testid="nest-floatball"
    :class="{ 'nest-floatball--dragging': dragging, 'nest-floatball--open': expanded }"
    :data-ball-state="state"
    :data-ball-motion="motionEnabled ? 'on' : 'off'"
    :style="{ left: `${x}px`, top: `${y}px`, width: `${size}px`, height: `${size}px` }"
    :aria-label="label"
    :aria-expanded="expanded"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @keydown="onKeydown"
  >
    <span class="nest-floatball__halo" aria-hidden="true"></span>
    <svg
      class="nest-floatball__glyph"
      viewBox="0 0 64 64"
      role="img"
      aria-hidden="true"
      focusable="false"
    >
      <g v-if="state === 'streaming'" class="glyph__ripples">
        <circle class="glyph__ripple glyph__ripple--1" cx="32" cy="32" r="15" />
        <circle class="glyph__ripple glyph__ripple--2" cx="32" cy="32" r="15" />
      </g>

      <g v-if="state === 'tooling'" class="glyph__orbit-g">
        <circle class="glyph__orbit" cx="32" cy="32" r="19" />
        <circle class="glyph__satellite" cx="51" cy="32" r="2.6" />
      </g>

      <g v-if="state === 'thinking'" class="glyph__dots">
        <circle cx="22.5" cy="20" r="2" />
        <circle cx="32" cy="17.5" r="2" />
        <circle cx="41.5" cy="20" r="2" />
      </g>

      <circle class="glyph__underglow" cx="32" cy="32" r="11.5" />
      <circle class="glyph__core" cx="32" cy="32" r="6.5" />
    </svg>
  </button>
</template>

<style scoped>
.nest-floatball {
  position: absolute;
  z-index: 40;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: radial-gradient(
    circle at 30% 22%,
    color-mix(in srgb, var(--nest-brand) 62%, #ffffff) 0%,
    var(--nest-brand) 42%,
    var(--nest-brand-deep) 100%
  );
  box-shadow:
    0 5px 18px color-mix(in srgb, var(--nest-brand) 46%, transparent),
    0 2px 6px rgba(0, 0, 0, 0.26);
  cursor: grab;
  touch-action: none;
  transition:
    box-shadow var(--nest-motion-base) ease,
    transform var(--nest-motion-fast) ease;
}

/* 球体明暗：左上高光 + 右下暗缘，做出受光球面 */
.nest-floatball::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background:
    radial-gradient(circle at 30% 22%, rgba(255, 255, 255, 0.36), rgba(255, 255, 255, 0) 48%),
    radial-gradient(circle at 70% 84%, rgba(0, 0, 0, 0.2), rgba(0, 0, 0, 0) 55%);
}

/* 内缘 rim light：细白描边收住球体轮廓，呼应 logo 的白色线圈 */
.nest-floatball::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.32);
  pointer-events: none;
}

.nest-floatball:hover {
  transform: scale(1.04);
  box-shadow:
    0 7px 24px color-mix(in srgb, var(--nest-brand) 52%, transparent),
    0 3px 8px rgba(0, 0, 0, 0.28);
}

.nest-floatball:focus-visible {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: var(--nest-focus-offset);
}

/* 常驻柔光晕：随呼吸缓慢明灭；展开后收拢成贴边光环 */
.nest-floatball__halo {
  position: absolute;
  inset: -7px;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    color-mix(in srgb, var(--nest-brand) 36%, transparent),
    transparent 72%
  );
  pointer-events: none;
}

.nest-floatball--open .nest-floatball__halo {
  inset: -2px;
  background: radial-gradient(
    circle,
    color-mix(in srgb, var(--nest-brand) 24%, transparent),
    transparent 75%
  );
}

.nest-floatball--dragging {
  cursor: grabbing;
  transform: scale(0.97);
  box-shadow:
    0 8px 22px rgba(0, 0, 0, 0.26),
    0 2px 6px rgba(0, 0, 0, 0.2);
}

.nest-floatball__glyph {
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}

.glyph__core {
  fill: rgba(255, 255, 255, 0.96);
  transform-box: fill-box;
  transform-origin: center;
}

.glyph__underglow {
  fill: rgba(255, 255, 255, 0.22);
  transform-box: fill-box;
  transform-origin: center;
}

.glyph__ripple,
.glyph__orbit {
  fill: none;
  stroke: rgba(255, 255, 255, 0.82);
  stroke-width: 1.6;
}

.glyph__satellite,
.glyph__dots circle {
  fill: rgba(255, 255, 255, 0.96);
}

/* 错误态：光核与描边转危险色，球底压暗突出警示 */
.nest-floatball[data-ball-state='error'] {
  background: color-mix(in srgb, var(--nest-danger) 82%, #000);
  box-shadow:
    0 5px 18px color-mix(in srgb, var(--nest-danger) 42%, transparent),
    0 2px 6px rgba(0, 0, 0, 0.22);
}

.nest-floatball[data-ball-state='error'] .glyph__core {
  fill: rgba(255, 255, 255, 0.9);
}

.nest-floatball[data-ball-state='error']::after {
  border-style: dashed;
  border-color: rgba(255, 255, 255, 0.4);
}

/* ===== 动效（motion off / reduced-motion 时全部静止） ===== */
.nest-floatball[data-ball-motion='on'] .glyph__core {
  animation: nest-ball-breathe 2.6s ease-in-out infinite;
}

.nest-floatball[data-ball-motion='on'] .glyph__underglow {
  animation: nest-ball-glow 2.6s ease-in-out infinite;
}

.nest-floatball[data-ball-motion='on'] .nest-floatball__halo {
  animation: nest-ball-halo 3.4s ease-in-out infinite;
}

.nest-floatball[data-ball-motion='on'][data-ball-state='thinking'] .glyph__dots circle {
  animation: nest-ball-dot 1.2s ease-in-out infinite;
}

.nest-floatball[data-ball-motion='on'][data-ball-state='thinking']
  .glyph__dots
  circle:nth-child(2) {
  animation-delay: 0.15s;
}

.nest-floatball[data-ball-motion='on'][data-ball-state='thinking']
  .glyph__dots
  circle:nth-child(3) {
  animation-delay: 0.3s;
}

.nest-floatball[data-ball-motion='on'][data-ball-state='streaming'] .glyph__ripple {
  transform-box: fill-box;
  transform-origin: center;
}

.nest-floatball[data-ball-motion='on'][data-ball-state='streaming'] .glyph__ripple--1 {
  animation: nest-ball-ripple 1.6s ease-out infinite;
}

.nest-floatball[data-ball-motion='on'][data-ball-state='streaming'] .glyph__ripple--2 {
  animation: nest-ball-ripple 1.6s ease-out infinite 0.4s;
}

.nest-floatball[data-ball-motion='on'][data-ball-state='tooling'] .glyph__orbit-g {
  transform-box: fill-box;
  transform-origin: center;
  animation: nest-ball-orbit 4s linear infinite;
}

@keyframes nest-ball-breathe {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.1);
  }
}

@keyframes nest-ball-glow {
  0%,
  100% {
    opacity: 0.55;
    transform: scale(1);
  }
  50% {
    opacity: 0.9;
    transform: scale(1.12);
  }
}

@keyframes nest-ball-halo {
  0%,
  100% {
    opacity: 0.65;
  }
  50% {
    opacity: 1;
  }
}

@keyframes nest-ball-dot {
  0%,
  100% {
    opacity: 0.3;
  }
  50% {
    opacity: 1;
  }
}

@keyframes nest-ball-ripple {
  0% {
    opacity: 0.6;
    transform: scale(0.7);
  }
  100% {
    opacity: 0;
    transform: scale(1.35);
  }
}

@keyframes nest-ball-orbit {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .nest-floatball,
  .nest-floatball *,
  .nest-floatball::before,
  .nest-floatball::after {
    animation: none !important;
    transition: none !important;
  }
}
</style>
