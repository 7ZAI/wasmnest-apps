/**
 * 远程服务（移动端）页面上下文
 *
 * 页面经 `inject('pluginContext')` 取到宿主注入的移动插件上下文，这里窄化为
 * 配置中心需要的命令 / i18n 两面。WAN 注册表在移动端没有 `plugin_list_loaded`
 * 宿主命令可用，因此不注入 hostInvoke：行名回退插件 id，不伪造宿主事实。
 */
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'

export interface NetConfigContext {
  id: string
  appInvoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>
  i18n: {
    t(key: string, params?: Record<string, unknown>): string
  }
  locale(): string
}

export function createNetConfigContext(context: PluginContext): NetConfigContext {
  return {
    id: context.id,
    appInvoke: (command, args) => context.commands.execute(command, args ?? null),
    i18n: {
      t: (key, params) => context.i18n.t(key, params),
    },
    // 移动 SDK 没有 locale getter；页面文案走宿主 i18n 当前语言，无需本地判断。
    locale: () => document.documentElement.lang || 'zh-CN',
  }
}