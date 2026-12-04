<script setup lang="ts">
/**
 * Nest 输入区（共享组件，双端同构）
 *
 * 结构对齐聊天气泡式输入卡：上部是无边框自适应文本框，下部是功能行
 * （附件 / 麦克风 / 当前模型 / 本轮记忆清单 + 发送 / 停止）。流式进行中仍可
 * 继续输入草稿，发送键变为停止键；前置条件失败在卡片上方点名，不静默。
 *
 * 附件与语音是可选注入（桌面挂载点传 props 才渲染对应入口，移动端零回归）：
 * - 附件：chips 只读展示 + 移除按钮，挑选由挂载点经插件命令完成；
 * - 语音：录音红脉冲 + 秒数、转写 spinner、实时文本 live 行；识别完成的文本
 *   由本组件填入 textarea（可编辑，不自动发送）。
 */
import { computed, getCurrentInstance, nextTick, onMounted, ref, watch } from 'vue'
import type { TextAttachment, VoicePhase } from '../types'

const props = defineProps<{
  /** 流式进行中：发送变停止 */
  streaming: boolean
  /** 外部禁用（宿主未就绪等） */
  busy?: boolean
  /** 前置条件错误（点名缺什么） */
  errorMessage?: string
  /** 受控输入；不传时组件内部自持 */
  modelValue?: string
  t: (key: string) => string
  /** 当前默认供应商的展示名（名称 · 模型）；不传则不显示模型入口 */
  modelLabel?: string
  /** 本轮注入的记忆清单（折叠在功能行内，用户能看到实际发出的内容） */
  memoryFacts?: Array<{ id: string; key: string; value: string }>
  /** 已通过门禁的文本附件；不传则不显示附件入口 */
  attachments?: TextAttachment[]
  /** 附件挑选进行中（系统对话框在途） */
  attachmentsPicking?: boolean
  /** 语音会话相位；不传则不显示麦克风入口 */
  voicePhase?: VoicePhase
  /** 录音秒数（1 Hz 事件驱动） */
  voiceElapsedSeconds?: number
  /** 录音中的整段实时文本（live 行展示） */
  voicePartialText?: string
  /** 终态识别结果（completed / failed；本组件据此回填输入框） */
  voiceResultText?: string
  /** 失败会话可用服务侧缓存重试 */
  voiceRetryable?: boolean
}>()

const emit = defineEmits<{
  send: [text: string]
  stop: []
  'open-settings': []
  'update:modelValue': [text: string]
  'pick-attachments': []
  'remove-attachment': [id: string]
  'voice-toggle': []
  'voice-retry': []
}>()

const inner = ref('')
const inputRef = ref<HTMLTextAreaElement | null>(null)
/** 每实例唯一 id，供隐藏 label 与错误提示关联（无需依赖渲染后的 DOM 查询） */
const inputId = `nest-composer-input-${getCurrentInstance()?.uid ?? 'x'}`
const errorId = `${inputId}-error`

const text = computed({
  get: () => props.modelValue ?? inner.value,
  set: (value: string) => {
    inner.value = value
    emit('update:modelValue', value)
  },
})

const disabled = computed(() => Boolean(props.busy))
const hasAttachments = computed(() => (props.attachments?.length ?? 0) > 0)
const canSend = computed(
  () =>
    (text.value.trim().length > 0 || hasAttachments.value) && !disabled.value && !props.streaming,
)
const memoryCount = computed(() => props.memoryFacts?.length ?? 0)

const voiceRecording = computed(() => props.voicePhase === 'recording')
const voiceInFlight = computed(
  () => props.voicePhase === 'starting' || props.voicePhase === 'transcribing',
)
const voiceLiveText = computed(() => (props.voicePartialText ?? '').trim())
const voiceActionLabel = computed(() => {
  if (voiceRecording.value) return props.t('assistant.voice.stop')
  if (voiceInFlight.value) return props.t('assistant.voice.cancel')
  return props.t('assistant.voice.start')
})

const MAX_HEIGHT = 200

