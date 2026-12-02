<script setup lang="ts">
/**
 * 扫码导入桌面语音配置
 *
 * 只保留本应用的载荷解析与文案注入；相机、解码与面板无障碍行为全部来自共享
 * 扫码模块。只认 `wasmnest://speech-remote/` 载荷，其它二维码继续扫描。
 */
import { computed } from 'vue'
import ScanPanel from '@qr-scanner/ScanPanel.vue'
import type { ScanPanelCopy, ScanValidation } from '@qr-scanner/scanPanelTypes'
import { parseSpeechShare, type SpeechRemoteShare } from '../utils/speechShare'

type Translate = (key: string, params?: Record<string, unknown>) => string

const props = defineProps<{
  t: Translate
}>()
const emit = defineEmits<{
  (e: 'share', share: SpeechRemoteShare): void
  (e: 'close'): void
}>()

const copy = computed<ScanPanelCopy>(() => ({
  title: props.t('import.scanTitle'),
  close: props.t('import.scanClose'),
  retry: props.t('import.scanRetry'),
  permission: props.t('import.scanPermission'),
  failed: props.t('import.scanFailed'),
  hint: props.t('import.scanHint'),
  hintSlow: props.t('import.scanHintSlow'),
  invalid: props.t('import.scanInvalid'),
  version: props.t('import.scanVersion'),
}))

function validate(text: string): ScanValidation {
  const result = parseSpeechShare(text)
  if (result.ok) return 'ok'
  return result.reason === 'not-speech-share' ? 'not-target' : result.reason
}

function onDecoded(text: string): void {
  const result = parseSpeechShare(text)
  if (result.ok) emit('share', result.share)
}

function onClose(): void {
  emit('close')
}
</script>

<template>
  <ScanPanel
    :copy="copy"
    test-id="mobile-speech-scan"
    :validate="validate"
    @decoded="onDecoded"
    @close="onClose"
  />
</template>
