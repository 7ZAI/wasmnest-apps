<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="modelValue"
        class="fixed inset-0 z-40 flex items-center justify-center p-4 overflow-y-auto mobile-ui"
        data-bedcode-surface
      >
        <!-- Backdrop -->
        <div class="absolute inset-0 bg-[var(--mobile-overlay-heavy)]"></div>

        <!-- Panel - 居中显示，使用自带数字键盘 -->
        <div
          ref="panelRef"
          class="pairing-panel outline-hidden"
          data-testid="mobile-pairing-dialog"
          role="dialog"
          aria-modal="true"
          tabindex="-1"
          :aria-labelledby="titleId"
          :aria-describedby="hintId"
        >
          <!-- Close button -->
          <button
            type="button"
            class="absolute top-4 right-4 min-w-[44px] min-h-[44px] -m-2 flex items-center justify-center rounded-[var(--bc-radius-control)] text-[var(--mobile-text-muted)] hover:text-[var(--mobile-accent)] focus-visible:ring-2 focus-visible:ring-[var(--mobile-accent)] transition-colors"
            :aria-label="t('hub.actionClose')"
            @click="close"
          >
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>

          <!-- Title -->
          <h3
            :id="titleId"
            class="text-xl font-semibold text-[var(--mobile-text-primary)] text-center mt-2 mb-2"
          >
            {{ t('hub.pairingCodeTitle') }}
          </h3>
          <p :id="hintId" class="text-[var(--mobile-text-muted)] text-center text-sm mb-6">
            {{ t('hub.pairingCodeHint') }}
          </p>

          <!-- Code input display -->
          <div class="code-cells" aria-live="polite">
            <div
              v-for="i in 6"
              :key="i"
              class="code-cell"
              :data-testid="`mobile-pairing-cell-${i}`"
              :class="code[i - 1] ? 'code-cell--filled' : 'code-cell--empty'"
            >
              {{ code[i - 1] || '-' }}
            </div>
          </div>

          <!-- Numeric keypad - 自带键盘，不会被输入法遮挡 -->
          <div class="keypad">
            <button
              v-for="key in 9"
              :key="key"
              type="button"
              class="key-btn"
              :data-testid="`mobile-pairing-key-${key}`"
              @click="pressKey(key.toString())"
            >
              {{ key }}
            </button>
            <button type="button" class="key-btn key-btn--small-text" @click="clearCode">
              {{ t('hub.pairingClear') }}
            </button>
            <button
              type="button"
              class="key-btn"
              data-testid="mobile-pairing-key-0"
              @click="pressKey('0')"
            >
              0
            </button>
            <button
              type="button"
              class="key-btn key-btn--icon"
              :aria-label="t('hub.pairingBackspace')"
              @click="backspace"
            >
              <svg class="key-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.414 6.414a2 2 0 001.414.586H19a2 2 0 002-2V7a2 2 0 00-2-2h-8.172a2 2 0 00-1.414.586L3 12z"
                />
              </svg>
            </button>
          </div>

          <!-- Error message -->
          <p v-if="error" class="text-[var(--mobile-error)] text-center text-sm mb-4" role="alert">
            {{ error }}
          </p>

          <!-- Submit button -->
          <button
            type="button"
            class="submit-btn"
            data-testid="mobile-pairing-submit"
            :class="{ 'opacity-50': code.length !== 6 || loading }"
            :disabled="code.length !== 6 || loading"
            @click="submit"
          >
            {{ loading ? t('hub.pairingVerifying') : t('hub.pairingConfirm') }}
          </button>

          <!-- 切换认证方式：生物认证是便捷方式，可随时切过去（未绑定时父组件提示） -->
          <div class="text-center mt-4">
            <button
              type="button"
              class="text-[var(--font-size-sm)] underline underline-offset-2 transition-colors active:opacity-70"
              style="color: var(--mobile-text-secondary)"
              :disabled="loading"
              @click="emit('switch')"
            >
              {{ t('hub.switchToBiometric') }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script lang="ts">
// 模块级计数器：<script setup> 的顶层变量每个实例都会重置，重复 id 会让
// aria-labelledby 指向别的弹窗标题。
let pairingDialogUid = 0
</script>

<script setup lang="ts">
/**
 * 配对码输入弹窗（自旧宿主 `src/components/PairingInput.vue` 原样迁入插件）
 *
 * 契约与旧实现逐字一致：6 位码格 + 自带数字键盘（规避输入法遮挡）、
 * 关闭重置、`submit/close/switch` 三事件。
 * 差异：文案改由本域 i18n（`hub.*`）取，不再读宿主 `mobile.pairing.*`。
 */
import { onUnmounted, ref, watch } from 'vue'
import { useHostPage } from '../useHostPage'
import { useDialogA11y } from './ui/useDialogA11y'

const ctrl = useHostPage()
const t = ctrl.t

const props = defineProps<{
  modelValue: boolean
  loading?: boolean
  error?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  submit: [code: string]
  /** 用户手动关闭弹窗（点击 X） */
  close: []
  /** 请求切换到生物认证 */
  switch: []
}>()

const code = ref('')
const titleId = `bc-pairing-title-${++pairingDialogUid}`
const hintId = `bc-pairing-hint-${++pairingDialogUid}`

/**
 * 物理键盘优先：数字键直接填格、Backspace 退格、Delete 清除、Enter 提交。
 * 自带数字键盘仍保留——软键盘会遮挡输入框，键盘输入面在移动端不是唯一入口。
 */
function onPhysicalKey(event: KeyboardEvent): void {
  if (!props.modelValue || props.loading) return
  // 快捷键 / 输入法组合键不是配对码输入，不能吞掉宿主或其他控件的按键
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.key >= '0' && event.key <= '9') {
    event.preventDefault()
    pressKey(event.key)
    return
  }
  if (event.key === 'Backspace') {
    event.preventDefault()
    backspace()
    return
  }
  if (event.key === 'Delete') {
    event.preventDefault()
    clearCode()
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    submit()
  }
}