function autosize(): void {
  const element = inputRef.value
  if (!element) return
  element.style.height = 'auto'
  const next = Math.min(element.scrollHeight, MAX_HEIGHT)
  element.style.height = `${next}px`
  element.style.overflowY = element.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
}

watch(text, () => void nextTick(autosize))
onMounted(() => void nextTick(autosize))

// 识别结果回填：终态文本变化即写入输入框（已有草稿时追加），用户可改可不发。
watch(
  () => [props.voicePhase, props.voiceResultText] as const,
  ([phase, result], [previousPhase, previousResult]) => {
    if (!result || (phase !== 'completed' && phase !== 'failed')) return
    if (result === previousResult && (previousPhase === 'completed' || previousPhase === 'failed'))
      return
    const existing = text.value.trim()
    text.value = existing ? `${existing}\n${result}` : result
    void nextTick(autosize)
  },
)

function submit(): void {
  if (disabled.value || props.streaming) return
  const content = text.value.trim()
  if (!content && !hasAttachments.value) return
  emit('send', content)
  if (props.modelValue === undefined) inner.value = ''
  else emit('update:modelValue', '')
  void nextTick(autosize)
}

function onKeydown(event: KeyboardEvent): void {
  // Enter 发送，Shift+Enter 换行。组字中的 Enter 属于输入法确认，
  // 不能当发送；Safari 可能在 compositionend 之后才派发 keydown，
  // 因此同时检查 keyCode 229（输入法处理键）。
  if (event.key === 'Enter' && !event.shiftKey) {
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    submit()
  }
}

/** 点击卡片空白处聚焦输入框；点按钮 / 链接不抢焦点 */
function onBoxClick(event: MouseEvent): void {
  if (event.target === event.currentTarget) inputRef.value?.focus()
}

function focus(): void {
  inputRef.value?.focus()
}

