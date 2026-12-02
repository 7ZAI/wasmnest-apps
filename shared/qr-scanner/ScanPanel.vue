<script lang="ts">
let panelSeq = 0
</script>

<script setup lang="ts">
/**
 * 通用扫码面板（全屏覆盖层）
 *
 * 相机流与帧循环复用同目录的扫码模块；面板只负责取景 UI、无效码提示与错误态。
 * 业务载荷由调用方注入 `validate` 判定，成功后 emit 原文交给调用方解析，面板
 * 本身不认任何应用的载荷格式。
 *
 * 安全：二维码原文只在内存中交给校验 / 调用方，不写日志，也不落草稿。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { ScanPanelCopy, ScanValidation } from './scanPanelTypes'
import { useCameraStream } from './useCameraStream'
import { useQrScanLoop } from './useQrScanLoop'
import {
  createScanHintState,
  noteScanHit,
  startScanHint,
  suppressScanHint,
  tickScanHint,
} from './scanHint'

const props = defineProps<{
  copy: ScanPanelCopy
  testId: string
  validate: (text: string) => ScanValidation
}>()

const emit = defineEmits<{
  (e: 'decoded', text: string): void
  (e: 'close'): void
}>()

const titleId = `qr-scan-title-${++panelSeq}`
const closeButtonRef = ref<HTMLButtonElement | null>(null)

const videoRef = ref<HTMLVideoElement | null>(null)
const error = ref<'' | 'failed' | 'permission'>('')
const hintVisible = ref(false)
const invalidText = ref('')

let hint = createScanHintState()
let finished = false
let disposed = false
let invalidTimer: ReturnType<typeof setTimeout> | null = null

const logger = {
  warn: (message: string) => console.warn('[qr] scan:', message),
}

const loop = useQrScanLoop({
  logger,
  onResult: (text) => handleText(text),
  onMiss: () => {
    const visible = tickScanHint(hint, Date.now())
    if (visible !== hintVisible.value) hintVisible.value = visible
  },
})

const camera = useCameraStream({
  logger,
  onError: (kind) => {
    suppressScanHint(hint)
    hintVisible.value = false
    error.value = kind === 'permission' ? 'permission' : 'failed'
    loop.stop()
  },
})

const errorText = computed(() =>
  error.value === 'permission' ? props.copy.permission : props.copy.failed,
)

async function start(): Promise<void> {
  const video = videoRef.value
  if (!video || disposed) return
  error.value = ''
  finished = false
  hint = startScanHint(createScanHintState(), Date.now())
  hintVisible.value = false

  const ok = await camera.attach(video)
  if (!ok || disposed) {
    camera.stop()
    return
  }
  await loop.start(video)
  if (disposed) {
    loop.stop()
    camera.stop()
  }
}

function finishScan(): void {
  finished = true
  loop.stop()
  camera.stop()
  noteScanHit(hint)
  hintVisible.value = false
}

function clearInvalidTimer(): void {
  if (invalidTimer !== null) {
    clearTimeout(invalidTimer)
    invalidTimer = null
  }
}

function showInvalid(text: string): void {
  invalidText.value = text
  clearInvalidTimer()
  invalidTimer = setTimeout(() => {
    invalidText.value = ''
    invalidTimer = null
  }, 4000)
}

function handleText(text: string): void {
  if (finished) return
  let outcome: ScanValidation
  try {
    outcome = props.validate(text)
  } catch {
    outcome = 'invalid'
  }
  if (outcome === 'not-target') return
  if (outcome !== 'ok') {
    showInvalid(outcome === 'unsupported-version' ? props.copy.version : props.copy.invalid)
    return
  }
  finishScan()
  emit('decoded', text)
}

function close(): void {
  finished = true
  loop.stop()
  camera.stop()
  emit('close')
}

function retry(): void {
  void start()
  closeButtonRef.value?.focus()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  close()
}

onMounted(() => {
  void start()
  closeButtonRef.value?.focus()
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  disposed = true
  finished = true
  clearInvalidTimer()
  window.removeEventListener('keydown', onKeydown)
  loop.stop()
  camera.dispose()
})
</script>

<template>
  <div
    class="scan-overlay"
    :data-testid="testId"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
  >
    <div class="scan-head">
      <span :id="titleId" class="scan-title">{{ copy.title }}</span>
      <button
        ref="closeButtonRef"
        type="button"
        class="scan-text-btn"
        :data-testid="testId + '-close'"
        @click="close"
      >
        {{ copy.close }}
      </button>
    </div>

    <div class="scan-stage">
      <video ref="videoRef" class="scan-video" playsinline muted autoplay></video>
      <div v-if="!error" class="scan-frame" aria-hidden="true"></div>
    </div>

    <div v-if="error" class="scan-error" :data-testid="testId + '-error'">
      <p class="scan-error-text">{{ errorText }}</p>
      <div class="scan-actions">
        <button type="button" class="scan-text-btn" @click="close">
          {{ copy.close }}
        </button>
        <button
          type="button"
          class="scan-text-btn scan-text-btn-accent"
          :data-testid="testId + '-retry'"
          @click="retry"
        >
          {{ copy.retry }}
        </button>
      </div>
    </div>

    <template v-else>
      <p class="scan-hint">{{ copy.hint }}</p>
      <p v-if="invalidText" class="scan-invalid" role="alert" :data-testid="testId + '-invalid'">
        {{ invalidText }}
      </p>
      <p v-if="hintVisible" class="scan-hint" :data-testid="testId + '-slow-hint'">
        {{ copy.hintSlow }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.scan-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  background: #000;
}

.scan-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.75rem 1rem;
  color: #fff;
}

.scan-title {
  font-size: 14px;
  font-weight: 600;
}

.scan-text-btn {
  padding: 0.25rem 0.5rem;
  border: 0;
  border-radius: 0.5rem;
  background: transparent;
  color: #fff;
  font-size: 13px;
}

.scan-text-btn-accent {
  color: #8ec5ff;
}

.scan-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.scan-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: #000;
}

.scan-frame {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 250px;
  height: 250px;
  transform: translate(-50%, -50%);
  border: 2px solid #fff;
  border-radius: 0.75rem;
  box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.45);
  pointer-events: none;
}

.scan-hint {
  margin: 0;
  padding: 0.75rem 1rem;
  text-align: center;
  font-size: 13px;
  color: rgb(255 255 255 / 0.8);
}

.scan-invalid {
  margin: 0 1rem 0.5rem;
  padding: 0.5rem 0.75rem;
  border-radius: 0.5rem;
  background: rgb(180 83 9 / 0.25);
  color: #ffd8a8;
  font-size: 13px;
  text-align: center;
}

.scan-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 1rem;
  color: #fff;
}

.scan-error-text {
  margin: 0;
  font-size: 13px;
  text-align: center;
  color: rgb(255 255 255 / 0.85);
}

.scan-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
</style>
