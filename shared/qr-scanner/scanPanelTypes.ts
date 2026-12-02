/**
 * 通用扫码面板的类型契约
 *
 * 文案与载荷校验都由调用方注入：面板不认任何应用的载荷格式，也不绑定具体
 * i18n key，多个应用可以共用同一实现。
 */

/** 校验结论：ok = 本应用载荷；not-target = 其它码（继续扫描）；其余为显性失败 */
export type ScanValidation = 'ok' | 'not-target' | 'malformed' | 'unsupported-version' | 'invalid'

/** 面板展示文案（由调用方按自己的 i18n 体系翻译后注入） */
export interface ScanPanelCopy {
  title: string
  close: string
  retry: string
  permission: string
  failed: string
  hint: string
  hintSlow: string
  invalid: string
  version: string
}