function formatVoiceClock(): string {
  const total = props.voiceElapsedSeconds ?? 0
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

defineExpose({ focus })
</script>

<template>
  <form class="nest-composer" @submit.prevent="submit">
    <p
      v-if="errorMessage"
      :id="errorId"
      class="nest-composer__error"
      role="alert"
      data-testid="nest-composer-error"
    >
      <span>{{ errorMessage }}</span>
      <button
        v-if="voiceRetryable"
        type="button"
        class="nest-composer__retry"
        data-testid="nest-voice-retry"
        @click="emit('voice-retry')"
      >
        {{ t('assistant.voice.retryRecognition') }}
      </button>
    </p>
    <div class="nest-composer__box" @click="onBoxClick">
      <label class="nest-composer__label" :for="inputId">
        {{ t('assistant.chat.inputLabel') }}
      </label>
      <p
        v-if="voiceLiveText"
        class="nest-composer__live"
        data-testid="nest-voice-live"
        aria-live="polite"
      >
        <span class="nest-composer__live-dot" aria-hidden="true"></span>
        {{ voiceLiveText }}
      </p>
      <ul v-if="hasAttachments" class="nest-composer__attachments">
        <li
          v-for="item in attachments"
          :key="item.id"
          class="nest-composer__attachment"
          data-testid="nest-composer-attachment"
          :title="`${item.name} · ${item.size}B`"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
            <path
              d="M21.4 11.05 12.3 20.1a5.5 5.5 0 0 1-7.78-7.78l9.1-9.07a3.67 3.67 0 0 1 5.19 5.19l-9.1 9.07a1.83 1.83 0 0 1-2.6-2.6l8.32-8.28"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span class="nest-composer__attachment-name">{{ item.name }}</span>
          <button
            type="button"
            class="nest-composer__attachment-remove"
            data-testid="nest-composer-attachment-remove"
            :aria-label="`${t('assistant.chat.attachmentRemove')}: ${item.name}`"
            @click.stop="emit('remove-attachment', item.id)"
          >
            <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
              <path
                d="m6 6 12 12M18 6 6 18"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </li>
      </ul>
      <textarea
        :id="inputId"
        ref="inputRef"
        v-model="text"
        class="nest-composer__input"
        data-testid="nest-composer-input"
        :placeholder="t('assistant.chat.placeholder')"
        rows="2"
        wrap="soft"
        enterkeyhint="send"
        :disabled="disabled"
        :aria-describedby="errorMessage ? errorId : undefined"
        @input="autosize"
        @keydown="onKeydown"
      ></textarea>
      <div class="nest-composer__toolbar">
        <div class="nest-composer__tools">
          <button
            v-if="attachments"
            type="button"
            class="nest-composer__tool"
            data-testid="nest-composer-attach"
            :aria-label="t('assistant.chat.attach')"
            :title="t('assistant.chat.attach')"
            :disabled="disabled || attachmentsPicking || streaming"
            @click="emit('pick-attachments')"
          >
            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
              <path
                d="M21.4 11.05 12.3 20.1a5.5 5.5 0 0 1-7.78-7.78l9.1-9.07a3.67 3.67 0 0 1 5.19 5.19l-9.1 9.07a1.83 1.83 0 0 1-2.6-2.6l8.32-8.28"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <button
            v-if="voicePhase"
            type="button"
            class="nest-composer__tool"
            :class="{
              'nest-composer__tool--recording': voiceRecording,
              'nest-composer__tool--busy': voiceInFlight,
            }"
            data-testid="nest-composer-mic"
            :aria-label="voiceActionLabel"
            :title="voiceActionLabel"
            :disabled="disabled"
            @click="emit('voice-toggle')"
          >
            <span v-if="voiceInFlight" class="nest-composer__spinner" aria-hidden="true"></span>
            <svg v-else viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
              <rect
                x="9"
                y="3"
                width="6"
                height="11"
                rx="3"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
              />
              <path
                d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
              />
            </svg>
            <span v-if="voiceRecording" class="nest-composer__mic-clock">{{
              formatVoiceClock()
            }}</span>
          </button>
          <button
            v-if="modelLabel"
            type="button"
            class="nest-composer__chip"
            data-testid="nest-composer-model"
            :title="t('assistant.settings.providers')"
            :aria-label="`${t('assistant.settings.providers')}: ${modelLabel}`"
            @click="emit('open-settings')"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path
                d="M12 3.5l1.7 5.1 5.1 1.7-5.1 1.7L12 17.1l-1.7-5.1L5.2 10.3l5.1-1.7L12 3.5z"
                fill="currentColor"
              />
            </svg>
            <span class="nest-composer__chip-label">{{ modelLabel }}</span>
          </button>
          <details v-if="memoryCount > 0" class="nest-composer__memory">
            <summary class="nest-composer__chip" data-testid="nest-memory-inject">
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path
                  d="M6.5 4.5h11v15l-5.5-3.2-5.5 3.2v-15z"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linejoin="round"
                />
              </svg>
              <span>{{ t('assistant.memory.chip') }} · {{ memoryCount }}</span>
            </summary>
            <div class="nest-composer__memory-pop">
              <ul class="nest-composer__memory-list">
                <li v-for="f in memoryFacts" :key="f.id" class="nest-composer__memory-item">
                  <strong>{{ f.key }}</strong
                  >：{{ f.value }}
                </li>
              </ul>
              <p class="nest-composer__memory-hint">{{ t('assistant.memory.injectHint') }}</p>
            </div>
          </details>
        </div>
        <div class="nest-composer__actions">
          <button
            v-if="streaming"
            type="button"
            class="nest-composer__send nest-composer__send--stop"
            data-testid="nest-composer-stop"
            :aria-label="t('assistant.chat.stop')"
            :title="t('assistant.chat.stop')"
            @click="emit('stop')"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />
            </svg>
          </button>
          <button
            v-else
            type="submit"
            class="nest-composer__send"
            data-testid="nest-composer-send"
            :disabled="!canSend"
            :aria-label="t('assistant.chat.send')"
            :title="t('assistant.chat.send')"
            @click.prevent="submit"
          >
            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
              <path
                d="M12 19V6M6.5 11.5 12 6l5.5 5.5"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </form>
</template>

<style scoped>
.nest-composer {
  container-type: inline-size;
  padding: 8px 24px 20px;
  background: transparent;
}

