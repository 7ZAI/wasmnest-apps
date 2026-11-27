<template>
  <!-- 分组正文：外层 <section> 与标题由设置页统一渲染 -->
  <div
    class="bg-[var(--bg-card)] border border-[var(--border)] rounded-[10px] px-5 py-3.5 flex items-center justify-between gap-6"
    data-testid="voice-settings-section"
  >
    <div class="flex-1 min-w-0">
      <p class="text-[calc(13px*var(--ui-scale))] text-[var(--text-primary)]">
        {{ t('voice.settings.enable') }}
      </p>
      <p class="mt-1 text-xs text-[var(--text-tertiary)] leading-relaxed">
        {{ t('voice.settings.hint') }}
      </p>
    </div>

    <!-- 原生 checkbox + 自绘轨道：键盘 / 屏幕阅读器语义由原生控件承担，
         视觉样式只作用于轨道与滑块 -->
    <label class="voice-switch shrink-0" :class="{ 'is-busy': saving }">
      <input
        type="checkbox"
        class="voice-switch-input"
        :checked="enabled"
        :disabled="saving"
        data-testid="voice-settings-toggle"
        @change="onToggle"
      />
      <span class="voice-switch-track" aria-hidden="true">
        <span class="voice-switch-thumb"></span>
      </span>
    </label>
  </div>
</template>

<script setup lang="ts">
/**
 * 设置页「语音输入」分组正文
 *
 * 开关持久化在插件私有 KV，与终端状态栏按钮共享模块级状态；开关关闭时
 * 按钮不显示（功能确实不可用，而不是按钮点了没反应）。
 */
import { inject, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { useAppI18n } from '@/composables/useAppI18n'
import {
  loadVoiceInputSettings,
  setVoiceInputEnabled,
  useVoiceInputSettings,
} from '@/composables/useVoiceInputSettings'
import type { AppMountEnv } from '@/entry'

const env = inject<AppMountEnv | null>('appEnv', null)
const t = useAppI18n()
const { enabled } = useVoiceInputSettings()
const saving = ref(false)

async function onToggle(event: Event): Promise<void> {
  const next = (event.target as HTMLInputElement).checked
  saving.value = true
  try {
    await setVoiceInputEnabled(env, next)
  } catch {
    toast.error(t('voice.settings.saveFailed'))
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void loadVoiceInputSettings(env)
})
</script>

<style scoped>
.voice-switch {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}

.voice-switch.is-busy {
  cursor: wait;
}

.voice-switch-input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  clip-path: inset(50%);
  overflow: hidden;
  white-space: nowrap;
}

.voice-switch-track {
  position: relative;
  width: 36px;
  height: 20px;
  border-radius: 999px;
  background: var(--bg-input);
  border: 1px solid var(--border-strong);
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.voice-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--text-tertiary);
  transition:
    transform 0.15s ease,
    background-color 0.15s ease;
}

.voice-switch-input:checked + .voice-switch-track {
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.voice-switch-input:checked + .voice-switch-track .voice-switch-thumb {
  background: var(--color-primary-contrast);
  transform: translateX(16px);
}

.voice-switch-input:focus-visible + .voice-switch-track {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.voice-switch-input:disabled + .voice-switch-track {
  opacity: 0.55;
}

@media (prefers-reduced-motion: reduce) {
  .voice-switch-track,
  .voice-switch-thumb {
    transition: none;
  }
}
</style>