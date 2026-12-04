import base from '../../../desktop/src/i18n/zh-CN'
import type { MessageSchema } from './messages'

/** 远程服务（移动端简体中文）：桌面文案 + 扫码导入补充键 */
const zhCN: MessageSchema = {
  ...base,
  'scan.open': '扫码导入',
  'scan.title': '扫描远程服务配置',
  'scan.close': '关闭',
  'scan.retry': '重试',
  'scan.permission': '没有相机权限：请到系统设置中允许相机后重试。',
  'scan.failed': '相机启动失败：请检查设备相机是否可用。',
  'scan.hint': '将远程服务配置二维码放入取景框',
  'scan.hintSlow': '没有识别到配置二维码，可调整距离或光线',
  'scan.invalid': '不是有效的远程服务配置二维码',
  'scan.version': '二维码版本过新，当前应用不支持',
  'scan.confirmTitle': '导入扫描到的内网穿透配置？',
  'scan.confirmBody': '将把扫描到的中继地址保存到本机远程服务；原配置会被替换。',
  'scan.confirmCancel': '取消',
  'scan.confirmOk': '导入并保存',
  'scan.imported': '已从二维码导入内网穿透中继地址',
  'scan.parseFailed': '二维码内容无法转为有效的中继配置',
  'scan.roomHint': '二维码中的空间码属于文件传输业务，请在文件传输设置中单独配置。',
}

export default zhCN