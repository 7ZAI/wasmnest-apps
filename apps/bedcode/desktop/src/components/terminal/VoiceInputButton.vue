<template>
  <div class="voice-input">
    <button
      v-if="ready && terminalVoiceEnabled"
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

    <PluginModal
      v-model="modalVisible"
      :title="modalTitle"
      size="md"
      :closable="!captureActive"
      :close-on-backdrop="!captureActive"
    >
      <div
        ref="dialogRef"
        class="voice-dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="modalTitle"
        tabindex="-1"
        data-testid="voice-draft-dialog"
      >
        <template v-if="captureActive">
          <div
            class="voice-capture-state"
            :class="{ 'is-recording': voice.phase.value === 'recording' }"
            data-testid="voice-recording-state"
          >
            <div class="voice-capture-orb" aria-hidden="true">
              <span v-if="voice.phase.value === 'recording'" class="voice-recording-ring"></span>
              <span v-if="voice.phase.value === 'recording'" class="voice-recording-ring"></span>
              <svg
                v-if="voice.phase.value === 'recording'"
                class="voice-capture-mic"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.7"
                  d="M12 15a3 3 0 003-3V6a3 3 0 10-6 0v6a3 3 0 003 3zM19 11a7 7 0 01-14 0M12 18v3m-3 0h6"
                />
              </svg>
              <span v-else class="voice-capture-spinner"></span>
            </div>
            <p class="voice-capture-title">{{ captureTitle }}</p>
            <p v-if="voice.phase.value === 'recording'" class="voice-capture-elapsed">
              {{ voice.elapsedSeconds.value }}s
            </p>
          </div>

          <div
            class="voice-live"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-testid="voice-live-transcript"
          >
            <span class="voice-live-label">{{ t('session.terminal.voiceLive') }}</span>
            <p v-if="voice.partialText.value" class="voice-live-text">
              <span data-testid="voice-live-committed">{{ voice.committedText.value }}</span>
              <span
                v-if="voice.tentativeText.value"
                class="voice-live-tentative"
                data-testid="voice-live-tentative"
                >{{ voice.tentativeText.value }}</span
              >
            </p>
            <p v-else class="voice-live-placeholder">{{ t('session.terminal.voiceListening') }}</p>
          </div>
        </template>

        <template v-else-if="voice.draft.value">
          <p class="voice-draft-hint">
            {{
              voice.draft.value.failed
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
          <label for="voice-draft-input" class="sr-only">
            {{ t('session.terminal.voiceDraftTitle') }}
          </label>
          <div class="voice-draft-text" data-testid="voice-draft-text">
            <textarea
              id="voice-draft-input"
              ref="draftInputRef"
              v-model="draftText"
              class="voice-draft-input"
              rows="5"
              data-testid="voice-draft-input"
            ></textarea>
          </div>
          <p
            v-if="voice.draft.value.failed && !voice.view.value?.retryable"
            class="voice-draft-hint"
          >
            {{ t('voice.replayUnavailable') }}
          </p>
        </template>
      </div>

      <template v-if="!captureActive || voice.phase.value === 'recording'" #footer>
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
            @click="onCancel"
          >
            {{ t('session.terminal.voiceDraftDiscard') }}
          </button>
          <button
            v-if="voice.phase.value === 'recording'"
            type="button"
            class="voice-draft-btn voice-draft-btn-primary"
            data-testid="voice-draft-stop"
            @click="voice.stop"
          >
            {{ t('session.terminal.voiceStop') }}
          </button>
          <button
            v-else-if="voice.draft.value && !voice.draftConflict.value"
            ref="insertRef"
            type="button"
            class="voice-draft-btn voice-draft-btn-primary"
            :disabled="draftEmpty"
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
import { computed, inject, nextTick, onMounted, ref, watch } from 'vue'

import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { toast } from 'vue-sonner'
import PluginModal from '@/components/PluginModal.vue'
import { useVoiceInput } from '@/composables/useVoiceInput'
import { loadVoiceInputSettings, useVoiceInputSettings } from '@/composables/useVoiceInputSettings'
import type { AppMountEnv } from '@/entry'

const props = withDefaults(
  defineProps<{
    sessionId: string
    disabled?: boolean
    getDraftRevision?: () => number
  }>(),
  { disabled: false, getDraftRevision: undefined },
)

const emit = defineEmits<{
  text: [text: string, sessionId: string]
}>()

const env = inject<AppMountEnv | null>('appEnv', null)
const context = inject<PluginContext | null>('pluginContext', null)
const t = (key: string, params?: Record<string, unknown>) => context?.i18n.t(key, params) ?? key
const settings = useVoiceInputSettings()
const ready = settings.ready
const terminalVoiceEnabled = settings.terminalVoiceEnabled

const triggerRef = ref<HTMLButtonElement | null>(null)
const insertRef = ref<HTMLButtonElement | null>(null)
const draftInputRef = ref<HTMLTextAreaElement | null>(null)
const dialogRef = ref<HTMLElement | null>(null)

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
  autoInsert: () => settings.autoInsert.value,
  onText: (text, sessionId) => emit('text', text, sessionId),
  onError: (code, message, errorKind) => toast.error(localizeError(code, message, errorKind)),
  onNoSpeech: () => toast.info(t('session.terminal.voiceDraftEmpty')),
})

