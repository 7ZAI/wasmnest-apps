<template>
  <div class="voice-input">
    <button
      v-if="ready && enabled"
      ref="triggerRef"
      type="button"
      class="voice-input-btn"
      :class="{
        'is-recording': voice.phase.value === 'recording',
        'is-busy': voice.phase.value === 'transcribing' || voice.phase.value === 'starting',
      }"
      :disabled="
        props.disabled || voice.phase.value === 'transcribing' || voice.phase.value === 'starting'
      "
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

    <!--
      录音中的实时文本浮层：只展示、不写入执行面。已定稿段正常显示，未定稿尾串
      弱化（下一次结果帧可能整体替换）。停止后由草稿确认弹窗接管。
    -->
    <div
      v-if="liveTranscriptVisible"
      class="voice-live"
      role="status"
      aria-live="polite"
      data-testid="voice-live-transcript"
    >
      <span class="voice-live-label">{{ t('session.terminal.voiceLive') }}</span>
      <span class="voice-live-text">
        <span data-testid="voice-live-committed">{{ voice.committedText.value }}</span>
        <span
          v-if="voice.tentativeText.value"
          class="voice-live-tentative"
          data-testid="voice-live-tentative"
          >{{ voice.tentativeText.value }}</span
        >
      </span>
    </div>

    <PluginModal
      v-model="draftModalVisible"
      :title="t('session.terminal.voiceDraftTitle')"
      size="md"
      @close="onDraftClosed"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-draft-title"
        data-testid="voice-draft-dialog"
      >
        <h1 id="voice-draft-title" class="sr-only">
          {{ t('session.terminal.voiceDraftTitle') }}
        </h1>
        <p class="voice-draft-hint">
          {{
            voice.draft.value?.failed
              ? t('session.terminal.voiceDraftFailed')
              : t('session.terminal.voiceDraftHint')
          }}
        </p>
        <p v-if="draftKindMessage" class="voice-draft-alert" role="alert">
          {{ draftKindMessage }}
        </p>
        <p
          v-if="voice.draftConflict.value"
          class="voice-draft-alert"
          role="alert"
          data-testid="voice-draft-conflict"
        >
          {{ t('voice.draftConflict') }}
        </p>
        <div class="voice-draft-text" data-testid="voice-draft-text">
          <span>{{ voice.draft.value?.committed }}</span>
          <span v-if="voice.draft.value?.tentative" class="voice-draft-tentative">{{
            voice.draft.value?.tentative
          }}</span>
        </div>
        <p
          v-if="voice.draft.value?.failed && !voice.view.value?.retryable"
          class="voice-draft-hint"
        >
          {{ t('voice.replayUnavailable') }}
        </p>
      </div>
      <template #footer>
        <div class="voice-draft-actions">
          <button
            v-if="voice.draft.value?.failed && voice.view.value?.retryable"
            type="button"
            class="voice-draft-btn"
            data-testid="voice-draft-retry"
            @click="voice.retry"
          >
            {{ t('voice.retryRecognition') }}
          </button>
          <button
            type="button"
            class="voice-draft-btn"
            data-testid="voice-draft-discard"
            @click="voice.discardDraft"
          >
            {{ t('session.terminal.voiceDraftDiscard') }}
          </button>
          <button
            ref="insertRef"
            v-if="!voice.draftConflict.value"
            type="button"
            class="voice-draft-btn voice-draft-btn-primary"
            data-testid="voice-draft-insert"
            @click="voice.confirmDraft"
          >
            {{ t('session.terminal.voiceDraftInsert') }}
          </button>
        </div>
      </template>
    </PluginModal>
  </div>
</template>

<script setup lang="ts">
/**
 * 终端状态栏语音输入按钮（桌面）
 *
 * 录音中在按钮旁展示实时文本；停止后弹出草稿确认浮层，只有用户点「插入」才把
 * 文本交给父组件写入终端输入行（不自动回车、不自动发送）。错误统一 toast。
 */
import { computed, inject, nextTick, onMounted, ref, watch } from 'vue'

import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { toast } from 'vue-sonner'
import PluginModal from '@/components/PluginModal.vue'
import { useVoiceInput } from '@/composables/useVoiceInput'
import { loadVoiceInputSettings, useVoiceInputSettings } from '@/composables/useVoiceInputSettings'
import type { AppMountEnv } from '@/entry'

const props = withDefaults(
  defineProps<{
    /** 当前终端会话（识别出的文本写入同一条 PTY） */
    sessionId: string
    /** 会话没有 PTY 时禁用（已停止 / 错误态） */
    disabled?: boolean
    /** 读取终端输入修订计数；用于检测录音期间用户是否手动编辑过草稿 */
    getDraftRevision?: () => number
  }>(),
  { disabled: false },
)

const emit = defineEmits<{
  /** 用户确认插入的文本 + 录音所属会话（切换运行后仍写回原 PTY） */
  text: [text: string, sessionId: string]
}>()

const env = inject<AppMountEnv | null>('appEnv', null)
const context = inject<PluginContext | null>('pluginContext', null)
// 不用 useI18n()：本组件也会在未安装 i18n 插件的宿主测试 / 预览树中出现
const t = (key: string, params?: Record<string, unknown>) => context?.i18n.t(key, params) ?? key
const settings = useVoiceInputSettings()

const ready = settings.ready
const enabled = settings.enabled

const triggerRef = ref<HTMLButtonElement | null>(null)
const insertRef = ref<HTMLButtonElement | null>(null)

const fallbackEnv = {
  appInvoke: async (): Promise<never> => {
    throw new Error('voice-unavailable: host environment missing')
  },
}

