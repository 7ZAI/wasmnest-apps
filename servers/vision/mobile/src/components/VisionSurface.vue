<script setup lang="ts">
/**
 * 图像识别服务运行面（移动端）
 *
 * 配置、凭据存在性、就绪探测、页内测试识别与元数据记录。移动端没有本地视觉
 * 服务，页面常驻「本地不可用」说明；识别由本页或其他应用经跨应用调用面发起。
 */
import { computed, inject, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import {
  errorKeyOf,
  useVisionService,
  type Provider,
  type VisionSettings,
} from '../composables/useVisionService'
import { credentialKeyPersisted, cryptoInitError } from '../activation'

const NAMESPACE = 'com.wasmnest.vision'
const { t } = useI18n()
const tx = (key: string, params?: Record<string, unknown>): string =>
  t(`${NAMESPACE}.${key}`, params ?? {})

const context = inject<PluginContext>('pluginContext')
if (!context) throw new Error('pluginContext missing: vision surface requires host injection')

const service = useVisionService(context)
const {
  view,
  records,
  remoteProbe,
  saving,
  saved,
  probing,
  busy,
  error,
  readiness,
  credentialState,
  image,
  result,
} = service

const fileInput = ref<HTMLInputElement | null>(null)
const prompt = ref('')

const FALLBACK_PROVIDERS: Array<{ id: Provider; name: string; endpoint: string; model: string }> = [
  {
    id: 'qwen',
    name: '阿里云百炼 · 通义千问 VL',
    endpoint:
      'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    model: 'qwen-vl-max-latest',
  },
  {
    id: 'zhipu',
    name: '智谱 · GLM 视觉',
    endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    model: 'glm-4.6v-flash',
  },
  {
    id: 'doubao',
    name: '火山方舟 · 豆包视觉',
    endpoint: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    model: 'doubao-seed-1-6-vision-250815',
  },
  {
    id: 'hunyuan',
    name: '腾讯混元 · 视觉理解',
    endpoint: 'https://tokenhub.tencentmaas.com/v1/chat/completions',
    model: 'hy-vision-2.0-instruct',
  },
]

const form = reactive({
  enabled: false,
  provider: 'qwen' as Provider,
  endpoint: '',
  model: '',
  maxTokens: '1024',
  apiKey: '',
  clearApiKey: false,
})

const providers = computed(() =>
  view.value?.providers?.length ? view.value.providers : FALLBACK_PROVIDERS,
)

const placeholders = computed(() => {
  const preset = providers.value.find((item) => item.id === form.provider)
  return { endpoint: preset?.endpoint ?? '', model: preset?.model ?? '' }
})

const errorText = computed(() => {
  const key = errorKeyOf(error.value)
  return key ? tx(key) : null
})

const readinessKey = computed(() => {
  switch (readiness.value) {
    case 'ready':
      return 'readinessReady'
    case 'missing-credentials':
      return 'readinessMissingCredentials'
    case 'credential-unreadable':
      return 'readinessCredentialUnreadable'
    case 'not-configured':
      return 'readinessNotConfigured'
    default:
      return 'readinessNotEnabled'
  }
})

function syncForm(settings: VisionSettings | undefined): void {
  if (!settings) return
  form.enabled = settings.remote.enabled
  form.provider = settings.remote.provider
  form.endpoint = settings.remote.endpoint
  form.model = settings.remote.model
  form.maxTokens = String(settings.remote.maxTokens)
  form.apiKey = ''
  form.clearApiKey = false
}

watch(view, (next) => syncForm(next?.settings), { immediate: true })

function providerLabel(id: string): string {
  switch (id) {
    case 'zhipu':
      return tx('providerZhipu')
    case 'doubao':
      return tx('providerDoubao')
    case 'hunyuan':
      return tx('providerHunyuan')
    default:
      return tx('providerQwen')
  }
}

function onProviderChange(event: Event): void {
  const next = (event.target as HTMLSelectElement).value as Provider
  form.provider = next
  form.endpoint = ''
  form.model = ''
  form.apiKey = ''
  form.clearApiKey = false
}

function parseTokens(): number {
  const parsed = Number.parseInt(form.maxTokens.trim(), 10)
  return Number.isFinite(parsed) ? parsed : 1024
}

async function save(): Promise<void> {
  await service.save({
    enabled: form.enabled,
    provider: form.provider,
    endpoint: form.endpoint,
    model: form.model,
    maxTokens: parseTokens(),
    apiKey: form.apiKey,
    clearApiKey: form.clearApiKey,
  })
}

function openFilePicker(): void {
  fileInput.value?.click()
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) void service.pickImage(file)
  input.value = ''
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function formatTime(ms: number): string {
  if (!ms) return '—'
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

onMounted(() => {
  void service.load()
})
</script>

<template>
  <main class="vision-surface" data-testid="vision-surface">
    <header class="surface-head">
      <div>
        <h1>{{ tx('title') }}</h1>
        <p class="muted">{{ tx('subtitle') }}</p>
      </div>
      <span class="badge" :class="readiness === 'ready' && 'badge-ok'">
        {{ tx(readinessKey) }}
      </span>
    </header>

    <p v-if="errorText" class="alert" data-testid="vision-error">{{ errorText }}</p>
    <p v-else-if="saved" class="ok">{{ tx('saved') }}</p>
    <p v-if="cryptoInitError" class="alert">{{ tx('errorInternal') }}</p>
    <p v-else-if="!credentialKeyPersisted" class="muted small">
      {{ tx('credentialKeySessionOnly') }}
    </p>

    <section class="card">
      <h2>{{ tx('localUnavailableTitle') }}</h2>
      <p class="muted">{{ tx('localUnavailableBody') }}</p>
    </section>

    <section class="card">
      <div class="head">
        <h2>{{ tx('remote') }}</h2>
        <span class="badge" :class="readiness === 'ready' ? 'badge-ok' : 'badge-muted'">
          {{ tx(readinessKey) }}
        </span>
      </div>
      <p class="muted">{{ tx('remoteHint') }}</p>

      <label class="switch-row">
        <input v-model="form.enabled" class="switch" type="checkbox" />
        <span>{{ tx('enabled') }}</span>
      </label>

      <label class="field">
        <span class="label">{{ tx('provider') }}</span>
        <select class="input" :value="form.provider" @change="onProviderChange">
          <option v-for="item in providers" :key="item.id" :value="item.id">
            {{ providerLabel(item.id) }}
          </option>
        </select>
      </label>

      <label class="field">
        <span class="label">{{ tx('endpoint') }}</span>
        <input
          v-model="form.endpoint"
          class="input"
          type="url"
          inputmode="url"
          :placeholder="placeholders.endpoint"
        />
        <span class="muted small">{{ tx('endpointHint') }}</span>
      </label>

      <label class="field">
        <span class="label">{{ tx('remoteModel') }}</span>
        <input v-model="form.model" class="input" type="text" :placeholder="placeholders.model" />
        <span class="muted small">{{ tx('remoteModelHint') }}</span>
      </label>

      <label class="field">
        <span class="label">{{ tx('maxTokens') }}</span>
        <input v-model="form.maxTokens" class="input" type="text" inputmode="numeric" />
        <span class="muted small">{{ tx('maxTokensHint') }}</span>
      </label>

      <label class="field">
        <span class="label">{{ tx('apiKey') }}</span>
        <input
          v-model="form.apiKey"
          class="input"
          type="password"
          autocomplete="off"
          :placeholder="credentialState === 'set' ? tx('apiKeySet') : tx('apiKeyHint')"
          :disabled="form.clearApiKey"
          data-testid="vision-api-key"
        />
      </label>
      <label v-if="credentialState === 'set'" class="switch-row">
        <input v-model="form.clearApiKey" class="switch" type="checkbox" />
        <span class="muted small">{{ tx('apiKeyClear') }}</span>
      </label>
      <p v-if="credentialState === 'unreadable'" class="alert">
        {{ tx('readinessCredentialUnreadable') }}
      </p>

      <div class="actions">
        <button class="btn btn-primary" :disabled="saving" data-testid="vision-save" @click="save">
          {{ saving ? tx('saving') : tx('save') }}
        </button>
        <button class="btn" :disabled="probing" @click="service.probe()">
          {{ probing ? tx('probing') : tx('probe') }}
        </button>
      </div>
      <p v-if="remoteProbe?.model" class="muted small">
        {{ remoteProbe.model }} · {{ remoteProbe.endpoint }}
      </p>
    </section>

    <section class="card">
      <h2>{{ tx('testTitle') }}</h2>
      <p class="muted">{{ tx('testHint') }}</p>

      <div class="drop">
        <img v-if="image" class="preview" :src="image.dataUrl" :alt="image.name" />
        <span v-else class="muted">{{ tx('noImage') }}</span>
        <div class="actions">
          <button class="btn" @click="openFilePicker">
            {{ image ? tx('changeImage') : tx('pickImage') }}
          </button>
          <button v-if="image" class="btn" @click="service.clearImage()">
            {{ tx('clearImage') }}
          </button>
        </div>
        <span class="muted small">{{ tx('imageHint') }}</span>
        <span v-if="image" class="muted small">
          {{ image.name }} · {{ formatBytes(image.bytes) }}
        </span>
        <input
          ref="fileInput"
          class="hidden"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
          @change="onFileChange"
        />
      </div>

      <label class="field">
        <span class="label">{{ tx('prompt') }}</span>
        <textarea
          v-model="prompt"
          class="input textarea"
          rows="3"
          :placeholder="tx('promptPlaceholder')"
        ></textarea>
        <span class="muted small">{{ tx('promptHint') }}</span>
      </label>

      <div class="actions">
        <button
          class="btn btn-primary"
          :disabled="busy || !image"
          data-testid="vision-recognize"
          @click="service.recognize(prompt)"
        >
          {{ busy ? tx('recognizing') : tx('recognize') }}
        </button>
      </div>

      <h3 class="subtitle">{{ tx('result') }}</h3>
      <p v-if="result" class="muted small">
        {{
          tx('resultMeta', {
            channel: 'remote',
            provider: providerLabel(form.provider),
            model: result.model,
            elapsed: result.elapsedMs,
            size: formatBytes(result.imageBytes),
          })
        }}
      </p>
      <pre v-if="result" class="result" data-testid="vision-result">{{ result.text }}</pre>
      <p v-else class="muted">{{ tx('resultEmpty') }}</p>
    </section>

    <section class="card">
      <h2>{{ tx('records') }}</h2>
      <p class="muted small">{{ tx('recordsHint') }}</p>
      <p v-if="records.length === 0" class="muted">{{ tx('recordsEmpty') }}</p>
      <ul v-else class="records">
        <li v-for="record in records" :key="record.id" class="record">
          <div class="record-head">
            <span>{{ formatTime(record.createdAt) }}</span>
            <span class="badge" :class="record.errorKind ? 'badge-bad' : 'badge-muted'">
              {{ record.errorKind ?? record.channel }}
            </span>
          </div>
          <div class="muted small">
            {{ record.provider ? providerLabel(record.provider) : '—' }} ·
            {{ record.modelId }}
          </div>
          <div class="muted small">
            {{ formatBytes(record.imageBytes) }} · {{ record.textChars }} 字符 ·
            {{ record.elapsedMs ? `${record.elapsedMs} ms` : '—' }}
          </div>
        </li>
      </ul>
    </section>
  </main>
</template>

<style scoped>
.vision-surface {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 14px 28px;
  color: var(--text-primary, #1f2328);
  background: var(--bg-page, #f6f7f9);
  min-height: 100%;
  font-size: calc(13px * var(--ui-scale, 1));
  line-height: 1.55;
  overflow-y: auto;
}

.surface-head,
.head,
.record-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

h1 {
  font-size: calc(18px * var(--ui-scale, 1));
  font-weight: 650;
}

h2 {
  font-size: calc(14px * var(--ui-scale, 1));
  font-weight: 650;
}

h3 {
  font-size: calc(13px * var(--ui-scale, 1));
  font-weight: 600;
}

.muted {
  color: var(--text-secondary, #6b7280);
}

.small {
  font-size: calc(11.5px * var(--ui-scale, 1));
}

.ok {
  color: var(--color-success-ink, #17803d);
  font-size: calc(12px * var(--ui-scale, 1));
}

.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: var(--radius-card, 12px);
  background: var(--bg-card, #fff);
}

.badge {
  flex: none;
  padding: 2px 8px;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 999px;
  font-size: calc(11px * var(--ui-scale, 1));
  color: var(--text-secondary, #6b7280);
}

.badge-ok {
  color: var(--color-success-ink, #17803d);
  border-color: color-mix(in srgb, var(--color-success-ink, #17803d) 40%, var(--border, #e5e7eb));
}

.badge-muted {
  color: var(--text-secondary, #6b7280);
}

.badge-bad {
  color: var(--color-danger-ink, #b42318);
  border-color: color-mix(in srgb, var(--color-danger-ink, #b42318) 40%, var(--border, #e5e7eb));
}

.alert {
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--color-danger-ink, #b42318) 40%, var(--border, #e5e7eb));
  border-radius: var(--radius-button, 8px);
  color: var(--color-danger-ink, #b42318);
  background: color-mix(in srgb, var(--color-danger-ink, #b42318) 8%, var(--bg-card, #fff));
  font-size: calc(12px * var(--ui-scale, 1));
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.label {
  font-size: calc(12px * var(--ui-scale, 1));
  color: var(--text-secondary, #6b7280);
}

.input {
  width: 100%;
  min-height: 38px;
  padding: 7px 10px;
  border: 1px solid var(--border-input, #d1d5db);
  border-radius: var(--radius-button, 8px);
  background: var(--bg-input, #fff);
  color: var(--text-primary, #1f2328);
  font: inherit;
  font-size: calc(13px * var(--ui-scale, 1));
}

.textarea {
  min-height: 72px;
  resize: vertical;
}

.switch-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.switch {
  width: 18px;
  height: 18px;
  accent-color: var(--color-primary, #3b82f6);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.btn {
  min-height: 34px;
  padding: 6px 12px;
  border: 1px solid var(--border-strong, #d1d5db);
  border-radius: var(--radius-button, 8px);
  background: var(--bg-card, #fff);
  color: var(--text-primary, #1f2328);
  font: inherit;
  font-size: calc(12px * var(--ui-scale, 1));
}

.btn:disabled {
  opacity: 0.55;
}

.btn-primary {
  border-color: var(--color-primary, #3b82f6);
  background: var(--color-primary, #3b82f6);
  color: var(--color-primary-contrast, #fff);
  font-weight: 600;
}

.drop {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 12px;
  border: 1px dashed var(--border-strong, #d1d5db);
  border-radius: var(--radius-card, 12px);
  background: var(--bg-page, #f6f7f9);
}

.preview {
  max-width: 100%;
  max-height: 220px;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: var(--radius-button, 8px);
  object-fit: contain;
}

.hidden {
  display: none;
}

.subtitle {
  margin-top: 4px;
}

.result {
  white-space: pre-wrap;
  word-break: break-word;
  min-height: 54px;
  margin: 0;
  padding: 10px 12px;
  border: 1px dashed var(--border-strong, #d1d5db);
  border-radius: var(--radius-button, 8px);
  background: var(--bg-page, #f6f7f9);
  font: inherit;
  font-size: calc(12.5px * var(--ui-scale, 1));
}

.records {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.record {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: var(--radius-button, 8px);
  background: var(--bg-page, #f6f7f9);
}
</style>