const { panelRef } = useDialogA11y({
  open: () => props.modelValue,
  onDismiss: close,
  dismissible: () => !props.loading,
  initialFocus: () =>
    panelRef.value?.querySelector<HTMLElement>('[data-testid="mobile-pairing-key-1"]') ?? null,
})

// 弹窗关闭时重置
watch(
  () => props.modelValue,
  (value) => {
    if (value) {
      window.addEventListener('keydown', onPhysicalKey)
      return
    }
    window.removeEventListener('keydown', onPhysicalKey)
    code.value = ''
  },
  { immediate: true },
)

onUnmounted(() => {
  window.removeEventListener('keydown', onPhysicalKey)
})

function pressKey(key: string) {
  if (code.value.length < 6) {
    code.value += key
  }
}

function backspace() {
  code.value = code.value.slice(0, -1)
}

function clearCode() {
  code.value = ''
}

function close() {
  code.value = ''
  emit('update:modelValue', false)
  emit('close')
}

function submit() {
  if (code.value.length === 6) {
    emit('submit', code.value)
  }
}
</script>

<style scoped>
.pairing-panel {
  --cell-w: clamp(2.5rem, 3rem, 3.5rem);
  --cell-h: clamp(2.75rem, 3.5rem, 4rem);
  --cell-font: clamp(1.25rem, 1.5rem, 1.75rem);
  --key-h: clamp(2.75rem, 3.5rem, 4rem);
  --key-font: clamp(1rem, 1.25rem, 1.5rem);
  --key-gap: clamp(0.5rem, 0.75rem, 1rem);

  position: relative;
  width: 100%;
  max-width: clamp(280px, 384px, 440px);
  background: var(--mobile-bg-card);
  border: 1px solid var(--mobile-border);
  border-radius: var(--bc-radius-card);
  padding: clamp(1rem, 1.5rem, 2rem);
  margin: 1rem 0;
}

.code-cells {
  display: flex;
  justify-content: center;
  gap: var(--key-gap);
  margin-bottom: 1.5rem;
}

.code-cell {
  width: var(--cell-w);
  height: var(--cell-h);
  background: var(--mobile-bg-primary);
  border: 1px solid var(--mobile-border);
  border-radius: 0.5rem;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--cell-font);
  font-weight: 700;
}

.code-cell--filled {
  color: var(--mobile-accent);
  border-color: var(--mobile-accent);
  background: var(--mobile-accent-muted);
}

.code-cell--empty {
  color: var(--mobile-text-muted);
}

.keypad {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--key-gap);
  margin-bottom: 1rem;
}

.key-btn {
  height: var(--key-h);
  background: var(--mobile-bg-primary);
  border: 1px solid var(--mobile-border);
  border-radius: var(--bc-radius-control);
  font-size: var(--key-font);
  font-weight: 500;
  color: var(--mobile-text-primary);
  cursor: pointer;
  transition: background-color var(--bc-dur-fast) var(--bc-ease);
  display: flex;
  align-items: center;
  justify-content: center;
}

.key-btn:active {
  background: var(--mobile-group-row-active);
}

.key-btn--small-text {
  font-size: var(--font-size-sm);
  color: var(--mobile-text-secondary);
}

.key-btn--icon {
  color: var(--mobile-text-secondary);
}

.key-icon {
  width: clamp(1.25rem, 1.5rem, 1.75rem);
  height: clamp(1.25rem, 1.5rem, 1.75rem);
}

/* 确认是这一步的主操作：实底 accent。原先用「主色描边 + 主色字」的次级形态，
   一屏里最像按钮的东西反而点不得，用户会先去找那个描边框 */
.submit-btn {
  width: 100%;
  background: var(--mobile-accent);
  color: var(--mobile-text-on-accent);
  padding: clamp(0.625rem, 0.75rem, 0.875rem) 0;
  border-radius: var(--bc-radius-control);
  font-size: var(--font-size-base);
  font-weight: 500;
  cursor: pointer;
  transition: opacity var(--bc-dur-fast) var(--bc-ease);
}

.submit-btn:active {
  opacity: 0.8;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
