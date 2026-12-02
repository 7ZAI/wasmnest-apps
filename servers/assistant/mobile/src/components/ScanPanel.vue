<script setup lang="ts">
/**
 * 扫码导入桌面 Nest 供应商配置
 *
 * 只保留本应用的载荷解析与文案注入；相机、解码与面板无障碍行为全部来自共享
 * 扫码模块。只认 `wasmnest://assistant-provider/` 载荷，其它二维码继续扫描。
 */
import { computed } from 'vue'
import ScanPanel from '@qr-scanner/ScanPanel.vue'
import type { ScanPanelCopy, ScanValidation } from '@qr-scanner/scanPanelTypes'
import { parseProviderShare, type AssistantProviderShare } from '@nest-shared/provider-share'

type Translate = (key: string, params?: Record<string, unknown>) => string

const props = defineProps<{
  t: Translate
}>()
const emit = defineEmits<{
  (e: 'share', share: AssistantProviderShare): void
  (e: 'close'): void
}>()

const copy = computed<ScanPanelCopy>(() => ({
  title: props.t('assistant.settings.importScanTitle'),
  close: props.t('assistant.settings.importScanClose'),
  retry: props.t('assistant.settings.importScanRetry'),
  permission: props.t('assistant.settings.importScanPermission'),
  failed: props.t('assistant.settings.importScanFailed'),
  hint: props.t('assistant.settings.importScanHint'),
  hintSlow: props.t('assistant.settings.importScanHintSlow'),
  invalid: props.t('assistant.settings.importScanInvalid'),
  version: props.t('assistant.settings.importScanVersion'),
}))

function validate(text: string): ScanValidation {
  const result = parseProviderShare(text)
  if (result.ok) return 'ok'
  return result.reason === 'not-assistant-share' ? 'not-target' : result.reason
}

function onDecoded(text: string): void {
  const result = parseProviderShare(text)
  if (result.ok) emit('share', result.share)
}

function onClose(): void {
  emit('close')
}
</script>

<template>
  <ScanPanel
    :copy="copy"
    test-id="nest-provider-scan"
    :validate="validate"
    @decoded="onDecoded"
    @close="onClose"
  />
</template>
