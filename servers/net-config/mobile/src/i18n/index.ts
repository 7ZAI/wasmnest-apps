/**
 * 远程服务（移动端）翻译消息汇总
 *
 * 通过 ES module 静态导入，构建期内联进 bundle；编译期校验语言文件完整性。
 * 注册时宿主自动加插件 ID 前缀（`com.wasmnest.net-config.<key>`）。
 */
import type { MessageSchema } from './messages'
import zhCN from './zh-CN'
import en from './en'

export type { MessageSchema }

export const messages: Record<string, MessageSchema> = {
  'zh-CN': zhCN,
  en,
}