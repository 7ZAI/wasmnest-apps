/**
 * 终端语音输入开关（应用设置）
 *
 * 开关属于本应用的产品设置：持久化走插件私有 KV（`appStorageGet/Set`），
 * 终端状态栏按钮与设置页共享同一份模块级状态。读取失败保持默认开启，
 * 写入失败回滚并显性上抛——不出现「看着关掉了其实没存」。
 */

import { computed, ref } from 'vue'
import type { ComputedRef } from 'vue'
import { COMMANDS } from '@/commands'

/** 插件私有 KV 键 */
export const VOICE_INPUT_SETTING_KEY = 'settings.voiceInput.enabled'

export interface VoiceInputSettingsEnv {
  appStorageGet: <T = unknown>(key: string) => Promise<T | undefined>
  appStorageSet: (key: string, value: unknown) => Promise<void>
  /** 关闭开关时取消进行中的语音会话（后端命令通道） */
  appInvoke?: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
}

/** 模块级真源（TerminalWindowView / 设置页共享；测试经 vi.resetModules 隔离） */
const enabled = ref(true)
const ready = ref(false)
let loadPromise: Promise<void> | null = null

/** 读数（默认开启；加载完成前 `ready=false`，按钮不渲染避免闪现） */
export function useVoiceInputSettings(): {
  enabled: ComputedRef<boolean>
  ready: ComputedRef<boolean>
} {
  return {
    enabled: computed(() => enabled.value),
    ready: computed(() => ready.value),
  }
}

/**
 * 读取持久化开关（幂等；无 env 的预览 / 单测环境按默认值就绪）
 *
 * 读取失败不回滚成关闭：用户没关过语音输入，默认开启才是安全的预期。
 */
export function loadVoiceInputSettings(env: VoiceInputSettingsEnv | null): Promise<void> {
  if (ready.value) return Promise.resolve()
  if (!env) {
    ready.value = true
    return Promise.resolve()
  }
  if (!loadPromise) {
    loadPromise = (async () => {
      try {
        const stored = await env.appStorageGet<boolean>(VOICE_INPUT_SETTING_KEY)
        if (typeof stored === 'boolean') enabled.value = stored
      } catch {
        // 读失败保留默认开启；设置页仍可写入，下一次读取会覆盖
      } finally {
        ready.value = true
        loadPromise = null
      }
    })()
  }
  return loadPromise
}

/**
 * 写入开关：先更新本地（按钮立刻响应），持久化失败回滚并抛出，
 * 由调用方提示「保存失败」。
 */
export async function setVoiceInputEnabled(
  env: VoiceInputSettingsEnv | null,
  next: boolean,
): Promise<void> {
  const previous = enabled.value
  enabled.value = next
  ready.value = true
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