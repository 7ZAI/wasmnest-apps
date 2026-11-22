/**
 * 代码显示设置（模块级单例）
 *
 * 设置是应用级偏好：所有项目、所有工作台实例共享一份。修改立即写内存让界面
 * 同步生效，250ms 节流落 KV；写失败保留内存效果并只提示一次，不阻断阅读。
 */
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import {
  CODE_SETTINGS_KEY,
  CODE_SETTINGS_SCHEMA_VERSION,
  DEFAULT_CODE_VIEWER_SETTINGS,
  sanitizeCodeViewerSettings,
  type CodeViewerSettings,
} from '@/utils/projects/codeViewerSettings'

const SAVE_DELAY_MS = 250

const settingsRef = ref<CodeViewerSettings>({ ...DEFAULT_CODE_VIEWER_SETTINGS })
const loadedRef = ref(false)

let activeContext: PluginContext | null = null
let loadingPromise: Promise<void> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let saveFailedNotified = false

function clearSaveTimer(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
}

async function flushSave(): Promise<void> {
  clearSaveTimer()
  const context = activeContext
  if (!context) return
  try {
    await context.storage.set(CODE_SETTINGS_KEY, { ...settingsRef.value })
  } catch (e) {
    console.warn('[Code Settings] save failed:', e)
    if (saveFailedNotified) return
    saveFailedNotified = true
    toast.error(context.i18n.t('project.codeSettings.saveFailed'))
  }
}

function scheduleSave(): void {
  clearSaveTimer()
  saveTimer = setTimeout(() => {
    saveTimer = null
    void flushSave()
  }, SAVE_DELAY_MS)
}

export function useCodeViewerSettings(context: PluginContext) {
  activeContext = context

  async function ensureLoaded(): Promise<void> {
    if (loadedRef.value) return
    if (loadingPromise) return loadingPromise

    loadingPromise = (async () => {
      try {
        const raw = await context.storage.get(CODE_SETTINGS_KEY)
        const { settings, repaired } = sanitizeCodeViewerSettings(raw)
        if (repaired.length > 0) {
          console.warn('[Code Settings] repaired fields:', repaired)
        }
        settingsRef.value = settings
      } catch (e) {
        console.warn('[Code Settings] read failed, using defaults:', e)
        settingsRef.value = { ...DEFAULT_CODE_VIEWER_SETTINGS }
      } finally {
        loadedRef.value = true
        loadingPromise = null
      }
    })()

    return loadingPromise
  }

  function patch(patchValue: Partial<Omit<CodeViewerSettings, 'schemaVersion'>>): void {
    settingsRef.value = {
      ...settingsRef.value,
      ...patchValue,
      schemaVersion: CODE_SETTINGS_SCHEMA_VERSION,
    }
    scheduleSave()
  }

  function resetToDefaults(): void {
    settingsRef.value = { ...DEFAULT_CODE_VIEWER_SETTINGS }
    scheduleSave()
  }

  return {
    settings: computed(() => settingsRef.value),
    loaded: loadedRef,
    ensureLoaded,
    patch,
    resetToDefaults,
    flush: flushSave,
  }
}

/** 测试隔离：恢复默认值、清空加载态与待写定时器 */
export function __resetCodeViewerSettingsForTest(): void {
  clearSaveTimer()
  settingsRef.value = { ...DEFAULT_CODE_VIEWER_SETTINGS }
  loadedRef.value = false
  activeContext = null
  loadingPromise = null
  saveFailedNotified = false
}
