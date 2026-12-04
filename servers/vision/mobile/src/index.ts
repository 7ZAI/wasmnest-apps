/**
 * Vision 插件入口（移动端）— 宿主壳运行面
 *
 * 注册 i18n 后先初始化应用自持的凭据密钥（幂等），再注册整页运行面。
 * 移动端没有本地视觉服务，运行面做国内供应商配置、就绪探测、页内测试识别
 * 与元数据记录；识别由本页或其他应用经跨应用调用面发起。
 */
import VisionSurface from './components/VisionSurface.vue'
import { messages } from './i18n'
import { credentialKeyPersisted, cryptoInitError } from './activation'
import { browserCredentialKeyStorage, resolveCredentialKey } from './utils/credentialKey'
import { randomHex } from './utils/random'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'

/** 激活期捕获的统一日志入口（deactivate 无 context 入参） */
let activeLogger: PluginContext['logger'] | null = null

export async function activate(context: PluginContext): Promise<void> {
  for (const [locale, msgs] of Object.entries(messages)) {
    context.i18n.registerMessages(locale, { ...msgs })
  }

  try {
    const key = resolveCredentialKey(browserCredentialKeyStorage(), () => randomHex(32))
    credentialKeyPersisted.value = key.persisted
    if (key.replaced) {
      context.logger.warn('[Vision] replaced an unreadable persisted credential key')
    }
    const result = await context.commands.execute('vision.crypto-init', {
      keyHex: key.keyHex,
    })
    if (result && typeof result === 'object' && result.ok === false) {
      cryptoInitError.value =
        typeof result.error?.message === 'string' ? result.error.message : 'crypto init failed'
      context.logger.warn(`[Vision] credential key init failed: ${cryptoInitError.value}`)
    } else {
      cryptoInitError.value = null
    }
  } catch (cause) {
    credentialKeyPersisted.value = false
    cryptoInitError.value = cause instanceof Error ? cause.message : String(cause)
    context.logger.warn(`[Vision] credential key init failed: ${cryptoInitError.value}`)
  }

  context.ui.registerSurface({ component: VisionSurface })

  activeLogger = context.logger
  activeLogger.info('[Vision] plugin activated (mobile, domestic remote providers)')
}

export async function deactivate(): Promise<void> {
  activeLogger?.info('[Vision] plugin deactivated (mobile)')
  activeLogger = null
}
