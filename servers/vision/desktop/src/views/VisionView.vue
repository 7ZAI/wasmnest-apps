<script setup lang="ts">
/**
 * 桌面图像识别服务页：通道配置、供应商预设、探测、页内测试识别与元数据记录。
 *
 * 页面不直接发网络请求：图片读取后交给 Rust 命令面，识别结果只在本页展示。
 */
import { computed, inject, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AppMountEnv } from '../entry'
import { useVisionService } from '../composables/useVisionService'
import {
  MAX_MAX_TOKENS,
  MIN_MAX_TOKENS,
  PROVIDER_PRESETS,
  type Provider,
} from '../composables/settingsForm'

const env = inject<AppMountEnv>('visionEnv')
if (!env) throw new Error('visionEnv missing: mountApp must provide it')
const { t } = useI18n()
const svc = useVisionService(env)
const fileInput = ref<HTMLInputElement | null>(null)
const dragging = ref(false)

const providerOptions = computed(() => {
  const fromBackend = svc.providers.value
  if (fromBackend.length > 0) return fromBackend
  return PROVIDER_PRESETS.map((preset) => ({
    id: preset.id,
    name: preset.name,
    endpoint: preset.endpoint,
    model: preset.model,
  }))
})

const placeholders = computed(() => svc.placeholders())

const formErrorKey = computed(() => {
  switch (svc.formError.value) {
    case 'endpointRequired':
      return 'formEndpointRequired'
    case 'endpointSchemeInvalid':
      return 'formEndpointSchemeInvalid'
    case 'modelRequired':
      return 'formModelRequired'
    case 'maxTokensInvalid':
      return 'formMaxTokensInvalid'
    case 'apiKeyRequired':
      return 'formApiKeyRequired'
    default:
      return null
  }
})

const localBadge = computed(() => {
  const probe = svc.localProbe.value
  return probe?.available ? 'localReady' : 'localNotReady'
})

