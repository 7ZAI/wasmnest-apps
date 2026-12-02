<script setup lang="ts">
/**
 * 桌面端「分享供应商到移动端」面板
 *
 * 读取当前默认供应商与本地加密保险库中的 API Key，编码成配置二维码；移动端
 * 扫码导入。二维码含凭据，展示前先做风险确认，并在 60 秒后自动隐藏。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import QRCode from 'qrcode'
import { encodeProviderShare } from '@nest-shared/provider-share'
import {
  ASSISTANT_VAULT_GET_SECRET_COMMAND,
  providerSecretKey,
  type AssistantInvoke,
  type ProviderRecord,
} from '@nest-shared/types'
import { QR_ERROR_CORRECTION, QR_QUIET_ZONE_MODULES, planQrCanvas } from '../utils/qrRender'

const props = defineProps<{
  invoke: AssistantInvoke
  t: (key: string, params?: Record<string, unknown>) => string
  providers: ProviderRecord[]
}>()

const SHARE_VISIBLE_SECONDS = 60

const confirming = ref(false)
const busy = ref(false)
const errorText = ref('')
const shareUri = ref('')
const shareKeyIncluded = ref(false)
const renderFailed = ref(false)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const shareSeconds = ref(SHARE_VISIBLE_SECONDS)
let shareTimer: number | null = null

const provider = computed<ProviderRecord | null>(
  () => props.providers.find((item) => item.isDefault) ?? props.providers[0] ?? null,
)

function stopCountdown(): void {
  if (shareTimer === null) return
  window.clearInterval(shareTimer)
  shareTimer = null
}

function closeShare(): void {
  stopCountdown()
  confirming.value = false
  renderFailed.value = false
  errorText.value = ''
  shareUri.value = ''
  shareKeyIncluded.value = false
}

function startCountdown(): void {
  stopCountdown()
  shareSeconds.value = SHARE_VISIBLE_SECONDS
  shareTimer = window.setInterval(() => {
    shareSeconds.value -= 1
    if (shareSeconds.value <= 0) closeShare()
  }, 1000)
}

async function readApiKey(target: ProviderRecord): Promise<string> {
  try {
    const result = await props.invoke<{ value: string }>(ASSISTANT_VAULT_GET_SECRET_COMMAND, {
      key: providerSecretKey(target.id),
    })
    return result?.value ?? ''
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message === '密钥槽不存在' || message.startsWith('密钥槽不存在:')) return ''
    throw error
  }
}

async function renderShareQr(): Promise<void> {
  const uri = shareUri.value
  const canvas = canvasRef.value
  if (!uri || !canvas) return
  if (typeof canvas.getContext !== 'function') return
  try {
    const { modules } = QRCode.create(uri, { errorCorrectionLevel: QR_ERROR_CORRECTION })
    const plan = planQrCanvas(modules.size, window.devicePixelRatio)
    await QRCode.toCanvas(canvas, uri, {
      width: plan.size,
      margin: QR_QUIET_ZONE_MODULES,
      errorCorrectionLevel: QR_ERROR_CORRECTION,
      color: { dark: '#000000', light: '#ffffff' },
    })
    canvas.style.width = `${plan.cssSize}px`
    canvas.style.height = `${plan.cssSize}px`
    renderFailed.value = false
  } catch {
    renderFailed.value = true
  }
}

function startShare(): void {
  if (!provider.value || busy.value) return
  errorText.value = ''
  renderFailed.value = false
  shareUri.value = ''
  confirming.value = true
}

async function confirmShare(): Promise<void> {
  const target = provider.value
  if (!target || busy.value) return
  busy.value = true
  errorText.value = ''
  try {
    const apiKey = await readApiKey(target)
    shareUri.value = encodeProviderShare(target, apiKey)
    shareKeyIncluded.value = apiKey.length > 0
    confirming.value = false
    startCountdown()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    errorText.value = props.t('assistant.settings.shareErrorGeneric').replace('{message}', message)
  } finally {
    busy.value = false
  }
}

watch(shareUri, () => void renderShareQr(), { flush: 'post' })
watch(canvasRef, () => void renderShareQr(), { flush: 'post' })

onBeforeUnmount(() => {
  stopCountdown()
})
</script>

<template>
  <section class="nest-provider-share" data-testid="nest-provider-share">
    <div class="nest-provider-share__head">
      <div class="nest-provider-share__intro">
        <h4>{{ t('assistant.settings.shareTitle') }}</h4>
        <p class="nest-provider-share__hint">{{ t('assistant.settings.shareHint') }}</p>
        <p class="nest-provider-share__hint">{{ t('assistant.settings.shareSavedHint') }}</p>
      </div>
      <button
        type="button"
        class="nest-provider-share__btn"
        data-testid="nest-provider-share-create"
        :disabled="!provider || busy"
        @click="startShare"
      >
        {{ t('assistant.settings.shareAction') }}
      </button>
    </div>

    <p v-if="!provider" class="nest-provider-share__hint" data-testid="nest-provider-share-blocked">
      {{ t('assistant.settings.shareNoProvider') }}
    </p>

    <div
      v-if="confirming"
      class="nest-provider-share__confirm"
      data-testid="nest-provider-share-confirm-box"
    >
      <p class="nest-provider-share__warning" role="alert">
        {{ t('assistant.settings.shareRisk') }}
      </p>
      <div class="nest-provider-share__actions">
        <button
          type="button"
          class="nest-provider-share__btn nest-provider-share__btn--primary"
          data-testid="nest-provider-share-confirm"
          :disabled="busy"
          @click="confirmShare"
        >
          {{ busy ? t('assistant.settings.saving') : t('assistant.settings.shareConfirm') }}
        </button>
        <button type="button" class="nest-provider-share__btn" :disabled="busy" @click="closeShare">
          {{ t('assistant.settings.shareCancel') }}
        </button>
      </div>
    </div>

    <p
      v-if="errorText"
      class="nest-provider-share__error"
      role="alert"
      data-testid="nest-provider-share-error"
    >
      {{ errorText }}
    </p>
    <p
      v-if="renderFailed"
      class="nest-provider-share__error"
      role="alert"
      data-testid="nest-provider-share-render-error"
    >
      {{ t('assistant.settings.shareRenderFailed') }}
    </p>

    <div
      v-if="shareUri && provider"
      class="nest-provider-share__qr"
      data-testid="nest-provider-share-qr"
    >
      <canvas ref="canvasRef" class="nest-provider-share__canvas"></canvas>
      <dl class="nest-provider-share__meta">
        <dt>{{ t('assistant.settings.name') }}</dt>
        <dd>{{ provider.name }}</dd>
        <dt>{{ t('assistant.settings.baseUrl') }}</dt>
        <dd>{{ provider.baseUrl }}</dd>
        <dt>{{ t('assistant.settings.model') }}</dt>
        <dd>{{ provider.model }}</dd>
        <dt>{{ t('assistant.settings.apiKey') }}</dt>
        <dd>
          {{
            shareKeyIncluded
              ? t('assistant.settings.shareKeyIncluded')
              : t('assistant.settings.shareKeyMissing')
          }}
        </dd>
      </dl>
      <p class="nest-provider-share__hint" role="status">
        {{ t('assistant.settings.shareExpires', { seconds: shareSeconds }) }}
      </p>
      <button
        type="button"
        class="nest-provider-share__btn"
        data-testid="nest-provider-share-close"
        @click="closeShare"
      >
        {{ t('assistant.settings.shareClose') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.nest-provider-share {
  display: flex;
  flex-direction: column;
  gap: 10px;
  border: 1px solid var(--nest-border);
  border-radius: 10px;
  padding: 12px;
}

.nest-provider-share__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.nest-provider-share__intro {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.nest-provider-share__intro h4 {
  margin: 0;
  font-size: 14px;
  color: var(--nest-text);
}

.nest-provider-share__hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--nest-muted);
}

.nest-provider-share__warning {
  margin: 0;
  font-size: 13px;
  color: var(--nest-danger-ink);
}

.nest-provider-share__confirm {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--nest-danger);
  border-radius: 8px;
  background: var(--nest-surface-2);
}

.nest-provider-share__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nest-provider-share__error {
  margin: 0;
  font-size: 13px;
  color: var(--nest-danger-ink);
}

.nest-provider-share__qr {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 12px;
  border-radius: 8px;
  background: #ffffff;
  color: #1a1a1a;
}

.nest-provider-share__canvas {
  align-self: center;
  border-radius: 4px;
  background: #ffffff;
}

.nest-provider-share__meta {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 12px;
  margin: 0;
  font-size: 12px;
}

.nest-provider-share__meta dt {
  color: #5a5a5a;
}

.nest-provider-share__meta dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.nest-provider-share__btn {
  border: 1px solid var(--nest-border);
  background: transparent;
  color: var(--nest-text);
  border-radius: var(--nest-radius-ctl);
  min-height: 40px;
  padding: 7px 12px;
  font-size: var(--nest-font-sm);
  cursor: pointer;
}

.nest-provider-share__btn--primary {
  background: var(--nest-accent);
  border-color: var(--nest-accent);
  color: var(--nest-on-accent);
}

.nest-provider-share__btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
