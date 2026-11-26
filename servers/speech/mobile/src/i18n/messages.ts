/**
 * Speech（移动端）i18n 消息类型
 *
 * 键集合由 zh-CN 与 en 共同维护；测试逐键比对，缺失或多出都失败。
 * 注册时宿主自动加插件 ID 前缀（`com.wasmnest.speech.`）。
 */
export type MessageSchema = Record<string, string>