const remoteBadge = computed(() => {
  const readiness = svc.remoteProbe.value?.readiness ?? 'not-enabled'
  switch (readiness) {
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

const remoteBadgeOk = computed(() => svc.remoteProbe.value?.readiness === 'ready')

function providerLabel(id: string): string {
  switch (id) {
    case 'zhipu':
      return t('providerZhipu')
    case 'doubao':
      return t('providerDoubao')
    case 'hunyuan':
      return t('providerHunyuan')
    case 'local':
      return t('local')
    default:
      return t('providerQwen')
  }
}

function onProviderChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as Provider
  svc.selectProvider(value)
}

function openFilePicker(): void {
  fileInput.value?.click()
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) void svc.pickImage(file)
  input.value = ''
}

function onDrop(event: DragEvent): void {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) void svc.pickImage(file)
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
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

onMounted(() => {
  void svc.load()
})
</script>

<template>
  <main class="vision-page" data-testid="vision-page">
    <div class="vision-wrap">
      <header class="vision-header">
        <div>
          <h1>{{ t('title') }}</h1>
          <p class="vision-muted">{{ t('subtitle') }}</p>
        </div>
        <button class="vision-btn" :disabled="svc.loading.value" @click="svc.load()">
          {{ t('refresh') }}
        </button>
      </header>

      <p v-if="svc.errorKey.value" class="vision-alert" data-testid="vision-error">
        {{ t(svc.errorKey.value) }}
      </p>
      <p v-else-if="svc.saved.value" class="vision-ok" data-testid="vision-saved">
        {{ t('saved') }}
      </p>
      <p v-if="formErrorKey" class="vision-alert">{{ t(formErrorKey) }}</p>

      <section class="vision-card">
        <h2>{{ t('mode') }}</h2>
        <p class="vision-muted mb-2">{{ t('modeHint') }}</p>
        <div class="vision-radio-row">
          <label class="vision-choice">
            <input v-model="svc.form.mode" type="radio" value="auto" />
            <span>{{ t('modeAuto') }}</span>
          </label>
          <label class="vision-choice">
            <input v-model="svc.form.mode" type="radio" value="local-only" />
            <span>{{ t('modeLocal') }}</span>
          </label>
          <label class="vision-choice">
            <input v-model="svc.form.mode" type="radio" value="remote-only" />
            <span>{{ t('modeRemote') }}</span>
          </label>
        </div>
      </section>

      <section class="vision-card" data-testid="vision-local-card">
        <div class="vision-section-head">
          <div>
            <h2>{{ t('local') }}</h2>
            <p class="vision-muted">{{ t('localHint') }}</p>
          </div>
          <span class="vision-badge" :class="svc.localProbe.value?.available && 'vision-badge-ok'">
            {{ t(localBadge) }}
          </span>
        </div>
        <label class="vision-switch-row mt-2">
          <input v-model="svc.form.localEnabled" class="vision-switch" type="checkbox" />
          <span>{{ t('enabled') }}</span>
        </label>
        <div class="vision-grid mt-2">
          <label class="vision-field">
            <span class="vision-label">{{ t('localEndpoint') }}</span>
            <input
              v-model="svc.form.localEndpoint"
              class="vision-input"
              type="url"
              inputmode="url"
              :placeholder="'http://127.0.0.1:11434/api/chat'"
            />
            <span class="vision-muted">{{ t('localEndpointHint') }}</span>
          </label>
          <label class="vision-field">
            <span class="vision-label">{{ t('localModel') }}</span>
            <input
              v-model="svc.form.localModel"
              class="vision-input"
              type="text"
              placeholder="qwen2.5vl:7b"
            />
            <span class="vision-muted">{{ t('localModelHint') }}</span>
          </label>
        </div>
        <label class="vision-field mt-2">
          <span class="vision-label">{{ t('localKey') }}</span>
          <input
            v-model="svc.form.localApiKey"
            class="vision-input"
            type="password"
            autocomplete="off"
            :placeholder="svc.hasLocalKey.value ? t('localKeySet') : t('localKeyHint')"
            :disabled="svc.form.clearLocalKey"
          />
        </label>
        <label v-if="svc.hasLocalKey.value" class="vision-switch-row mt-1">
          <input v-model="svc.form.clearLocalKey" class="vision-switch" type="checkbox" />
          <span class="vision-muted">{{ t('localKeyClear') }}</span>
        </label>
      </section>

      <section class="vision-card" data-testid="vision-remote-card">
        <div class="vision-section-head">
          <div>
            <h2>{{ t('remote') }}</h2>
            <p class="vision-muted">{{ t('remoteHint') }}</p>
          </div>
          <span
            class="vision-badge"
            :class="remoteBadgeOk ? 'vision-badge-ok' : 'vision-badge-muted'"
            data-testid="vision-readiness"
          >
            {{ t(remoteBadge) }}
          </span>
        </div>
        <label class="vision-switch-row mt-2">
          <input v-model="svc.form.remoteEnabled" class="vision-switch" type="checkbox" />
          <span>{{ t('enabled') }}</span>
        </label>
        <div class="vision-grid mt-2">
          <label class="vision-field">
            <span class="vision-label">{{ t('provider') }}</span>
            <select
              class="vision-input"
              :value="svc.form.provider"
              data-testid="vision-provider"
              @change="onProviderChange"
            >
              <option v-for="item in providerOptions" :key="item.id" :value="item.id">
                {{ providerLabel(item.id) }}
              </option>
            </select>
          </label>
          <label class="vision-field">
            <span class="vision-label">{{ t('maxTokens') }}</span>
            <input
              v-model="svc.form.maxTokens"
              class="vision-input"
              type="text"
              inputmode="numeric"
              pattern="[0-9]*"
              :placeholder="String(MIN_MAX_TOKENS)"
            />
            <span class="vision-muted">{{ t('maxTokensHint') }}</span>
          </label>
        </div>
        <div class="vision-grid mt-2">
          <label class="vision-field">
            <span class="vision-label">{{ t('endpoint') }}</span>
            <input
              v-model="svc.form.endpoint"
              class="vision-input"
              type="url"
              inputmode="url"
              :placeholder="placeholders.endpoint"
            />
            <span class="vision-muted">{{ t('endpointHint') }}</span>
          </label>
          <label class="vision-field">
            <span class="vision-label">{{ t('remoteModel') }}</span>
            <input
              v-model="svc.form.remoteModel"
              class="vision-input"
              type="text"
              :placeholder="placeholders.model"
            />
            <span class="vision-muted">{{ t('remoteModelHint') }}</span>
          </label>
        </div>
        <label class="vision-field mt-2">
          <span class="vision-label">{{ t('apiKey') }}</span>
          <input
            v-model="svc.form.apiKey"
            class="vision-input"
            type="password"
            autocomplete="off"
            :placeholder="svc.hasRemoteKey.value ? t('apiKeySet') : t('apiKeyHint')"
            :disabled="svc.form.clearApiKey"
            data-testid="vision-api-key"
          />
        </label>
        <label v-if="svc.hasRemoteKey.value" class="vision-switch-row mt-1">
          <input v-model="svc.form.clearApiKey" class="vision-switch" type="checkbox" />
          <span class="vision-muted">{{ t('apiKeyClear') }}</span>
        </label>
        <p v-if="Number(svc.form.maxTokens) > MAX_MAX_TOKENS" class="vision-muted mt-1">
          {{ t('maxTokensHint') }}
        </p>
      </section>

      <div class="vision-actions">
        <button
          class="vision-btn vision-btn-primary"
          :disabled="svc.saving.value"
          data-testid="vision-save"
          @click="svc.save()"
        >
          {{ svc.saving.value ? t('saving') : t('save') }}
        </button>
        <button class="vision-btn" :disabled="svc.probing.value" @click="svc.probe()">
          {{ svc.probing.value ? t('probing') : t('probe') }}
        </button>
      </div>

      <section class="vision-card" data-testid="vision-test-card">
        <h2>{{ t('testTitle') }}</h2>
        <p class="vision-muted">{{ t('testHint') }}</p>
        <div
          class="vision-drop mt-2"
          :class="dragging && 'vision-drop-active'"
          @dragover.prevent="dragging = true"
          @dragleave.prevent="dragging = false"
          @drop.prevent="onDrop"
        >
          <img
            v-if="svc.image.value"
            class="vision-preview"
            :src="svc.image.value.dataUrl"
            :alt="svc.image.value.name"
          />
          <div v-else class="vision-muted">{{ t('noImage') }}</div>
          <div class="vision-actions">
            <button class="vision-btn" @click="openFilePicker">
              {{ svc.image.value ? t('changeImage') : t('pickImage') }}
            </button>
            <button v-if="svc.image.value" class="vision-btn" @click="svc.clearImage()">
              {{ t('clearImage') }}
            </button>
          </div>
          <p class="vision-muted">{{ t('imageHint') }}</p>
          <p v-if="svc.image.value" class="vision-muted">
            {{ svc.image.value.name }} · {{ formatBytes(svc.image.value.bytes) }}
          </p>
          <input
            ref="fileInput"
            class="vision-hidden"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            @change="onFileChange"
          />
        </div>

        <label class="vision-field mt-2">
          <span class="vision-label">{{ t('prompt') }}</span>
          <textarea
            v-model="svc.prompt.value"
            class="vision-input vision-textarea"
            rows="3"
            :placeholder="t('promptPlaceholder')"
          ></textarea>
          <span class="vision-muted">{{ t('promptHint') }}</span>
        </label>

        <div class="vision-actions mt-2">
          <button
            class="vision-btn vision-btn-primary"
            :disabled="svc.busy.value || !svc.image.value"
            data-testid="vision-recognize"
            @click="svc.recognize()"
          >
            {{ svc.busy.value ? t('recognizing') : t('recognize') }}
          </button>
        </div>

        <h3 class="vision-subtitle mt-2">{{ t('result') }}</h3>
        <p v-if="svc.result.value" class="vision-muted">
          {{
            t('resultMeta', {
              channel: svc.result.value.channel,
              provider: providerLabel(svc.result.value.provider),
              model: svc.result.value.model,
              elapsed: svc.result.value.elapsedMs,
              size: formatBytes(svc.result.value.imageBytes),
            })
          }}
        </p>
        <pre v-if="svc.result.value" class="vision-result" data-testid="vision-result">{{
          svc.result.value.text
        }}</pre>
        <p v-else class="vision-muted">{{ t('resultEmpty') }}</p>
      </section>

      <section class="vision-card">
        <h2>{{ t('records') }}</h2>
        <p class="vision-muted">{{ t('recordsHint') }}</p>
        <p v-if="svc.records.value.length === 0" class="vision-muted mt-2">
          {{ t('recordsEmpty') }}
        </p>
        <div v-else class="vision-records-wrap mt-2">
          <table class="vision-records">
            <thead>
              <tr>
                <th>{{ t('recordTime') }}</th>
                <th>{{ t('recordChannel') }}</th>
                <th>{{ t('recordProvider') }}</th>
                <th>{{ t('recordModel') }}</th>
                <th>{{ t('recordImage') }}</th>
                <th>{{ t('recordChars') }}</th>
                <th>{{ t('recordElapsed') }}</th>
                <th>{{ t('recordError') }}</th>
                <th>{{ t('recordCaller') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="record in svc.records.value" :key="record.id">
                <td>{{ formatTime(record.createdAt) }}</td>
                <td>{{ record.channel }}</td>
                <td>{{ record.provider ? providerLabel(record.provider) : '—' }}</td>
                <td class="vision-record-model">{{ record.modelId }}</td>
                <td>{{ formatBytes(record.imageBytes) }}</td>
                <td>{{ record.textChars }}</td>
                <td>{{ record.elapsedMs ? `${record.elapsedMs} ms` : '—' }}</td>
                <td :class="record.errorKind && 'vision-record-error'">
                  {{ record.errorKind ?? '—' }}
                </td>
                <td>{{ record.callerTag ?? '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </main>
</template>
