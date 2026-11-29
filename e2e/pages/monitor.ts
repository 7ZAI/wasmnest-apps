/**
 * Monitor app 页面对象（桌面 E2E）
 *
 * 隔离插件目录里只有 monitor 一个 app，因此快照里至少包含本应用自身的指标；
 * 断言只依赖这个事实与本应用的 testid，不依赖本机其他 app 的装机状态。
 */

/** 应用显示名（= monitor/desktop/plugin.json `name`） */
export const APP_NAME = 'Monitor'

/** 插件 id（= 产物目录名 / 快照 plugins 键） */
export const MONITOR_PLUGIN_ID = 'com.wasmnest.monitor'

/** 本应用在快照里的插件卡 */
export const SELF_CARD = `monitor-plugin-${MONITOR_PLUGIN_ID}`
export const SELF_QUOTA_TOGGLE = `monitor-quota-toggle-${MONITOR_PLUGIN_ID}`

/** 角色过滤（全部 / 服务 / 应用） */
export const FILTER_ALL = 'monitor-filter-all'
export const FILTER_SERVICES = 'monitor-filter-services'
export const FILTER_APPS = 'monitor-filter-apps'

/** 本应用的角色徽标（manifest kind = internal-business，E2E 验证服务角色端到端生效） */
export const SELF_ROLE = `monitor-role-${MONITOR_PLUGIN_ID}`

/** 页头整页页签条（只有其他应用注册监控面板时才出现） */
export const PAGE_TABS = 'monitor-page-tabs'

/** 平台总览（全插件内存 / 计算负载合计） */
export const OVERVIEW = 'monitor-overview'
export const OVERVIEW_MEMORY = 'monitor-overview-memory'
export const OVERVIEW_MEMORY_RATIO = 'monitor-overview-memory-ratio'
export const OVERVIEW_COMPUTE = 'monitor-overview-compute'

/** 宿主进程（WebView）面板：整机口径，与 wasm 台账分开 */
export const PROCESS = 'monitor-process'
export const PROCESS_WEBVIEW = 'monitor-process-webview'
export const PROCESS_TREE = 'monitor-process-tree'
/** 旧宿主 / 未装配指标源时显示「未提供」（不是 0 字节） */
export const PROCESS_UNAVAILABLE = 'monitor-process-unavailable'
/** WebView 不在进程树内（macOS）时的显式标注 */
export const PROCESS_WEBVIEW_NOTE = 'monitor-process-note-webview'

/** 预警区（阈值设置 + 活动 / 空态） */
export const ALERTS = 'monitor-alerts'
export const ALERTS_LIST = 'monitor-alert-list'
export const ALERTS_EMPTY = 'monitor-alerts-empty'
export const ALERTS_SETTINGS_SUMMARY = 'monitor-alerts-settings-summary'
export const ALERTS_ENABLED_TOGGLE = 'monitor-alert-enabled'
export const ALERTS_NOTIFY_TOGGLE = 'monitor-alert-notify'
export const ALERTS_PLATFORM_WARN = 'monitor-alert-platform-warn'
