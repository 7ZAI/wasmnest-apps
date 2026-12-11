<script setup lang="ts">
/**
 * 问答小窗
 *
 * 只承载当前会话：消息流 + 输入区 + 展开 / 关闭。管理页留在整页，小窗不出现
 * 设置、记忆、审计入口。拖动窗口头部可改变位置，位置由父级持久化。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Composer from './Composer.vue'
import MessageList from './MessageList.vue'
import NestMascot from './NestMascot.vue'
import type { MascotState } from '../ui/mascot-state'
import type { ChatMessage, TextAttachment, VoicePhase } from '@nest-shared/types'

const props = defineProps<{
  messages: ChatMessage[]
  streaming: boolean
  mascotState: MascotState
  errorMessage?: string
  motionEnabled?: boolean
  t: (key: string) => string
  /** 已通过门禁的文本附件；不传则不显示附件入口 */
  attachments?: TextAttachment[]
  attachmentsPicking?: boolean
  voicePhase?: VoicePhase
  voiceElapsedSeconds?: number
  voicePartialText?: string
  voiceResultText?: string
  voiceRetryable?: boolean
  /** 小窗左上角位置（px，相对宿主窗口）；缺省由样式落在右下角 */
  position?: { x: number; y: number }
}>()

const emit = defineEmits<{
  close: []
  expand: []
  move: [x: number, y: number]
  send: [text: string]
  stop: []
  retry: []
  'pick-attachments': []
  'remove-attachment': [id: string]
  'voice-toggle': []
  'voice-retry': []
}>()

const EDGE_MARGIN = 12
const FALLBACK_WIDTH = 380
const FALLBACK_HEIGHT = 520

const composer = ref<InstanceType<typeof Composer> | null>(null)
const rootEl = ref<HTMLElement | null>(null)
const initialPosition =
  props.position && Number.isFinite(props.position.x) && Number.isFinite(props.position.y)
    ? { x: props.position.x, y: props.position.y }
    : null
const pos = ref<{ x: number; y: number } | null>(initialPosition)
const dragging = ref(false)
const liveMessage = ref('')
let startX = 0
let startY = 0
let originX = 0
let originY = 0
let moved = false
let announceTimer: ReturnType<typeof setTimeout> | null = null

const positioned = computed(() => pos.value !== null)
const panelStyle = computed(() =>
  pos.value
    ? {
        left: `${pos.value.x}px`,
        top: `${pos.value.y}px`,
        right: 'auto',
        bottom: 'auto',
      }
    : undefined,
)

function clampPosition(point: { x: number; y: number }): { x: number; y: number } {
  const width = rootEl.value?.offsetWidth || FALLBACK_WIDTH
  const height = rootEl.value?.offsetHeight || FALLBACK_HEIGHT
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - width - EDGE_MARGIN)
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - height - EDGE_MARGIN)
  return {
    x: Math.min(Math.max(EDGE_MARGIN, point.x), maxX),
    y: Math.min(Math.max(EDGE_MARGIN, point.y), maxY),
  }
}

function applyPosition(point: { x: number; y: number }): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return
  pos.value = clampPosition(point)
}

/** 屏幕阅读器反馈：不播报原始坐标，只说明位置已更新 */
function announceMove(): void {
  liveMessage.value = props.t('assistant.float.moved')
  if (announceTimer) clearTimeout(announceTimer)
  announceTimer = setTimeout(() => {
    liveMessage.value = ''
  }, 1000)
}

function onDragStart(event: PointerEvent): void {
  if (event.button !== 0) return
  if (!rootEl.value) return
  const rect = rootEl.value.getBoundingClientRect()
  dragging.value = true
  moved = false
  startX = event.clientX
  startY = event.clientY
  originX = rect.left
  originY = rect.top
  // right / bottom 缺省定位在这里转成 left / top，后续拖拽只改这一份坐标
  pos.value = { x: rect.left, y: rect.top }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}

function onDragMove(event: PointerEvent): void {
  if (!dragging.value) return
  if (Math.abs(event.clientX - startX) + Math.abs(event.clientY - startY) > 3) moved = true
  applyPosition({
    x: originX + (event.clientX - startX),
    y: originY + (event.clientY - startY),
  })
}

function onDragEnd(event: PointerEvent): void {
  if (!dragging.value) return
  dragging.value = false
  const target = event.currentTarget as HTMLElement
  if (typeof target.hasPointerCapture === 'function' && target.hasPointerCapture(event.pointerId)) {
    target.releasePointerCapture(event.pointerId)
  }
  if (pos.value && moved) {
    emit('move', pos.value.x, pos.value.y)
    announceMove()
  }
}

function onLostPointerCapture(): void {
  dragging.value = false
}

function onDragKeydown(event: KeyboardEvent): void {
  const step = 15
  const deltas: Record<string, { x: number; y: number }> = {
    ArrowLeft: { x: -step, y: 0 },
    ArrowRight: { x: step, y: 0 },
    ArrowUp: { x: 0, y: -step },
    ArrowDown: { x: 0, y: step },
  }
  const delta = deltas[event.key]
  if (!delta) return
  event.preventDefault()
  if (!pos.value) {
    const rect = rootEl.value?.getBoundingClientRect()
    pos.value = { x: rect?.left ?? 0, y: rect?.top ?? 0 }
  }
  applyPosition({ x: pos.value.x + delta.x, y: pos.value.y + delta.y })
  emit('move', pos.value.x, pos.value.y)
  announceMove()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && rootEl.value?.contains(event.target as Node)) {
    event.preventDefault()
    emit('close')
  }
}