const captureActive = computed(() =>
  ['starting', 'recording', 'transcribing'].includes(voice.phase.value),
)
const modalVisible = computed({
  get: () => captureActive.value || voice.draftVisible.value,
  set: (visible: boolean) => {
    if (!visible) onCancel()
  },
})
const modalTitle = computed(() =>
  captureActive.value ? t('session.terminal.voiceInput') : t('session.terminal.voiceDraftTitle'),
)
const captureTitle = computed(() => {
  switch (voice.phase.value) {
    case 'recording':
      return t('session.terminal.voiceRecording')
    case 'transcribing':
      return t('session.terminal.voiceTranscribing')
    default:
      return t('session.terminal.voicePreparing')
  }
})
const draftText = computed({
  get: () => voice.draft.value?.text ?? '',
  set: (text: string) => voice.updateDraft(text),
})
const draftEmpty = computed(() => !draftText.value.trim())
const draftKindMessage = computed(() => {
  const kind = voice.draft.value?.errorKind
  return kind ? localizeKind(kind) : ''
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
  return key ? t(key) : t('voice.error.failed', { message })
}

function onClick(): void {
  void voice.toggle()
}

function onCancel(): void {
  if (captureActive.value) {
    void voice.cancel()
    return
  }
  voice.discardDraft()
}

watch(modalVisible, (visible) => {
  if (!visible) {
    void nextTick(() => triggerRef.value?.focus())
    return
  }
  void nextTick(() => {
    if (captureActive.value) dialogRef.value?.focus()
    else draftInputRef.value?.focus()
  })
})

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

.voice-dialog:focus {
  outline: none;
}

.voice-capture-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-block: 8px 20px;
  text-align: center;
}

.voice-capture-orb {
  position: relative;
  width: 64px;
  height: 64px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--color-primary);
  background: var(--color-primary-light);
}

.voice-capture-state.is-recording .voice-capture-orb {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 12%, var(--bg-card));
}

.voice-capture-mic {
  width: 28px;
  height: 28px;
}

.voice-recording-ring {
  position: absolute;
  inset: 0;
  border: 1px solid var(--color-danger);
  border-radius: 50%;
  animation: voice-recording-ring 1.8s ease-out infinite;
}

.voice-recording-ring:nth-child(2) {
  animation-delay: 0.9s;
}

.voice-capture-spinner {
  width: 28px;
  height: 28px;
  border: 2px solid color-mix(in srgb, currentColor 25%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: voice-spin 0.8s linear infinite;
}

.voice-capture-title {
  margin-top: 16px;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
}

.voice-capture-elapsed {
  margin-top: 4px;
  color: var(--text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.voice-live {
  min-height: 108px;
  max-height: 240px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px 14px;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-input);
  background: var(--bg-input);
}

.voice-live-label {
  display: block;
  margin-bottom: 8px;
  color: var(--text-tertiary);
  font-size: 12px;
}

.voice-live-text,
.voice-live-placeholder {
  margin: 0;
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.voice-live-placeholder {
  color: var(--text-tertiary);
}

.voice-live-tentative {
  opacity: 0.62;
  text-decoration: underline dotted color-mix(in srgb, currentColor 45%, transparent);
  text-underline-offset: 3px;
}

.voice-draft-hint {
  margin: 0 0 12px;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.voice-draft-alert {
  margin: 0 0 12px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 40%, var(--border));
  border-radius: var(--radius-button);
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 8%, var(--bg-card));
  font-size: 12px;
  line-height: 1.5;
}

.voice-draft-text {
  overflow: hidden;
  border: 1px solid var(--border-input);
  border-radius: var(--radius-input);
  background: var(--bg-input);
}

.voice-draft-input {
  display: block;
  width: 100%;
  min-height: 132px;
  resize: vertical;
  padding: 12px 14px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 14px;
  line-height: 1.65;
}

.voice-draft-text:focus-within {
  border-color: var(--color-primary);
  box-shadow: var(--shadow-input-focus);
}

.voice-draft-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.voice-draft-btn {
  min-height: var(--button-height);
  padding: 6px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-button);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}

.voice-draft-btn:hover:not(:disabled) {
  background: var(--bg-hover);
}

.voice-draft-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

.voice-draft-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.voice-draft-btn-primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
}

.voice-draft-btn-primary:hover:not(:disabled) {
  background: var(--color-primary-hover);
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

@keyframes voice-recording-ring {
  from {
    opacity: 0.55;
    transform: scale(0.85);
  }
  to {
    opacity: 0;
    transform: scale(1.35);
  }
}

@media (prefers-reduced-motion: reduce) {
  .voice-input-btn.is-recording .voice-mic-icon,
  .voice-spinner,
  .voice-capture-spinner {
    animation: none;
  }

  .voice-recording-ring {
    animation: none;
    opacity: 0.35;
  }
}
</style>
