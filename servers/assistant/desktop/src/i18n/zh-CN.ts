import type { MessageSchema } from './messages'

/** 中文文案（key 与 messages.ts MessageSchema 一一对应） */
const zhCN: MessageSchema = {
  // ==================== 占位页（骨架阶段） ====================
  'assistant.title': '巢',
  'assistant.subtitle': '系统级个人助手 · 骨架阶段（占位页）',

  // 命令链路验证状态（占位页自动跑一次 assistant.ping）
  'assistant.state.idle': '等待验证命令链路',
  'assistant.state.running': '正在验证命令链路…',
  'assistant.state.ok': '命令链路已连通',
  'assistant.state.error': '命令链路验证失败',

  // ping 结果行
  'assistant.result': '已连通 {appId}',

  // ==================== 本地加密 ====================
  'assistant.crypto.errorRuntime': '本地加密初始化失败，请重新打开 Nest 后重试。',
  'assistant.crypto.errorNotRunning': 'Nest 插件未运行，请重新进入后再试。',
  'assistant.crypto.errorUnknown': '操作失败',

  // ==================== 对话主链路（票 08） ====================
  'assistant.chat.empty': 'Nest 是系统助手，不是人。说点什么开始，或先去设置配置供应商。',
  'assistant.chat.placeholder': '给 Nest 发消息…',
  'assistant.chat.inputLabel': '消息输入',
  'assistant.chat.send': '发送',
  'assistant.chat.stop': '停止',
  'assistant.chat.retry': '重试',
  'assistant.chat.thinking': '思考中',
  'assistant.chat.error': '请求失败',
  'assistant.chat.stopped': '已停止生成',
  'assistant.chat.newConversation': '新会话',
  'assistant.chat.newTask': '新建任务',
  'assistant.chat.toggleSidebar': '会话列表',
  'assistant.float.title': 'Nest',
  'assistant.float.open': '打开 Nest',
  'assistant.float.close': '收起小窗',
  'assistant.float.expand': '展开整页',
  'assistant.float.collapse': '收起为浮球',
  'assistant.chat.taskTitle': '任务',
  'assistant.chat.defaultCompanion': '默认陪伴会话（不可归档）',
  'assistant.chat.archived': '已归档',
  'assistant.chat.archive': '归档',
  'assistant.chat.restore': '恢复',
  'assistant.chat.rename': '改名',

  // ==================== 设置（票 08） ====================
  'assistant.settings.title': '设置',
  'assistant.settings.close': '关闭',
  'assistant.settings.providers': '模型供应商',
  'assistant.settings.apiStyle': '接口方言',
  'assistant.settings.styleOpenai': 'OpenAI 兼容',
  'assistant.settings.styleAnthropic': 'Anthropic',
  'assistant.settings.styleGemini': 'Gemini',
  'assistant.settings.addProvider': '添加供应商',
  'assistant.settings.presets': '从预设开始',
  'assistant.settings.editProvider': '编辑供应商',
  'assistant.settings.edit': '编辑',
  'assistant.settings.delete': '删除',
  'assistant.settings.save': '保存',
  'assistant.settings.cancel': '取消',
  'assistant.settings.name': '名称',
  'assistant.settings.baseUrl': '接口地址（base URL）',
  'assistant.settings.model': '模型',
  'assistant.settings.apiKey': 'API 密钥',
  'assistant.settings.keySet': '已设密钥',
  'assistant.settings.keyMissing': '未设密钥',
  'assistant.settings.keyLeaveBlank': '留空则不修改',
  'assistant.settings.setDefault': '设为默认',
  'assistant.settings.default': '默认',
  'assistant.settings.noProviders': '还没有供应商，添加一个后才能对话。',
  'assistant.settings.fieldsRequired': '名称、接口地址与模型都不能为空',
  'assistant.settings.saving': '保存中…',
  'assistant.settings.saveFailed': '供应商设置保存失败，请重试。',
  'assistant.settings.privacyHint':
    '会话内容会发送给你选择的供应商；密钥自动生成并只保存在本机，不会上传。',

  // ==================== 宿主设置模块（应用设置面板） ====================
  'assistant.settingsPanel.loading': '正在读取 Nest 设置…',
  'assistant.settingsPanel.providersHint':
    '供应商密钥保存在 Nest 的本地加密保险库中，界面只显示是否已设置，不回显密钥。',
  'assistant.settingsPanel.general': '对话与界面',
  'assistant.settingsPanel.motion': '界面动效',
  'assistant.settingsPanel.motionDesc': '浮球形象与消息流的基础动画；关闭后立即降级。',
  'assistant.settingsPanel.contextLimit': '历史上下文条数',
  'assistant.settingsPanel.contextLimitDesc':
    '新会话恢复时携带的最近消息条数（1–200，下一个新会话生效）。',
  'assistant.settingsPanel.summaryThreshold': '摘要阈值',
  'assistant.settingsPanel.summaryThresholdDesc':
    '消息超过该条数时按摘要补上下文（1–500，下一个新会话生效）。',
  'assistant.settingsPanel.invalidNumber': '请输入范围内的整数。',
  'assistant.settingsPanel.saved': '已保存，新会话生效。',
  'assistant.settingsPanel.overlayHint': '全局悬浮球由宿主设置中的开关控制，这里是应用本身的设置。',

  // ==================== 记忆管理（票 12） ====================
  'assistant.memory.title': '记忆',
  'assistant.memory.subtitle': 'Nest 记住的东西都在这里：可查、可改、可删，没有一条在暗处生效。',
  'assistant.memory.memorySwitch': '记忆功能',
  'assistant.memory.extractSwitch': '每轮自动提取',
  'assistant.memory.switchHint':
    '关闭记忆后不再写入、不再参与检索，已有数据保留；关闭后模型将不再主动读取或写入记忆。',
  'assistant.memory.tabConfirmed': '已确认',
  'assistant.memory.tabPending': '待确认',
  'assistant.memory.tabRejected': '已拒绝',
  'assistant.memory.filterAll': '全部作用域',
  'assistant.memory.scopeGlobal': '全局',
  'assistant.memory.scopeApp': '应用',
  'assistant.memory.scopeConversation': '会话',
  'assistant.memory.filterApp': '按应用过滤（应用作用域 id）',
  'assistant.memory.inboxHint':
    '待确认收件箱：Nest 想记住但尚未经你确认的条目，确认后才会成为长期记忆。',
  'assistant.memory.key': '条目名',
  'assistant.memory.save': '保存',
  'assistant.memory.confirm': '确认',
  'assistant.memory.reject': '拒绝',
  'assistant.memory.rejectedHint': '已拒绝，不会被后续提取自动复活。',
  'assistant.memory.delete': '删除',
  'assistant.memory.edit': '编辑',
  'assistant.memory.source': '来源',
  'assistant.memory.sourceUnknown': '来源未知',
  'assistant.memory.empty': '这里还没有记忆。',
  'assistant.memory.clearAll': '清空全部记忆',
  'assistant.memory.clearConfirm': '再次点击确认清空全部记忆（不可恢复）',
  'assistant.memory.clearDone': '已清空 {count} 条记忆',
  'assistant.memory.enabledOn': '记忆功能已开启',
  'assistant.memory.enabledOff': '记忆功能已关闭（数据保留）',
  'assistant.memory.savedHint': '已保存',

  // ==================== 工具运行时（票 13） ====================
  'assistant.tool.running': '执行中',
  'assistant.tool.awaiting': '等待确认',
  'assistant.tool.done': '已完成',
  'assistant.tool.error': '失败',
  'assistant.tool.rejected': '已拒绝',
  'assistant.tool.stopped': '已停止',
  'assistant.tool.args': '参数',
  'assistant.tool.result': '结果',
  'assistant.tool.confirmPrompt': '「{label}」需要你确认后才会执行',
  'assistant.tool.confirmAgain': '高危操作：请再次确认（下方是影响范围）',
  'assistant.tool.impact': '影响范围',
  'assistant.tool.confirm': '批准执行',
  'assistant.tool.reject': '拒绝',
  'assistant.tool.risk.read': '只读',
  'assistant.tool.risk.ui': '界面操作',
  'assistant.tool.risk.write': '写入',
  'assistant.tool.risk.danger': '高危',

  // ==================== 审计（票 13） ====================
  'assistant.audit.title': '审计',
  'assistant.audit.subtitle':
    '每次工具调用一行：工具、目标应用、风险与决定。只存摘要，不存参数与结果原文。',
  'assistant.audit.command': '命令',
  'assistant.audit.risk': '风险',
  'assistant.audit.decisionAllowed': '已放行',
  'assistant.audit.decisionDenied': '已拒绝',
  'assistant.audit.empty': '还没有工具调用记录。',
  'assistant.audit.clear': '清空审计',
  'assistant.audit.clearConfirm': '再次点击确认清空全部审计记录',
  'assistant.audit.clearDone': '审计已清空',
  // ==================== 首次使用非人声明（票 11） ====================
  'assistant.notice.title': '关于 Nest',
  'assistant.notice.body':
    'Nest 是系统级个人助手，是软件、不是人：没有身体、情感与意识，不替代真实的人际关系，也不替代专业帮助。它可以陪伴、倾听，并帮你调度设备上的其他应用。你可以随时在设置中关闭它。',
  'assistant.notice.dismiss': '我知道了',

  'assistant.memory.chip': '记忆',
  'assistant.memory.injectTitle': '本次会带上这些记忆',
  'assistant.memory.injectHint': '这些记忆会随本次请求发送给模型；可在记忆页查看或删除。',
  'assistant.memory.notice': '本轮未提取记忆',
}

export default zhCN
