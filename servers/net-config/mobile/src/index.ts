/**
 * 远程服务前端入口（移动端）— 宿主壳运行面
 *
 * 注册 i18n 消息后经 `ui.registerSurface` 注册整页运行面。配置读写全部走本插件
 * 命令面（`net-config.relay.*` / `net-config.wan-policy.*`），移动端不另造第二份
 * relay 配置存储；其他应用经互调 api 读取本中心。
 */
import NetConfigView from './components/NetConfigView.vue'
import { messages } from './i18n'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'

let activeLogger: PluginContext['logger'] | null = null

export async function activate(context: PluginContext): Promise<void> {
  for (const [locale, msgs] of Object.entries(messages)) {
    context.i18n.registerMessages(locale, { ...msgs })
  }

  context.ui.registerSurface({ component: NetConfigView })
  activeLogger = context.logger
  activeLogger.info('[Remote Services] plugin activated (mobile)')
}

export async function deactivate(): Promise<void> {
  activeLogger?.info('[Remote Services] plugin deactivated (mobile)')
  activeLogger = null
}