function onViewportResize(): void {
  if (!pos.value) return
  applyPosition(pos.value)
  emit('move', pos.value.x, pos.value.y)
}

watch(
  () => props.position,
  (value) => {
    if (!value || dragging.value) return
    applyPosition(value)
  },
  { deep: true },
)

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onViewportResize)
  void nextTick(() => {
    composer.value?.focus()
    if (pos.value) applyPosition(pos.value)
  })
})

onBeforeUnmount(() => {
  if (announceTimer) clearTimeout(announceTimer)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onViewportResize)
})
</script>

<template>
  <aside
    ref="rootEl"
    class="nest-quickpanel"
    :class="{
      'nest-quickpanel--positioned': positioned,
      'nest-quickpanel--dragging': dragging,
    }"
    data-testid="nest-quickpanel"
    role="dialog"
    aria-modal="false"
    :aria-label="t('assistant.float.title')"
    :style="panelStyle"
  >
    <header class="nest-quickpanel__head">
      <button
        type="button"
        class="nest-quickpanel__drag"
        data-testid="nest-quickpanel-drag"
        :aria-label="t('assistant.float.drag')"
        :title="t('assistant.float.drag')"
        @pointerdown="onDragStart"
        @pointermove="onDragMove"
        @pointerup="onDragEnd"
        @pointercancel="onDragEnd"
        @lostpointercapture="onLostPointerCapture"
        @keydown="onDragKeydown"
      >
        <NestMascot :state="mascotState" :size="32" :motion-enabled="motionEnabled ?? true" />
        <span class="nest-quickpanel__title">{{ t('assistant.float.title') }}</span>
      </button>
      <button
        type="button"
        class="nest-quickpanel__icon"
        data-testid="nest-quickpanel-expand"
        :aria-label="t('assistant.float.expand')"
        :title="t('assistant.float.expand')"
        @click="emit('expand')"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
        </svg>
      </button>
      <button
        type="button"
        class="nest-quickpanel__icon"
        data-testid="nest-quickpanel-close"
        :aria-label="t('assistant.float.close')"
        :title="t('assistant.float.close')"
        @click="emit('close')"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </header>
    <div class="nest-quickpanel__sr-only" aria-live="polite">{{ liveMessage }}</div>

    <MessageList
      :messages="messages"
      :streaming="streaming"
      :mascot-state="mascotState"
      :t="t"
      compact
      @retry="emit('retry')"
    />
    <Composer
      ref="composer"
      :streaming="streaming"
      :error-message="errorMessage"
      :attachments="attachments"
      :attachments-picking="attachmentsPicking"
      :voice-phase="voicePhase"
      :voice-elapsed-seconds="voiceElapsedSeconds"
      :voice-partial-text="voicePartialText"
      :voice-result-text="voiceResultText"
      :voice-retryable="voiceRetryable"
      :t="t"
      @send="emit('send', $event)"
      @stop="emit('stop')"
      @pick-attachments="emit('pick-attachments')"
      @remove-attachment="emit('remove-attachment', $event)"
      @voice-toggle="emit('voice-toggle')"
      @voice-retry="emit('voice-retry')"
    />
  </aside>
</template>

<style scoped>
.nest-quickpanel {
  position: absolute;
  right: 16px;
  bottom: 84px;
  z-index: 41;
  width: 380px;
  max-width: calc(100% - 32px);
  height: 520px;
  max-height: calc(100% - 100px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--nest-border);
  border-radius: calc(var(--nest-radius-card) + 4px);
  background: var(--nest-surface);
  color: var(--nest-text);
  box-shadow: var(--nest-shadow-float);
}

.nest-quickpanel__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--nest-border);
}

.nest-quickpanel__drag {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}

.nest-quickpanel__drag:focus-visible {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: var(--nest-focus-offset);
  border-radius: var(--nest-radius-ctl);
}

.nest-quickpanel--dragging .nest-quickpanel__drag {
  cursor: grabbing;
}

.nest-quickpanel--dragging {
  transition: none;
}

.nest-quickpanel__title {
  flex: 1;
  min-width: 0;
  font-size: var(--nest-font-lg);
  font-weight: 600;
}

.nest-quickpanel__sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

.nest-quickpanel__icon {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--nest-radius-ctl);
  background: transparent;
  color: var(--nest-muted);
  cursor: pointer;
}

.nest-quickpanel__icon:hover {
  background: var(--nest-surface-2);
  color: var(--nest-text);
}

@media (max-width: 760px) {
  .nest-quickpanel {
    left: 8px;
    right: 8px;
    bottom: 76px;
    width: auto;
    max-width: none;
  }

  .nest-quickpanel--positioned {
    width: min(380px, calc(100vw - 16px));
  }
}

@media (prefers-reduced-motion: reduce) {
  .nest-quickpanel {
    transition: none;
  }
}
</style>
