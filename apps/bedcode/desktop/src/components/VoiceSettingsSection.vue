<template>
  <div
    class="flex flex-col gap-4 bg-[var(--bg-card)] border border-[var(--border)] rounded-[10px] px-5 py-3.5"
    data-testid="voice-settings-section"
  >
    <div class="flex items-center justify-between gap-6">
      <div class="flex-1 min-w-0">
        <p class="text-[calc(13px*var(--ui-scale))] text-[var(--text-primary)]">
          {{ t('voice.settings.enable') }}
        </p>
        <p class="mt-1 text-xs text-[var(--text-tertiary)] leading-relaxed">
          {{
            serviceRegistered === false
              ? t('voice.settings.notRegisteredHint')
              : t('voice.settings.hint')
          }}
        </p>
      </div>

      <label class="voice-switch shrink-0" :class="{ 'is-busy': saving === 'enable' }">
        <input
          type="checkbox"
          class="voice-switch-input"
          :checked="terminalVoiceEnabled"
          :disabled="saving !== null || serviceRegistered === null"
          data-testid="voice-settings-toggle"
          @change="onToggle"
        />
        <span class="voice-switch-track" aria-hidden="true">
          <span class="voice-switch-thumb"></span>
        </span>
      </label>
    </div>

    <div class="flex items-center justify-between gap-6 border-t border-[var(--border)] pt-4">
      <div class="flex-1 min-w-0">
        <p class="text-[calc(13px*var(--ui-scale))] text-[var(--text-primary)]">
          {{ t('voice.settings.autoInsert') }}
        </p>
        <p class="mt-1 text-xs text-[var(--text-tertiary)] leading-relaxed">
          {{ t('voice.settings.autoInsertHint') }}
        </p>
      </div>

      <label class="voice-switch shrink-0" :class="{ 'is-busy': saving === 'autoInsert' }">
        <input
          type="checkbox"
          class="voice-switch-input"
          :checked="autoInsert"
          :disabled="saving !== null"
          data-testid="voice-auto-insert-toggle"
          @change="onAutoInsertToggle"
        />
        <span class="voice-switch-track" aria-hidden="true">
          <span class="voice-switch-thumb"></span>
        </span>
      </label>
    </div>
  </div>
</template>

<script setup lang="ts">
import { inject, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { useAppI18n } from '@/composables/useAppI18n'
import {
  loadVoiceInputSettings,
  refreshVoiceInputService,
  setVoiceInputAutoInsert,
  setVoiceInputEnabled,
  useVoiceInputSettings,
} from '@/composables/useVoiceInputSettings'
import type { AppMountEnv } from '@/entry'

const env = inject<AppMountEnv | null>('appEnv', null)
const t = useAppI18n()
const { autoInsert, serviceRegistered, terminalVoiceEnabled } = useVoiceInputSettings()
const saving = ref<'enable' | 'autoInsert' | null>(null)

async function onToggle(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const next = input.checked
  if (next && serviceRegistered.value !== true) {
    input.checked = terminalVoiceEnabled.value
    toast.info(t('voice.settings.notRegistered'))
    return
  }
  saving.value = 'enable'
  try {
    await setVoiceInputEnabled(env, next)
  } catch {
    toast.error(t('voice.settings.saveFailed'))
  } finally {
    saving.value = null
  }
}

async function onAutoInsertToggle(event: Event): Promise<void> {
  const next = (event.target as HTMLInputElement).checked
  saving.value = 'autoInsert'
  try {
    await setVoiceInputAutoInsert(env, next)
  } catch {
    toast.error(t('voice.settings.saveFailed'))
  } finally {
    saving.value = null
  }
}

onMounted(() => {
  void loadVoiceInputSettings(env)
  void refreshVoiceInputService(env)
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
