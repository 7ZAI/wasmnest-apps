<template>
  <Teleport to="body">
    <Transition name="wb-settings">
      <div
        v-if="open"
        id="files-code-settings"
        ref="panelEl"
        class="wb-code-settings"
        role="dialog"
        aria-modal="false"
        :aria-label="t('project.codeSettings.title')"
        :style="{ left: `${position.left}px`, top: `${position.top}px` }"
        data-testid="code-settings-panel"
      >
        <div class="wb-settings-title">{{ t('project.codeSettings.title') }}</div>

        <section class="wb-settings-section">
          <div class="wb-settings-label">{{ t('project.codeSettings.theme') }}</div>
          <div
            class="wb-theme-grid"
            role="radiogroup"
            :aria-label="t('project.codeSettings.theme')"
            data-testid="code-settings-theme"
            @keydown="onThemeKeydown"
          >
            <button
              v-for="option in themeOptions"
              :key="option.id"
              type="button"
              class="wb-theme-option"
              :class="{ 'wb-theme-option--active': settings.themeId === option.id }"
              role="radio"
              :aria-checked="settings.themeId === option.id"
              :tabindex="settings.themeId === option.id ? 0 : -1"
              :data-theme-id="option.id"
              @click="emit('patch', { themeId: option.id })"
            >
              <span class="wb-theme-swatch" aria-hidden="true">
                <span :style="{ background: option.colors.light.background }"></span>
                <span :style="{ background: option.colors.dark.background }"></span>
              </span>
              <span class="wb-theme-name">{{ t(option.labelKey) }}</span>
            </button>
          </div>
        </section>

        <section class="wb-settings-section">
          <div class="wb-settings-label">{{ t('project.codeSettings.fontFamily') }}</div>
          <div
            class="wb-segmented"
            role="radiogroup"
            :aria-label="t('project.codeSettings.fontFamily')"
          >
            <button
              v-for="family in FONT_FAMILY_CHOICES"
              :key="family"
              type="button"
              class="wb-segmented-item"
              :class="{ 'wb-segmented-item--active': settings.fontFamily === family }"
              role="radio"
              :aria-checked="settings.fontFamily === family"
              :data-testid="`code-settings-font-${family}`"
              @click="emit('patch', { fontFamily: family })"
            >
              {{ t(FONT_FAMILY_LABEL_KEYS[family]) }}
            </button>
          </div>
        </section>

        <section class="wb-settings-section">
          <AppNumberField
            :model-value="settings.fontSize"
            :label="t('project.codeSettings.fontSize')"
            :min="10"
            :max="20"
            :step="1"
            testid="code-settings-font-size"
            @update:model-value="onFontSize"
          />
        </section>

        <section class="wb-settings-section">
          <div class="wb-settings-label">{{ t('project.codeSettings.tabSize') }}</div>
          <div
            class="wb-segmented"
            role="radiogroup"
            :aria-label="t('project.codeSettings.tabSize')"
          >
            <button
              v-for="size in TAB_SIZE_CHOICES"
              :key="size"
              type="button"
              class="wb-segmented-item"
              :class="{ 'wb-segmented-item--active': settings.tabSize === size }"
              role="radio"
              :aria-checked="settings.tabSize === size"
              :data-testid="`code-settings-tab-${size}`"
              @click="emit('patch', { tabSize: size })"
            >
              {{ size }}
            </button>
          </div>
        </section>

        <section class="wb-settings-section wb-settings-toggles">
          <div data-testid="code-settings-wrap">
            <Toggle
              :model-value="settings.wordWrap"
              :label="t('project.codeSettings.wordWrap')"
              @update:model-value="emit('patch', { wordWrap: $event })"
            />
          </div>
          <div data-testid="code-settings-line-numbers">
            <Toggle
              :model-value="settings.lineNumbers"
              :label="t('project.codeSettings.lineNumbers')"
              @update:model-value="emit('patch', { lineNumbers: $event })"
            />
          </div>
          <div data-testid="code-settings-highlight">
            <Toggle
              :model-value="settings.highlight"
              :label="t('project.codeSettings.highlight')"
              @update:model-value="emit('patch', { highlight: $event })"
            />
          </div>
        </section>

        <div class="wb-settings-footer">
          <button
            type="button"
            class="wb-btn-ghost"
            data-testid="code-settings-reset"
            @click="emit('reset')"
          >
            {{ t('project.codeSettings.reset') }}
          </button>
        </div>

        <div class="wb-settings-workdir" data-testid="code-settings-workdir">
          <span class="wb-settings-label">{{ t('project.codeSettings.workdir') }}</span>
          <span class="wb-settings-workdir-path" :title="workingDir">{{ workingDir }}</span>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 代码显示设置浮层
 *
 * 非模态：打开时代码区仍然可见，改字号 / 主题能立即看到效果。主题用色块
 * radiogroup，字号复用自绘数字字段，Tab 宽度用三段按钮组，其余为开关。
 */
