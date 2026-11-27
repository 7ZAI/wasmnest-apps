<template>
  <button
    v-if="ready && enabled"
    type="button"
    class="voice-input-btn"
    :class="{
      'is-recording': voice.phase.value === 'recording',
      'is-busy': voice.phase.value === 'transcribing' || voice.phase.value === 'starting',
    }"
    :disabled="props.disabled || voice.phase.value === 'transcribing' || voice.phase.value === 'starting'"
    :title="buttonTitle"
    :aria-label="buttonTitle"
    :aria-pressed="voice.phase.value === 'recording'"
    data-testid="terminal-voice-input"
    @click="onClick"
  >
    <span
      v-if="voice.phase.value === 'transcribing' || voice.phase.value === 'starting'"
      class="voice-spinner"
      aria-hidden="true"
    />
    <svg
      v-else
      class="voice-mic-icon"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="1.7"
        d="M12 15a3 3 0 003-3V6a3 3 0 10-6 0v6a3 3 0 003 3zM19 11a7 7 0 01-14 0M12 18v3m-3 0h6"
      />
    </svg>
    <span v-if="voice.phase.value === 'recording'" class="voice-elapsed">
      {{ voice.elapsedSeconds.value }}s
    </span>
  </button>
</template>

<script setup lang="ts">
/**
 * 终端状态栏语音输入按钮（桌面）
 *
 * 只在设置开关开启且完成读取后出现；录音 / 识别中通过按钮状态与 title 回告，
 * 识别成功把文本交给父组件写入终端。错误统一 toast，不把技术详情塞进状态栏。
 */
import { computed, inject, onMounted } from 'vue'

import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { toast } from 'vue-sonner'
import { useVoiceInput } from '@/composables/useVoiceInput'
import {
  loadVoiceInputSettings,
  useVoiceInputSettings,
} from '@/composables/useVoiceInputSettings'
import type { AppMountEnv } from '@/entry'

const props = withDefaults(
  defineProps<{
    /** 当前终端会话（识别出的文本写入同一条 PTY） */
    sessionId: string
    /** 会话没有 PTY 时禁用（已停止 / 错误态） */
    disabled?: boolean
  }>(),
  { disabled: false },
)

const emit = defineEmits<{
  /** 识别文本 + 录音所属会话（切换运行后仍写回原 PTY） */
  text: [text: string, sessionId: string]
}>()

const env = inject<AppMountEnv | null>('appEnv', null)
const context = inject<PluginContext | null>('pluginContext', null)
// 不用 useI18n()：本组件也会在未安装 i18n 插件的宿主测试 / 预览树中出现
const t = (key: string, params?: Record<string, unknown>) =>
  context?.i18n.t(key, params) ?? key
const settings = useVoiceInputSettings()

const ready = settings.ready
const enabled = settings.enabled

const fallbackEnv = {
  appInvoke: async (): Promise<never> => {
    throw new Error('voice-unavailable: host environment missing')
  },
}

const voice = useVoiceInput({
  env: env ?? fallbackEnv,
  onText: (text) => emit('text', text, props.sessionId),
  onError: (message) => toast.error(localizeError(message)),
})

const buttonTitle = computed(() => {
  switch (voice.phase.value) {
    case 'recording':
      return t('session.terminal.voiceRecording')
    case 'starting':
      return t('session.terminal.voicePreparing')
    case 'transcribing':
      return t('session.terminal.voiceTranscribing')
    default:
      return t('session.terminal.voiceInput')
  }
})

function localizeError(raw: string): string {
  if (raw.includes('voice-capture')) return t('voice.error.captureFailed')
  if (raw.includes('voice-service-not-ready')) return t('voice.error.notReady')
  if (raw.includes('voice-service-unavailable')) return t('voice.error.serviceUnavailable')
  if (raw.includes('voice-empty-audio') || raw.includes('voice-empty-result')) {
    return t('voice.error.emptyAudio')
  }
  if (raw.includes('voice-audio-truncated') || raw.includes('voice-too-long')) {
    return t('voice.error.tooLong')
  }
  return t('voice.error.failed', { message: raw })
}

function onClick(): void {
  void voice.toggle()
}

onMounted(() => {
  void loadVoiceInputSettings(env)
})
</script>

<style scoped>
.voice-input-btn {
  height: 20px;
  min-width: 20px;
  padding: 0 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
}

.voice-input-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.voice-input-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

.voice-input-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.voice-mic-icon {
  width: 13px;
  height: 13px;
}

.voice-input-btn.is-recording {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
}

.voice-input-btn.is-recording .voice-mic-icon {
  animation: voice-pulse 1.4s ease-in-out infinite;
}

.voice-elapsed {
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  white-space: nowrap;
}

.voice-spinner {
  width: 11px;
  height: 11px;
  border: 1.5px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: voice-spin 0.8s linear infinite;
}

@keyframes voice-spin {
  to {
    transform: rotate(1turn);
  }
}

@keyframes voice-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.45;
  }
}

@media (prefers-reduced-motion: reduce) {
  .voice-input-btn.is-recording .voice-mic-icon,
  .voice-spinner {
    animation-duration: 3s;
  }
}
</style>