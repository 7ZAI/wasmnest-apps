<script setup lang="ts">
/**
 * Nest 输入区（共享组件，双端同构）
 *
 * 结构对齐聊天气泡式输入卡：上部是无边框自适应文本框，下部是功能行
 * （当前模型 / 本轮记忆清单 + 发送 / 停止）。流式进行中仍可继续输入草稿，
 * 发送键变为停止键；前置条件失败在卡片上方点名，不静默。
 */
import { computed, getCurrentInstance, nextTick, onMounted, ref, watch } from 'vue'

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
}>()

const emit = defineEmits<{
  send: [text: string]
  stop: []
  stopAndLock: []
  'open-settings': []
  'update:modelValue': [text: string]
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
const canSend = computed(() => text.value.trim().length > 0 && !disabled.value && !props.streaming)
const memoryCount = computed(() => props.memoryFacts?.length ?? 0)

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

function submit(): void {
  const content = text.value.trim()
  if (!content || disabled.value || props.streaming) return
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
      {{ errorMessage }}
    </p>
    <div class="nest-composer__box" @click="onBoxClick">
      <label class="nest-composer__label" :for="inputId">
        {{ t('assistant.chat.inputLabel') }}
      </label>
      <textarea
        :id="inputId"
        ref="inputRef"
        v-model="text"
        class="nest-composer__input"
        data-testid="nest-composer-input"
        :placeholder="t('assistant.chat.placeholder')"
        rows="2"
        enterkeyhint="send"
        :disabled="disabled"
        :aria-describedby="errorMessage ? errorId : undefined"
        @input="autosize"
        @keydown="onKeydown"
      ></textarea>
      <div class="nest-composer__toolbar">
        <div class="nest-composer__tools">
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
            class="nest-composer__lock"
            data-testid="nest-composer-stop-lock"
            :aria-label="t('assistant.tool.stopAndLock')"
            :title="t('assistant.tool.stopAndLock')"
            @click="emit('stopAndLock')"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <rect
                x="6"
                y="10.5"
                width="12"
                height="9"
                rx="2"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
              />
              <path
                d="M9 10.5V7.8a3 3 0 0 1 6 0v2.7"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
              />
            </svg>
          </button>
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
  padding: 8px 16px 16px;
  background: transparent;
}

.nest-composer__error {
  max-width: 800px;
  margin: 0 auto 8px;
  font-size: var(--nest-font-sm);
  color: var(--nest-danger-ink);
}

.nest-composer__box {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: 800px;
  margin: 0 auto;
  border: 1px solid var(--nest-border-input);
  border-radius: 24px;
  background: var(--nest-input);
  box-shadow:
    0 4px 10px rgba(38, 35, 27, 0.03),
    0 2px 4px rgba(38, 35, 27, 0.04);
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
  min-height: 64px;
  max-height: 200px;
  margin: 0;
  padding: 12px 16px 0;
  border: none;
  outline: none;
  resize: none;
  overflow-y: hidden;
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
  height: 32px;
  max-width: 280px;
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

.nest-composer__chip:focus-visible {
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
  width: min(360px, calc(100vw - 48px));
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

.nest-composer__send,
.nest-composer__lock {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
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
  color: #fff;
}

.nest-composer__send:focus-visible,
.nest-composer__lock:focus-visible {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: var(--nest-focus-offset);
}

.nest-composer__lock {
  background: transparent;
  color: var(--nest-muted);
  transition:
    background var(--nest-motion-fast) ease,
    color var(--nest-motion-fast) ease;
}

.nest-composer__lock:hover {
  background: var(--nest-danger-bg);
  color: var(--nest-danger-ink);
}

@media (max-width: 760px) {
  .nest-composer {
    padding: 6px 12px 12px;
  }

  .nest-composer__chip {
    max-width: 55vw;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nest-composer__box,
  .nest-composer__chip,
  .nest-composer__send,
  .nest-composer__lock {
    transition: none;
  }
}
</style>
