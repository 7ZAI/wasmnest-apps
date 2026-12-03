/**
 * Speech 插件入口（移动端）— 宿主壳运行面
 *
 * 注册 i18n 后先初始化应用自持的凭据密钥（幂等），再注册整页运行面。
 * 移动端没有本地识别能力，运行面做远端供应商配置、就绪探测、页内录音测试
 * 与元数据记录；识别由其他应用经跨应用调用面发起。
 */
import SpeechSurface from './components/SpeechSurface.vue'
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
      context.logger.warn('[Speech] replaced an unreadable persisted credential key')
    }
    const result = await context.commands.execute('speech.crypto-init', {
      keyHex: key.keyHex,
    })
    if (result && typeof result === 'object' && result.ok === false) {
      cryptoInitError.value =
        typeof result.error?.message === 'string' ? result.error.message : 'crypto init failed'
      context.logger.warn(`[Speech] credential key init failed: ${cryptoInitError.value}`)
    } else {
      cryptoInitError.value = null
    }
  } catch (cause) {
    credentialKeyPersisted.value = false
    cryptoInitError.value = cause instanceof Error ? cause.message : String(cause)
    context.logger.warn(`[Speech] credential key init failed: ${cryptoInitError.value}`)
  }

  context.ui.registerSurface({ component: SpeechSurface })

  activeLogger = context.logger
  activeLogger.info('[Speech] plugin activated (mobile, remote-only)')
}

export async function deactivate(): Promise<void> {
  activeLogger?.info('[Speech] plugin deactivated (mobile)')
  activeLogger = null
}
