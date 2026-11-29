<script setup lang="ts">
/**
 * 问答小窗
 *
 * 只承载当前会话：消息流 + 输入区 + 展开 / 关闭。管理页留在整页，小窗不出现
 * 设置、记忆、审计入口。
 */
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Composer from './Composer.vue'
import MessageList from './MessageList.vue'
import NestMascot from './NestMascot.vue'
import type { MascotState } from '../ui/mascot-state'
import type { ChatMessage, TextAttachment, VoicePhase } from '@nest-shared/types'

defineProps<{
  messages: ChatMessage[]
  streaming: boolean
  mascotState: MascotState
  errorMessage?: string
  motionEnabled?: boolean
  t: (key: string) => string
  /** 已通过门禁的文本附件；不传则不显示附件入口 */
  attachments?: TextAttachment[]
  attachmentsPicking?: boolean
  voicePhase?: VoicePhase
  voiceElapsedSeconds?: number
  voicePartialText?: string
  voiceResultText?: string
  voiceRetryable?: boolean
}>()

const emit = defineEmits<{
  close: []
  expand: []
  send: [text: string]
  stop: []
  retry: []
  'pick-attachments': []
  'remove-attachment': [id: string]
  'voice-toggle': []
  'voice-retry': []
}>()

const composer = ref<InstanceType<typeof Composer> | null>(null)
const rootEl = ref<HTMLElement | null>(null)

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && rootEl.value?.contains(event.target as Node)) {
    event.preventDefault()
    emit('close')
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void nextTick(() => composer.value?.focus())
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <aside
    ref="rootEl"
    class="nest-quickpanel"
    data-testid="nest-quickpanel"
    role="dialog"
    aria-modal="false"
    :aria-label="t('assistant.float.title')"
  >
    <header class="nest-quickpanel__head">
      <NestMascot :state="mascotState" :size="32" :motion-enabled="motionEnabled ?? true" />
      <span class="nest-quickpanel__title">{{ t('assistant.float.title') }}</span>
      <button
        type="button"
        class="nest-quickpanel__icon"
        data-testid="nest-quickpanel-expand"
        :aria-label="t('assistant.float.expand')"
        :title="t('assistant.float.expand')"
        @click="emit('expand')"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
        </svg>
      </button>
      <button
        type="button"
        class="nest-quickpanel__icon"
        data-testid="nest-quickpanel-close"
        :aria-label="t('assistant.float.close')"
        :title="t('assistant.float.close')"
        @click="emit('close')"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </header>

    <MessageList
      :messages="messages"
      :streaming="streaming"
      :mascot-state="mascotState"
      :t="t"
      compact
      @retry="emit('retry')"
    />
    <Composer
      ref="composer"
      :streaming="streaming"
      :error-message="errorMessage"
      :attachments="attachments"
      :attachments-picking="attachmentsPicking"
      :voice-phase="voicePhase"
      :voice-elapsed-seconds="voiceElapsedSeconds"
      :voice-partial-text="voicePartialText"
      :voice-result-text="voiceResultText"
      :voice-retryable="voiceRetryable"
      :t="t"
      @send="emit('send', $event)"
      @stop="emit('stop')"
      @pick-attachments="emit('pick-attachments')"
      @remove-attachment="emit('remove-attachment', $event)"
      @voice-toggle="emit('voice-toggle')"
      @voice-retry="emit('voice-retry')"
    />
  </aside>
</template>

<style scoped>
.nest-quickpanel {
  position: absolute;
  right: 16px;
  bottom: 84px;
  z-index: 41;
  width: 380px;
  max-width: calc(100% - 32px);
  height: 520px;
  max-height: calc(100% - 100px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--nest-border);
  border-radius: calc(var(--nest-radius-card) + 4px);
  background: var(--nest-surface);
  color: var(--nest-text);
  box-shadow: var(--nest-shadow-float);
}

.nest-quickpanel__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--nest-border);
}

.nest-quickpanel__title {
  flex: 1;
  font-size: var(--nest-font-lg);
  font-weight: 600;
}

.nest-quickpanel__icon {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--nest-radius-ctl);
  background: transparent;
  color: var(--nest-muted);
  cursor: pointer;
}

.nest-quickpanel__icon:hover {
  background: var(--nest-surface-2);
  color: var(--nest-text);
}

@media (max-width: 760px) {
  .nest-quickpanel {
    left: 8px;
    right: 8px;
    bottom: 76px;
    width: auto;
    max-width: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nest-quickpanel {
    transition: none;
  }
}
</style>
