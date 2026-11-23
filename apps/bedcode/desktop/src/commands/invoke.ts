import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { BedcodeCommandId } from './index'

/**
 * 前端唯一的命令调用入口。
 *
 * 只做三件事：把命令 id 收窄到生成物的联合类型、透传参数、把结果类型交给调用方。
 * 不改通道（仍走 `ctx.commands.execute` → 宿主注入的 appInvoke，令牌在宿主侧绑定
 * 本 app）、不碰令牌、不吞异常——失败必须让调用方按原有分支处理。
 *
 * 返回类型缺省 `any` 与既有命令通道一致：回执是跨 wasm 的 JSON，具体形状由各调用
 * 点按需断言（`invokeCommand<Foo>(...)`）；这里若强推 `unknown`，等于把全部调用点
 * 的类型收窄都压进本次迁移，超出命令真源收敛的边界。
 */
export function invokeCommand<T = any>(
  ctx: Pick<PluginContext, 'commands'>,
  id: BedcodeCommandId,
  ...args: unknown[]
): Promise<T> {
  return ctx.commands.execute(id, ...args) as Promise<T>
}
