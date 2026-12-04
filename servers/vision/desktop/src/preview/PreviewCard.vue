<script setup lang="ts">
import { inject, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AppPreviewEnv } from '../entry'
import type { VisionSettings } from '../composables/settingsForm'

const env = inject<AppPreviewEnv>('visionPreviewEnv')
if (!env) throw new Error('visionPreviewEnv missing: mountPreview must provide it')
const { t } = useI18n()
const settings = ref<VisionSettings | null>(null)

function providerLabel(provider?: string): string {
  switch (provider) {
    case 'zhipu':
      return t('providerZhipu')
    case 'doubao':
      return t('providerDoubao')
    case 'hunyuan':
      return t('providerHunyuan')
    default:
      return t('providerQwen')
  }
}

function modeLabel(mode: string): string {
  switch (mode) {
    case 'local-only':
      return t('modeLocal')
    case 'remote-only':
      return t('modeRemote')
    default:
      return t('modeAuto')
  }
}

onMounted(async () => {
  try {
    const stored = await env.appStorageGet<VisionSettings>('vision.settings')
    settings.value = stored ?? null
  } catch {
    settings.value = null
  }
})
</script>

<template>
  <article class="vision-card m-3" data-testid="vision-preview">
    <h2>{{ t('previewTitle') }}</h2>
    <p class="vision-muted mt-1">{{ modeLabel(settings?.mode ?? 'auto') }}</p>
    <p class="vision-muted">
      {{ t('previewProvider') }}: {{ providerLabel(settings?.remote.provider) }}
    </p>
    <p class="vision-muted">
      {{ t('previewModel') }}:
      {{ settings?.remote.model || settings?.local.model || t('previewNoModel') }}
    </p>
  </article>
</template>