.nest-composer__error {
  max-width: 800px;
  margin: 0 auto 8px;
  font-size: var(--nest-font-sm);
  color: var(--nest-danger-ink);
}

.nest-composer__retry {
  margin-left: 8px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--nest-danger-ink);
  font: inherit;
  font-size: var(--nest-font-sm);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.nest-composer__retry:focus-visible {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: var(--nest-focus-offset);
}

/* 录音实时文本 live 行：弱化底色，随识别逐字推进 */
.nest-composer__live {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  padding: 10px 16px 0;
  color: var(--nest-text);
  font-size: var(--nest-font-md);
  line-height: 1.5;
}

.nest-composer__live-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--nest-danger);
  align-self: center;
}

.nest-composer__attachments {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 10px 16px 0;
}

.nest-composer__attachment {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 6px 4px 10px;
  border: 1px solid var(--nest-border);
  border-radius: var(--nest-radius-pill);
  background: var(--nest-primary-soft);
  color: var(--nest-text);
  font-size: var(--nest-font-sm);
}

.nest-composer__attachment-name {
  overflow: hidden;
  max-width: 220px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.nest-composer__attachment-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--nest-muted);
  cursor: pointer;
}

.nest-composer__attachment-remove:hover {
  background: var(--nest-surface-2);
  color: var(--nest-text);
}

.nest-composer__attachment-remove:focus-visible {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: 1px;
}

/* 工具行图标按钮：附件 / 麦克风（DeepSeek 式输入卡左下工具区） */
.nest-composer__tool {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--nest-muted);
  cursor: pointer;
  transition:
    background var(--nest-motion-fast) ease,
    color var(--nest-motion-fast) ease;
}

.nest-composer__tool:hover:not(:disabled) {
  background: var(--nest-surface-2);
  color: var(--nest-text);
}

.nest-composer__tool:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.nest-composer__tool:focus-visible {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: var(--nest-focus-offset);
}

/* 录音中：红点脉冲 + 计时 */
.nest-composer__tool--recording {
  width: auto;
  min-width: 34px;
  padding: 0 10px;
  border-radius: var(--nest-radius-pill);
  background: var(--nest-danger-bg);
  color: var(--nest-danger-ink);
  gap: 6px;
}

.nest-composer__tool--recording::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--nest-danger);
  animation: nest-mic-pulse 1.4s ease-in-out infinite;
}

.nest-composer__mic-clock {
  font-size: var(--nest-font-sm);
  font-variant-numeric: tabular-nums;
}

/* 转写中：极简 spinner */
.nest-composer__spinner {
  width: 14px;
  height: 14px;
  border: 2px solid var(--nest-border-strong);
  border-top-color: var(--nest-accent);
  border-radius: 50%;
  animation: nest-mic-spin 0.8s linear infinite;
}

.nest-composer__tool--busy {
  color: var(--nest-accent);
}

@keyframes nest-mic-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.45;
    transform: scale(0.82);
  }
}

@keyframes nest-mic-spin {
  to {
    transform: rotate(360deg);
  }
}

.nest-composer__box {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: 800px;
  margin: 0 auto;
  border: 1px solid var(--nest-border-input);
  border-radius: 20px;
  background: var(--nest-input);
  cursor: text;
  transition:
    border-color var(--nest-motion-fast) ease,
    box-shadow var(--nest-motion-fast) ease;
}

.nest-composer__box:hover {
  border-color: var(--nest-border-strong);
}

.nest-composer__box:focus-within {
  border-color: var(--nest-accent);
  box-shadow: var(--nest-shadow-focus);
}

.nest-composer__box textarea.nest-composer__input:focus-visible {
  outline: none;
}

/* 隐藏但可被读屏关联：输入区不另设可见标题 */
.nest-composer__label {
  position: absolute;
  clip-path: inset(50%);
  overflow: hidden;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  white-space: nowrap;
}

