import { computed, ref } from 'vue'
import type { ComputedRef } from 'vue'
import { COMMANDS } from '@/commands'

export const VOICE_INPUT_SETTING_KEY = 'settings.voiceInput.enabled'
export const VOICE_AUTO_INSERT_SETTING_KEY = 'settings.voiceInput.autoInsert'

export interface VoiceInputSettingsEnv {
  appStorageGet: <T = unknown>(key: string) => Promise<T | undefined>
  appStorageSet: (key: string, value: unknown) => Promise<void>
  appInvoke?: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
}

const enabled = ref(true)
const autoInsert = ref(false)
const serviceRegistered = ref<boolean | null>(null)
const settingsLoaded = ref(false)
let loadPromise: Promise<void> | null = null
let probePromise: Promise<void> | null = null

export function useVoiceInputSettings(): {
  enabled: ComputedRef<boolean>
  autoInsert: ComputedRef<boolean>
  serviceRegistered: ComputedRef<boolean | null>
  terminalVoiceEnabled: ComputedRef<boolean>
  ready: ComputedRef<boolean>
} {
  return {
    enabled: computed(() => enabled.value),
    autoInsert: computed(() => autoInsert.value),
    serviceRegistered: computed(() => serviceRegistered.value),
    terminalVoiceEnabled: computed(
      () => settingsLoaded.value && serviceRegistered.value === true && enabled.value,
    ),
    ready: computed(() => settingsLoaded.value && serviceRegistered.value !== null),
  }
}

async function readBoolean(
  env: VoiceInputSettingsEnv,
  key: string,
  fallback: boolean,
): Promise<boolean> {
  try {
    const stored = await env.appStorageGet<boolean>(key)
    return typeof stored === 'boolean' ? stored : fallback
  } catch {
    return fallback
  }
}

export async function refreshVoiceInputService(env: VoiceInputSettingsEnv | null): Promise<void> {
  const appInvoke = env?.appInvoke
  if (!appInvoke) {
    serviceRegistered.value = false
    return
  }
  if (probePromise) return probePromise
  probePromise = (async () => {
    try {
      const result = await appInvoke<{
        ok?: boolean
        registered?: boolean
      }>(COMMANDS.SESSION_VOICE_PROBE)
      serviceRegistered.value = result?.ok === true && result.registered === true
    } catch {
      serviceRegistered.value = false
    } finally {
      probePromise = null
    }
  })()
  return probePromise
}

export function loadVoiceInputSettings(env: VoiceInputSettingsEnv | null): Promise<void> {
  if (settingsLoaded.value) return Promise.resolve()
  if (loadPromise) return loadPromise
  if (!env) {
    settingsLoaded.value = true
    serviceRegistered.value = false
    return Promise.resolve()
  }
  loadPromise = (async () => {
    const [storedEnabled, storedAutoInsert] = await Promise.all([
      readBoolean(env, VOICE_INPUT_SETTING_KEY, true),
      readBoolean(env, VOICE_AUTO_INSERT_SETTING_KEY, false),
    ])
    enabled.value = storedEnabled
    autoInsert.value = storedAutoInsert
    settingsLoaded.value = true
    await refreshVoiceInputService(env)
  })().finally(() => {
    loadPromise = null
  })
  return loadPromise
}

export async function setVoiceInputEnabled(
  env: VoiceInputSettingsEnv | null,
  next: boolean,
): Promise<void> {
  if (next && serviceRegistered.value !== true) {
    throw new Error('voice-service-unregistered')
  }
  const previous = enabled.value
  enabled.value = next
  settingsLoaded.value = true
  if (!env) return
  try {
    await env.appStorageSet(VOICE_INPUT_SETTING_KEY, next)
    if (!next && env.appInvoke) {
      await env.appInvoke(COMMANDS.SESSION_VOICE_CANCEL)
    }
  } catch (error) {
    enabled.value = previous
    throw error
  }
}

export async function setVoiceInputAutoInsert(
  env: VoiceInputSettingsEnv | null,
  next: boolean,
): Promise<void> {
  const previous = autoInsert.value
  autoInsert.value = next
  if (!env) return
  try {
    await env.appStorageSet(VOICE_AUTO_INSERT_SETTING_KEY, next)
  } catch (error) {
    autoInsert.value = previous
    throw error
  }
}