const voice = useVoiceInput({
  env: env ?? fallbackEnv,
  events: context?.events,
  sessionId: props.sessionId,
  getDraftRevision: props.getDraftRevision,
  onText: (text, sessionId) => emit('text', text, sessionId),
  onError: (code, message, errorKind) => toast.error(localizeError(code, message, errorKind)),
  onNoSpeech: () => toast.info(t('session.terminal.voiceDraftEmpty')),
})

const draftModalVisible = computed({
  get: () => voice.draftVisible.value,
  set: (visible: boolean) => {
    if (!visible) voice.discardDraft()
  },
})

const liveTranscriptVisible = computed(
  () =>
    voice.phase.value === 'recording' &&
    Boolean(voice.partialText.value || voice.committedText.value),
)

const draftKindMessage = computed(() => {
  const kind = voice.draft.value?.errorKind
  if (!kind) return ''
  return localizeKind(kind)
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

const ERROR_MESSAGE_KEYS: Record<string, string> = {
  'voice-disabled': 'voice.error.disabled',
  'voice-already-recording': 'voice.error.alreadyRecording',
  'voice-not-recording': 'voice.error.notRecording',
  'voice-invalid-request': 'voice.error.invalidRequest',
  'voice-capture-permission': 'voice.error.capturePermission',
  'voice-capture-open': 'voice.error.captureOpen',
  'voice-capture-start': 'voice.error.captureStart',
  'voice-capture-read': 'voice.error.captureRead',
  'voice-capture-terminated': 'voice.error.captureTerminated',
  'voice-empty-audio': 'voice.error.emptyAudio',
  'voice-invalid-audio': 'voice.error.invalidAudio',
  'voice-too-long': 'voice.error.tooLong',
  'voice-audio-truncated': 'voice.error.truncated',
  'voice-service-not-ready': 'voice.error.notReady',
  'voice-service-unavailable': 'voice.error.serviceUnavailable',
  'voice-result-timeout': 'voice.error.resultTimeout',
  'voice-empty-result': 'voice.error.emptyResult',
  'voice-job-failed': 'voice.error.jobFailed',
  'voice-wait-unsupported': 'voice.error.waitUnsupported',
  'voice-runtime-unavailable': 'voice.error.runtimeUnavailable',
  'voice-not-retryable': 'voice.error.notRetryable',
  'replay-unavailable': 'voice.error.replayUnavailable',
}

/** 服务错误分类 → 可行动文案（FAIL-02 / OBS-03：按 kind 区分，不暴露堆栈） */
const KIND_MESSAGE_KEYS: Record<string, string> = {
  'auth-failed': 'voice.error.kind.authFailed',
  'rate-limited': 'voice.error.kind.rateLimited',
  network: 'voice.error.kind.network',
  'provider-error': 'voice.error.kind.providerError',
  'protocol-mismatch': 'voice.error.kind.protocolMismatch',
  'provider-not-configured': 'voice.error.kind.notConfigured',
  'clock-unavailable': 'voice.error.kind.clockUnavailable',
  'capture-not-running': 'voice.error.kind.captureNotRunning',
}

function localizeKind(kind: string): string {
  const key = KIND_MESSAGE_KEYS[kind]
  return key ? t(key) : ''
}

function localizeError(code: string, message: string, errorKind?: string | null): string {
  const kindKey = errorKind ? KIND_MESSAGE_KEYS[errorKind] : undefined
  if (kindKey) return t(kindKey)
  const key = ERROR_MESSAGE_KEYS[code]
  if (key) return t(key)
  return t('voice.error.failed', { message })
}

function onClick(): void {
  void voice.toggle()
}

/** 弹窗关闭（Esc / 遮罩 / ×）= 丢弃；焦点回到触发按钮。 */
function onDraftClosed(): void {
  void nextTick(() => triggerRef.value?.focus())
}

// 弹窗打开后把焦点放到主操作（插入），符合键盘用户的主要逃生 / 前进路径。
watch(
  () => voice.draftVisible.value,
  (visible) => {
    if (visible) {
      void nextTick(() => insertRef.value?.focus())
    }
  },
)

onMounted(() => {
  void loadVoiceInputSettings(env)
})
</script>

<style scoped>
.voice-input {
  position: relative;
  display: inline-flex;
}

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

/* 录音中实时文本：悬浮在状态栏上方，不遮挡输入行 */
.voice-live {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 30;
  width: max-content;
  max-width: min(360px, 60vw);
  padding: 6px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-button, 6px);
  background: var(--bg-card);
  box-shadow: 0 2px 8px rgb(0 0 0 / 12%);
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-primary);
}

.voice-live-label {
  display: block;
  margin-bottom: 2px;
  color: var(--text-tertiary);
  font-size: 10px;
}

.voice-live-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.voice-live-tentative,
.voice-draft-tentative {
  opacity: 0.62;
  text-decoration: underline dotted color-mix(in srgb, currentColor 45%, transparent);
  text-underline-offset: 3px;
}

.voice-draft-hint {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.voice-draft-alert {
  margin-top: 8px;
  padding: 7px 10px;
  border-radius: var(--radius-button, 6px);
  border: 1px solid color-mix(in srgb, var(--color-danger) 40%, var(--border));
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 8%, var(--bg-card));
  font-size: 12px;
}

.voice-draft-text {
  margin-top: 10px;
  padding: 10px 12px;
  min-height: 54px;
  border: 1px dashed var(--border-strong, var(--border));
  border-radius: var(--radius-button, 6px);
  background: var(--bg-page);
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13px;
  color: var(--text-primary);
}

.voice-draft-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.voice-draft-btn {
  padding: 6px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-button, 6px);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.voice-draft-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

.voice-draft-btn-primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-primary-contrast, #fff);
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