.nest-composer__input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 60px;
  max-height: 200px;
  margin: 0;
  padding: 14px 16px 2px;
  border: none;
  outline: none;
  resize: none;
  overflow-x: hidden;
  overflow-y: hidden;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  background: transparent;
  color: var(--nest-text);
  font: inherit;
  font-size: var(--nest-font-xl);
  line-height: 1.5;
}

.nest-composer__input::placeholder {
  color: var(--nest-faint);
}

.nest-composer__input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.nest-composer__toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px 10px 12px;
}

.nest-composer__tools {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.nest-composer__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
}

.nest-composer__chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  max-width: min(280px, calc(100cqw - 154px));
  padding: 0 11px;
  border: 1px solid var(--nest-border);
  border-radius: var(--nest-radius-pill);
  background: transparent;
  color: var(--nest-muted);
  font: inherit;
  font-size: var(--nest-font-sm);
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
  transition:
    background var(--nest-motion-fast) ease,
    color var(--nest-motion-fast) ease,
    border-color var(--nest-motion-fast) ease;
}

.nest-composer__chip:hover {
  background: var(--nest-surface-2);
  border-color: var(--nest-border-strong);
  color: var(--nest-text);
}

.nest-composer button.nest-composer__chip:focus-visible,
.nest-composer summary.nest-composer__chip:focus-visible {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: var(--nest-focus-offset);
}

.nest-composer__chip-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.nest-composer__memory {
  position: relative;
  min-width: 0;
}

.nest-composer__memory summary {
  list-style: none;
}

.nest-composer__memory summary::-webkit-details-marker {
  display: none;
}

.nest-composer__memory[open] > summary {
  background: var(--nest-primary-soft);
  border-color: var(--nest-border-strong);
  color: var(--nest-text);
}

.nest-composer__memory-pop {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 40;
  width: min(360px, calc(100cqw - 24px));
  max-height: 240px;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 12px;
  border: 1px solid var(--nest-border);
  border-radius: 12px;
  background: var(--nest-elevated);
  box-shadow: var(--nest-shadow-1);
}

.nest-composer__memory-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--nest-font-sm);
}

.nest-composer__memory-item {
  color: var(--nest-text);
  word-break: break-word;
}

.nest-composer__memory-hint {
  margin: 8px 0 0;
  color: var(--nest-muted);
  font-size: var(--nest-font-xs);
}

.nest-composer__send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: none;
  border-radius: 50%;
  cursor: pointer;
}

.nest-composer__send {
  background: var(--nest-primary);
  color: var(--nest-on-primary);
  transition:
    filter var(--nest-motion-fast) ease,
    opacity var(--nest-motion-fast) ease;
}

.nest-composer__send:hover:not(:disabled) {
  filter: brightness(1.1);
}

.nest-composer__send:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.nest-composer__send--stop {
  background: var(--nest-danger);
  color: var(--nest-on-primary);
}

.nest-composer button.nest-composer__send:focus-visible {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: var(--nest-focus-offset);
}

/* 触屏（移动 WebView）下宿主全局按钮最小高度为 44px：发送 / 工具按钮若仍按
 * 38×38、34×34 渲染，会被拉成竖椭圆。这里把宽高同步到 44，保持正圆且满足触控目标。 */
@media (pointer: coarse) {
  .nest-composer__send,
  .nest-composer__tool:not(.nest-composer__tool--recording) {
    width: 44px;
    height: 44px;
  }

  /* 录音态宽度由内容（红点 + 计时）撑开，仅锁定触控高度 */
  .nest-composer__tool {
    height: 44px;
  }

  .nest-composer__attachment-remove {
    min-block-size: 0;
    width: 22px;
    height: 22px;
  }
}

@container (max-width: 420px) {
  .nest-composer {
    padding: 6px 12px 12px;
  }

  .nest-composer__toolbar {
    gap: 6px;
    padding-inline: 8px 10px;
  }

  .nest-composer__chip {
    max-width: calc(100cqw - 142px);
    padding-inline: 9px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nest-composer__box,
  .nest-composer__chip,
  .nest-composer__send,
  .nest-composer__tool,
  .nest-composer__tool--recording::before,
  .nest-composer__spinner {
    transition: none;
    animation: none;
  }
}
</style>
