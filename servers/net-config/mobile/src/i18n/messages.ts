/**
 * 远程服务（移动端）i18n 消息类型。
 *
 * 文案主体与桌面端共用同一份 key 语义；移动端另有扫码导入补充键。这里用
 * `Record<string, string>` 承接，避免把桌面 schema 的字段清单在本端复制一遍。
 */
export type MessageSchema = Record<string, string>

export type Messages = MessageSchema