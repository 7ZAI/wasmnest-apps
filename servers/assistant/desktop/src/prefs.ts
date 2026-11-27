/**
 * 桌面端界面偏好适配
 *
 * `appStorage` 已按 appId 隔离；读取失败回落整页形态，写入失败交给设置页显性提示。
 */
import type { NestPrefsAdapter, NestPreferences } from '@nest-shared/ui/prefs'

const PREFS_KEY = 'nest.prefs'

interface StoragePort {
  appStorageGet: <T = unknown>(key: string) => Promise<T | undefined>
  appStorageSet: (key: string, value: unknown) => Promise<void>
}

export function createDesktopPrefs(storage: StoragePort): NestPrefsAdapter {
  return {
    async read(): Promise<NestPreferences | null> {
      try {
        return (await storage.appStorageGet<NestPreferences>(PREFS_KEY)) ?? null
      } catch (error) {
        console.warn('[nest] 界面偏好读取失败：', error)
        return null
      }
    },
    async write(value: NestPreferences): Promise<void> {
      const current = await storage.appStorageGet<NestPreferences>(PREFS_KEY)
      await storage.appStorageSet(PREFS_KEY, { ...current, ...value })
    },
  }
}