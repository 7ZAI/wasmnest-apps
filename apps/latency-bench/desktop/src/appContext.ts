/**
 * Latency Bench app 直连上下文（独立挂载包形态）
 *
 * 页面经 `inject('pluginContext')` 取数；本 app 只用命令面（bench.noop /
 * bench.echo），其余 env 能力不透出——测量仪不需要存储 / 事件 / i18n，
 * 少透出 = 少一个被误用的面。
 */
import type { AppMountEnv } from './entry'

/** Bench 页面注入的上下文（只含命令面） */
export interface BenchAppContext {
  id: string
  commands: {
    /** 调本 app 插件面命令（appInvoke 直通，宿主按 contributes.commands 分派） */
    execute(command: string, args?: Record<string, unknown>): Promise<unknown>
  }
}

/** 创建 app 直连上下文（entry.ts mount 前调用，经 app.provide 全局注入） */
export function createAppContext(env: AppMountEnv): BenchAppContext {
  return {
    id: env.appId,
    commands: {
      async execute(command: string, args?: Record<string, unknown>) {
        return env.appInvoke(command, args ?? {})
      },
    },
  }
}