import { computed, inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import AppNumberField from '@/components/ui/AppNumberField.vue'
import Toggle from '@/components/Toggle.vue'
import { useDismissablePopover } from '@/composables/useDismissablePopover'
import { CODE_THEME_OPTIONS, type CodeThemeId } from '@/utils/projects/codeThemes'
import {
  FONT_FAMILY_CHOICES,
  TAB_SIZE_CHOICES,
  type CodeFontFamily,
  type CodeViewerSettings,
} from '@/utils/projects/codeViewerSettings'

const props = defineProps<{
  open: boolean
  /** 锚点按钮的视口矩形；null 时落在左上角 */
  anchorRect: { left: number; top: number; right: number; bottom: number } | null
  workingDir: string
  settings: CodeViewerSettings
}>()

const emit = defineEmits<{
  close: []
  patch: [value: Partial<Omit<CodeViewerSettings, 'schemaVersion'>>]
  reset: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const themeOptions = CODE_THEME_OPTIONS
const FONT_FAMILY_LABEL_KEYS: Record<CodeFontFamily, string> = {
  vscode: 'project.codeSettings.fontFamilyVscode',
  system: 'project.codeSettings.fontFamilySystem',
  ligatures: 'project.codeSettings.fontFamilyLigatures',
}
const panelEl = ref<HTMLElement | null>(null)
const position = ref({ left: 8, top: 8 })

function reposition(): void {
  const rect = props.anchorRect
  if (!rect) {
    position.value = { left: 8, top: 8 }
    return
  }
  const el = panelEl.value
  const width = el?.offsetWidth || 300
  const height = el?.offsetHeight || 420
  const margin = 8

  let left = rect.right - width
  let top = rect.bottom + 4
  if (top + height > window.innerHeight - margin) top = rect.top - height - 4
  left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - width - margin))
  top = Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - height - margin))
  position.value = { left, top }
}

function focusFirstControl(): void {
  const target = panelEl.value?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
  target?.focus()
}

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    await nextTick()
    reposition()
    focusFirstControl()
  },
  { immediate: true },
)

const isOpen = computed(() => props.open)

useDismissablePopover({
  isOpen,
  onClose: () => emit('close'),
  inside: () => [panelEl.value],
})

function onThemeKeydown(event: KeyboardEvent): void {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
    return
  }
  event.preventDefault()
  const ids = themeOptions.map((option) => option.id)
  const current = Math.max(0, ids.indexOf(props.settings.themeId))
  let next = current
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
    next = (current - 1 + ids.length) % ids.length
  else if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
    next = (current + 1) % ids.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = ids.length - 1
  emit('patch', { themeId: ids[next] as CodeThemeId })
  void nextTick(() => {
    panelEl.value?.querySelectorAll<HTMLElement>('[role="radio"]')?.[next]?.focus()
  })
}

function onFontSize(value: number | null): void {
  if (value === null) return
  emit('patch', { fontSize: Math.min(20, Math.max(10, Math.round(value))) })
}
</script>

<style scoped>
.wb-code-settings {
  position: fixed;
  z-index: 45;
  width: min(300px, calc(100vw - 16px));
  max-height: min(60vh, calc(100vh - 16px));
  overflow-y: auto;
  padding: 10px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 16px 32px color-mix(in srgb, #000 26%, transparent);
}

.wb-settings-title {
  padding: 2px 4px 8px;
  color: var(--text-primary);
  font-size: calc(12.5px * var(--ui-scale));
  font-weight: 600;
}

.wb-settings-section {
  padding: 6px 4px;
}

.wb-settings-label {
  margin-bottom: 6px;
  color: var(--text-secondary);
  font-size: calc(11.5px * var(--ui-scale));
}

.wb-theme-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.wb-theme-option {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
}

.wb-theme-option:hover {
  background: var(--bg-hover);
}

.wb-theme-option--active {
  border-color: var(--color-primary);
  color: var(--text-primary);
}

.wb-theme-option:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.wb-theme-swatch {
  display: flex;
  width: 24px;
  height: 12px;
  flex-shrink: 0;
  border-radius: 3px;
  overflow: hidden;
  border: 1px solid var(--border);
}

.wb-theme-swatch span {
  flex: 1;
}

.wb-theme-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(11px * var(--ui-scale));
}

.wb-segmented {
  display: flex;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}

.wb-segmented-item {
  flex: 1;
  height: calc(26px * var(--ui-scale));
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font-size: calc(11.5px * var(--ui-scale));
}

.wb-segmented-item + .wb-segmented-item {
  border-left: 1px solid var(--border);
}

.wb-segmented-item--active {
  background: var(--bg-hover);
  color: var(--text-primary);
  box-shadow: inset 0 -2px 0 var(--color-primary);
}

.wb-segmented-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.wb-settings-toggles {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wb-settings-footer {
  display: flex;
  justify-content: flex-end;
  padding: 6px 4px;
  border-top: 1px solid var(--border);
}

.wb-settings-workdir {
  display: flex;
  gap: 8px;
  min-width: 0;
  padding: 6px 4px 2px;
  border-top: 1px solid var(--border);
}

.wb-settings-workdir .wb-settings-label {
  margin-bottom: 0;
  flex-shrink: 0;
}

.wb-settings-workdir-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-tertiary);
  font-family: 'Fira Code', 'Consolas', monospace;
  font-size: calc(10.5px * var(--ui-scale));
}

.wb-settings-enter-active,
.wb-settings-leave-active {
  transition:
    opacity 120ms ease,
    transform 120ms ease;
}

.wb-settings-enter-from,
.wb-settings-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .wb-settings-enter-active,
  .wb-settings-leave-active {
    transition: none;
  }
}
</style>
