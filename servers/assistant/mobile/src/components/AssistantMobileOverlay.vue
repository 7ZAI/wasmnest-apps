<script setup lang="ts">
/**
 * Nest 移动端壳级浮球（快捷入口）
 *
 * 移动宿主没有桌面小窗的多任务承载面，浮球只承担「一键进入 Nest」：
 * 拖动记忆位置，点击由宿主打开应用运行面。浮球外观复用共享 FloatBall，
 * 与桌面保持同一品牌形象。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import FloatBall from '@nest-shared/components/FloatBall.vue'

export interface MobileOverlayApi {
  api: '1'
  position: { x: number; y: number }
  ballSize: number
  onPositionChange: (position: { x: number; y: number }) => void
  openFullView: () => void
}

const props = defineProps<{
  overlay: MobileOverlayApi
  t: (key: string) => string
}>()

const EDGE_MARGIN = 12
const size = computed(() => props.overlay.ballSize || 52)
const viewport = ref(readViewport())
const position = ref({ x: 0, y: 0 })
const active = ref(true)
let positionTimer: ReturnType<typeof setTimeout> | null = null

function readViewport(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight }
}

function maxPosition(): { x: number; y: number } {
  return {
    x: Math.max(1, viewport.value.width - size.value - EDGE_MARGIN * 2),
    y: Math.max(1, viewport.value.height - size.value - EDGE_MARGIN * 2),
  }
}

function normalizedToPixels(value: { x: number; y: number }): { x: number; y: number } {
  const max = maxPosition()
  return {
    x: EDGE_MARGIN + clampRatio(value.x) * max.x,
    y: EDGE_MARGIN + clampRatio(value.y) * max.y,
  }
}

function pixelsToNormalized(point: { x: number; y: number }): { x: number; y: number } {
  const max = maxPosition()
  return {
    x: Math.min(1, Math.max(0, (point.x - EDGE_MARGIN) / max.x)),
    y: Math.min(1, Math.max(0, (point.y - EDGE_MARGIN) / max.y)),
  }
}

function clampRatio(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1
  return Math.min(1, Math.max(0, value))
}

function clampPosition(point: { x: number; y: number }): { x: number; y: number } {
  return {
    x: Math.min(
      Math.max(EDGE_MARGIN, point.x),
      Math.max(EDGE_MARGIN, viewport.value.width - size.value - EDGE_MARGIN),
    ),
    y: Math.min(
      Math.max(EDGE_MARGIN, point.y),
      Math.max(EDGE_MARGIN, viewport.value.height - size.value - EDGE_MARGIN),
    ),
  }
}

function applyPosition(): void {
  position.value = normalizedToPixels(props.overlay.position)
}

function moveBall(x: number, y: number): void {
  position.value = clampPosition({ x, y })
  if (positionTimer) clearTimeout(positionTimer)
  positionTimer = setTimeout(() => {
    props.overlay.onPositionChange(pixelsToNormalized(position.value))
  }, 200)
}

function toggle(): void {
  props.overlay.openFullView()
}

function setActive(value: boolean): void {
  active.value = value
}

function setPosition(value: { x: number; y: number }): void {
  position.value = normalizedToPixels(value)
}

function onViewportResize(): void {
  viewport.value = readViewport()
  applyPosition()
}

onMounted(() => {
  applyPosition()
  window.addEventListener('resize', onViewportResize)
})

onBeforeUnmount(() => {
  if (positionTimer) clearTimeout(positionTimer)
  window.removeEventListener('resize', onViewportResize)
})

watch(
  () => props.overlay.position,
  () => applyPosition(),
  { deep: true },
)

defineExpose({ setActive, setPosition })
</script>

<template>
  <FloatBall
    v-if="active"
    state="idle"
    :x="position.x"
    :y="position.y"
    :size="size"
    :motion-enabled="true"
    :label="t('assistant.float.open')"
    @toggle="toggle"
    @move="moveBall"
  />
</template>
