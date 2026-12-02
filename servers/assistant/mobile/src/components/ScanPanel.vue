<script setup lang="ts">
/**
 * 扫码导入桌面 Nest 供应商配置
 *
 * 相机流与帧循环复用 `../scan/`：原生 BarcodeDetector 优先，ZXing 全尺寸 /
 * 降采样 / ROI 放大兜底。只认 `wasmnest://assistant-provider/` 载荷；其它二维码
 * 继续扫描，不打断相机，也不把原文写入日志。
 */
import { onMounted, onUnmounted, ref } from 'vue'
import { parseProviderShare, type AssistantProviderShare } from '@nest-shared/provider-share'
import { useCameraStream } from '../scan/useCameraStream'
import { useQrScanLoop } from '../scan/useQrScanLoop'
import {
  createScanHintState,
  noteScanHit,
  startScanHint,
  suppressScanHint,
  tickScanHint,
} from '../scan/scanHint'

type Translate = (key: string, params?: Record<string, unknown>) => string

const props = defineProps<{
  t: Translate
}>()
const emit = defineEmits<{
  (e: 'share', share: AssistantProviderShare): void
  (e: 'close'): void
}>()

const logger = {
  warn: (message: string) => console.warn('[Nest] scan:', message),
}

const videoRef = ref<HTMLVideoElement | null>(null)
const error = ref<'' | 'failed' | 'permission'>('')
const hintVisible = ref(false)
const invalidKey = ref<'' | 'import.scanInvalid' | 'import.scanVersion'>('')

let hint = createScanHintState()
let finished = false
let disposed = false
let invalidTimer: ReturnType<typeof setTimeout> | null = null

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

function showInvalid(reason: 'unsupported-version' | 'malformed' | 'invalid'): void {
  invalidKey.value = reason === 'unsupported-version' ? 'import.scanVersion' : 'import.scanInvalid'
  clearInvalidTimer()
  invalidTimer = setTimeout(() => {
    invalidKey.value = ''
    invalidTimer = null
  }, 4000)
}

function handleText(text: string): void {
  if (finished) return
  const result = parseProviderShare(text)
  if (!result.ok) {
    if (result.reason !== 'not-assistant-share') showInvalid(result.reason)
    return
  }
  finishScan()
  emit('share', result.share)
}

function close(): void {
  finished = true
  loop.stop()
  camera.stop()
  emit('close')
}

function retry(): void {
  void start()
}

onMounted(() => {
  void start()
})

onUnmounted(() => {
  disposed = true
  finished = true
  clearInvalidTimer()
  loop.stop()
  camera.dispose()
})
</script>

<template>
  <div class="scan-overlay" data-testid="nest-provider-scan">
    <div class="scan-head">
      <span class="scan-title">{{ props.t('assistant.settings.importScanTitle') }}</span>
      <button
        type="button"
        class="scan-text-btn"
        data-testid="nest-provider-scan-close"
        @click="close"
      >
        {{ props.t('assistant.settings.importScanClose') }}
      </button>
    </div>

    <div class="scan-stage">
      <video ref="videoRef" class="scan-video" playsinline muted autoplay></video>
      <div v-if="!error" class="scan-frame" aria-hidden="true"></div>
    </div>

    <div v-if="error" class="scan-error" data-testid="nest-provider-scan-error">
      <p class="scan-error-text">
        {{
          error === 'permission'
            ? props.t('assistant.settings.importScanPermission')
            : props.t('assistant.settings.importScanFailed')
        }}
      </p>
      <div class="scan-actions">
        <button type="button" class="scan-text-btn" @click="close">
          {{ props.t('assistant.settings.importScanClose') }}
        </button>
        <button
          type="button"
          class="scan-text-btn scan-text-btn-accent"
          data-testid="nest-provider-scan-retry"
          @click="retry"
        >
          {{ props.t('assistant.settings.importScanRetry') }}
        </button>
      </div>
    </div>

    <template v-else>
      <p class="scan-hint">{{ props.t('assistant.settings.importScanHint') }}</p>
      <p
        v-if="invalidKey"
        class="scan-invalid"
        role="alert"
        data-testid="nest-provider-scan-invalid"
      >
        {{ props.t(invalidKey) }}
      </p>
      <p v-if="hintVisible" class="scan-hint" data-testid="nest-provider-scan-slow-hint">
        {{ props.t('assistant.settings.importScanHintSlow') }}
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
