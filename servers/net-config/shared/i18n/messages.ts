/**
 * 远程服务 i18n 消息类型（唯一 key 来源）
 *
 * zh-CN 与 en 两个语言文件都必须实现该类型：新增 / 遗漏 key 在编译期即报错。
 * key 为域相对键；注册时经插件 ID 前缀隔离为 `com.wasmnest.net-config.<key>`。
 * 用 type 别名而非 interface：TS 给类型别名隐式索引签名，便于转成扁平表。
 */
export type MessageSchema = {
  // ==================== 页面 ====================
  title: string
  refresh: string
  'error.body': string

  // ==================== 概览 ====================
  'overview.relay': string
  'overview.wan': string
  'overview.probe': string
  'overview.notTested': string
  'overview.emptyHint': string

  // ==================== 当前配置 ====================
  'relay.state.configured': string
  'relay.state.empty': string
  'relay.current.title': string
  'relay.current.addrs': string
  'relay.current.peerId': string
  'relay.current.fingerprint': string
  'relay.current.verified': string
  'relay.current.access': string
  'relay.current.accessOpen': string
  'relay.current.accessAllowlist': string
  'relay.current.accessUnknown': string
  'relay.current.quota': string
  'relay.current.quotaValue': string
  'relay.current.quotaUnknown': string
  'relay.current.version': string
  'relay.current.importedAt': string
  'relay.current.source': string
  'relay.current.sourceJson': string
  'relay.current.sourceText': string
  'relay.import.clear': string
  'relay.import.removeConfirmTitle': string
  'relay.import.removeConfirmBody': string
  'relay.import.removeConfirmCancel': string
  'relay.import.removeConfirmOk': string
  'relay.import.cleared': string
  'relay.import.clearFailed': string
  'relay.import.loadFailed': string

  // ==================== 部署文本 ====================
  'relay.deploy.title': string
  'relay.deploy.advertise': string
  'relay.deploy.advertisePlaceholder': string
  'relay.deploy.port': string
  'relay.deploy.version': string
  'relay.deploy.mode.compose': string
  'relay.deploy.mode.docker': string
  'relay.deploy.mode.systemd': string
  'relay.deploy.emptyHint': string
  'relay.deploy.copy': string
  'relay.deploy.copied': string
  'relay.deploy.copyFailed': string
  'relay.deploy.download': string
  'relay.deploy.downloadFailed': string
  'relay.deploy.downloaded': string
  'relay.deploy.downloadCancelled': string
  'relay.deploy.invalidAdvertise': string
  'relay.deploy.invalidPort': string
  'relay.deploy.invalidTag': string

  // ==================== 导入 ====================
  'relay.import.title': string
  'relay.import.placeholder': string
  'relay.import.submit': string
  'relay.import.success': string
  'relay.import.saveFailed': string

  // ==================== 导入错误 ====================
  'relay.error.empty': string
  'relay.error.json': string
  'relay.error.version': string
  'relay.error.kind': string
  'relay.error.peerId': string
  'relay.error.fingerprintMissing': string
  'relay.error.fingerprintMismatch': string
  'relay.error.controlProtocol': string
  'relay.error.addrs': string
  'relay.error.addrShape': string
  'relay.error.addrPeer': string
  'relay.error.multiPeer': string
  'relay.error.metadata': string
  'relay.error.access': string
  'relay.error.quota': string
  'relay.error.line': string
  'relay.error.crypto': string

  // ==================== 连通性探测 ====================
  'relay.probe.title': string
  'relay.probe.action': string
  'relay.probe.running': string
  'relay.probe.ok': string
  'relay.probe.empty': string
  'relay.probe.unsupported': string
  'relay.probe.resultAddr': string
  'relay.probe.resultPeerId': string
  'relay.probe.resultRtt': string
  'relay.probe.resultRttUnknown': string
  'relay.probe.resultHandshake': string
  'relay.probe.resultCheckedAt': string
  'relay.probe.errorUnreachable': string
  'relay.probe.errorIdentity': string
  'relay.probe.errorAddress': string
  'relay.probe.errorRateLimited': string
  'relay.probe.errorNotConfigured': string
  'relay.probe.errorPermission': string
  'relay.probe.errorUnknown': string

  // ==================== 业务注册表 ====================
  'wan.title': string
  'wan.empty': string
  'wan.switchLabel': string
  'wan.state.allowed': string
  'wan.state.blocked': string
  'wan.noneAllowed': string
  'wan.orphanTitle': string
  'wan.orphanHint': string
  'wan.orphanClear': string
  'wan.orphanCleared': string
  'wan.orphanConfirmTitle': string
  'wan.orphanConfirmBody': string
  'wan.orphanConfirmCancel': string
  'wan.orphanConfirmOk': string
  'wan.hostsUnavailable': string

  // ==================== 分享 / 扫码导入（移动端路径） ====================
  'scan.open': string
  'scan.unavailable': string
  'scan.title': string
  'scan.close': string
  'scan.retry': string
  'scan.permission': string
  'scan.failed': string
  'scan.hint': string
  'scan.hintSlow': string
  'scan.invalid': string
  'scan.version': string
  'scan.confirmTitle': string
  'scan.confirmBody': string
  'scan.confirmCancel': string
  'scan.confirmOk': string
  'scan.imported': string
  'scan.parseFailed': string
  'scan.roomHint': string
}

export type Messages = Record<keyof MessageSchema, string>
