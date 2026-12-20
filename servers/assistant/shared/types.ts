/**
 * Nest 助手共享 TS 核 —— 类型（骨架阶段，票 05）
 *
 * spec §5.1（D3 双端同构）：助手应用的共享 TS 核住应用级 `shared/` 目录，
 * 双端只写入口与宿主适配。本文件是骨架阶段的共享类型定义；后续票
 * （07 数据底座 / 08 对话主链路 / 12 记忆 / 13 工具运行时）在此处续接，
 * 形状以 spec 为裁决面。
 *
 * 不单独发布：双端经相对路径 import，构建期由 `nsh build` 内联进各自 bundle。
 */

/** 插件身份（与双端 plugin.json 的 id 一致） */
export const ASSISTANT_PLUGIN_ID = 'com.wasmnest.assistant'

/** 骨架阶段命令 id（唯一命令入口；真实命令面随对应票加入） */
export const ASSISTANT_PING_COMMAND = 'assistant.ping'

/**
 * `assistant.ping` 命令返回
 *
 * 用途：证明「前端 appInvoke → 共享 crate invoke_command → 宿主返回」链路
 * 在双端都通。骨架阶段只此一条命令；返回形状在此钉住，后续命令的形状
 * 同样在本文件定义（共享核单一类型源）。
 */
export interface AssistantPingResult {
  /** 命令执行成功 */
  ok: boolean
  /** 执行该命令的插件身份回显（双端同源，可与其它应用区分） */
  appId: string
}

/**
 * 占位页命令验证状态
 *
 * 占位页在挂载后自动跑一次 ping，把链路状态显性呈现（fail-visible：
 * 失败点名原因，不静默假装可用，spec §2.4）。
 */
export type PlaceholderPingState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'ok'; result: AssistantPingResult }
  | { status: 'error'; message: string }

// ==================== 本地加密与命令面 ====================

/** 本地加密密钥初始化命令（首次生成随机密钥并落库，之后激活自动载入） */
export const CRYPTO_INIT_COMMAND = 'assistant.crypto-init'

/** 命令调用抽象（桌面 appInvoke / 移动 commands.execute 同形） */
export type AssistantInvoke = <T = unknown>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>

// ==================== 票 08：对话主链路 ====================

/** 对话流式命令（前端构建 provider 请求 → Rust 校验透传 → 宿主流式推送） */
export const ASSISTANT_CHAT_STREAM_COMMAND = 'assistant.chat-stream'

/** 流事件通道前缀（与 Rust chat.rs STREAM_EVENT_PREFIX 同值，双端一致） */
export const ASSISTANT_STREAM_EVENT_PREFIX = 'assistant:stream:'

/** 由 streamId 派生流事件通道名 */
export function assistantStreamEvent(streamId: string): string {
  return `${ASSISTANT_STREAM_EVENT_PREFIX}${streamId}`
}

/** 生成 streamId（crypto.getRandomValues 为唯一随机源） */
export function newStreamId(): string {
  const arr = new Uint8Array(12)
  crypto.getRandomValues(arr)
  let out = ''
  for (const b of arr) out += b.toString(16).padStart(2, '0')
  return out
}

/**
 * 流式 HTTP 请求载荷（`host.http_fetch` raw 模式，spec §3.2 / §5.2）
 *
 * 方言知识（OpenAI 兼容等）在 `shared/providers/`，本形状是宿主契约，
 * Rust 侧只校验 method / url / stream / streamEvent。
 */
export interface ChatStreamRequest {
  method: string
  url: string
  headers?: Record<string, string>
  body?: string
  stream: true
  /** 必须等于 `assistant:stream:<streamId>`（Rust 精确匹配校验） */
  streamEvent: string
}

/** `assistant.chat-stream` 命令入参 */
export interface ChatStreamInput {
  streamId: string
  request: ChatStreamRequest
}

/** 宿主流式受理结果（宿主铸造 streamId 并回显事件通道名） */
export interface ChatStreamAccepted {
  streamId: string
  streamEvent: string
}

/**
 * 宿主流事件载荷（宿主 http 流式契约，egress.rs execute_streaming_http）
 *
 * - `{ chunk, done: false }`：raw 字节块（UTF-8 文本，消费侧自行切分 SSE）
 * - `{ done: true }`：流正常终止
 * - `{ error, done: true }`：流失败（非 2xx / 连接中断等）
 */
export type ChatStreamEventPayload =
  | { chunk: string; done: false }
  | { done: true; error?: undefined }
  | { error: string; done: true }

// ==================== 应用调用桥（spec §4.2；共享核最小形状） ====================

/**
 * 应用调用桥最小形状（与平台 SDK 的 `AppControlAPI` 同构）。
 *
 * 共享核不依赖平台 SDK 类型：宿主注入的桥对象结构上满足本形状即可
 *（D3 双端同构，端差异只在注入点）。只有 manifest 持有 `apps:control`
 * 权限时宿主才注入，未注入 = 无应用工具能力（显性降级，不静默）。
 */
export interface AppInvokeBridge {
  list(): Promise<AssistantAppDescriptor[]>
  invoke<T = unknown>(appId: string, command: string, args?: unknown): Promise<T>
  open(appId: string): Promise<void>
}

/** 桥返回的应用描述符（宿主 list() 形状，spec §4.2.1） */
export interface AssistantAppDescriptor {
  id: string
  name: string
  version: string
  kind: string
  state: string
  tools: Array<{
    id: string
    title: string
    description: string
    /** 目标应用自己的命令 id */
    command: string
    argsSchema: Record<string, unknown>
    risk: 'read' | 'ui' | 'write' | 'danger'
    output?: 'text' | 'json'
  }>
}

// ==================== 工具运行时（票 13） ====================

// ==================== 记忆（票 07 数据底座 / 票 12 管理面 / spec §5.3、§5.4） ====================

export const ASSISTANT_MEMORY_LIST_COMMAND = 'assistant.memory-list'
export const ASSISTANT_MEMORY_UPSERT_COMMAND = 'assistant.memory-upsert'
export const ASSISTANT_MEMORY_DELETE_COMMAND = 'assistant.memory-delete'
/** 收件箱状态流转（票 12）：确认 / 拒绝只改 status，其余字段不动 */
export const ASSISTANT_MEMORY_SET_STATUS_COMMAND = 'assistant.memory-set-status'
/** 清空记忆（票 12）：scope 缺省 / '*' = 全部（前端二次确认后调用） */
export const ASSISTANT_MEMORY_CLEAR_COMMAND = 'assistant.memory-clear'

/** 记忆作用域（spec §5.3） */
export type MemoryScope = 'global' | 'app' | 'conversation'
/** 记忆状态：待确认收件箱 / 已确认 / 已拒绝（spec §5.4） */
export type MemoryStatus = 'pending' | 'confirmed' | 'rejected'

/** 记忆事实（`assistant_memory_facts` 表；value 已解密） */
export interface MemoryFact {
  id: string
  scope: MemoryScope
  /** scope = app 时的目标应用 id；conversation 时的会话 id */
  scopeRef: string | null
  key: string
  value: string
  /** 来源追溯（spec §5.4：每条记忆可查到从哪来） */
  sourceConversationId: string | null
  sourceMessageId: string | null
  status: MemoryStatus
  createdAt: string
  updatedAt: string
}

/** 记忆开关（票 12）：关闭后不再写入、不再参与检索，已有数据保留 */
export const MEMORY_ENABLED_SETTING = 'memory.enabled'
/** 每轮记忆提取开关（票 14：默认开、可关；关闭记忆总开关时提取自然不发生） */
export const MEMORY_EXTRACT_SETTING = 'memory.extractEnabled'

/** 会话摘要的设置存储键（票 09 留接口、票 12 定存储：摘要随会话保存，不进 UI 消息流） */
export function conversationSummaryKey(conversationId: string): string {
  return `conversation.summary:${conversationId}`
}

// ==================== 审计（票 07 表 / 票 13 写入，spec §5.6） ====================

export const ASSISTANT_AUDIT_LIST_COMMAND = 'assistant.audit-list'
export const ASSISTANT_AUDIT_RECORD_COMMAND = 'assistant.audit-record'
/** 清空审计（票 13：设置里可查看 / 导出 / 清空；只清审计表） */
export const ASSISTANT_AUDIT_CLEAR_COMMAND = 'assistant.audit-clear'

/** 审计条目（`assistant_audit` 表；只存摘要，不存参数 / 结果原文，spec §6 日志红线） */
export interface AuditEntry {
  id: string
  ts: string
  toolId: string
  appId: string | null
  command: string
  risk: string
  decision: string
  argsDigest: string | null
  resultDigest: string | null
  userVisible: boolean
}

// ==================== 供应商（provider 记录 + 密钥槽） ====================

/**
 * provider 请求方言（D17：OpenAI 兼容（含自定义 baseURL / 本地端点）+
 * Anthropic + Gemini；票 10 起三家并存，UI 无供应商分支）
 */
export type ProviderApiStyle = 'openai-compatible' | 'anthropic' | 'gemini'

/** provider 记录（`assistant_providers` 表；**不存密钥**，密钥在密钥槽） */
export interface ProviderRecord {
  id: string
  name: string
  apiStyle: ProviderApiStyle
  baseUrl: string
  model: string
  isDefault: boolean
}

/** 供应商命令 */
export const ASSISTANT_PROVIDERS_LIST_COMMAND = 'assistant.providers-list'
export const ASSISTANT_PROVIDERS_UPSERT_COMMAND = 'assistant.providers-upsert'
export const ASSISTANT_PROVIDERS_SET_DEFAULT_COMMAND = 'assistant.providers-set-default'
export const ASSISTANT_PROVIDERS_DELETE_COMMAND = 'assistant.providers-delete'

/** 密钥槽命令（provider API key 仅在构建请求时按 `provider:<id>` 取用） */
export const ASSISTANT_VAULT_SET_SECRET_COMMAND = 'assistant.vault-set-secret'
export const ASSISTANT_VAULT_GET_SECRET_COMMAND = 'assistant.vault-get-secret'
export const ASSISTANT_VAULT_DELETE_SECRET_COMMAND = 'assistant.vault-delete-secret'

/** 供应商密钥槽键名（spec §5.8 口径） */
export function providerSecretKey(providerId: string): string {
  return `provider:${providerId}`
}

/** 密钥槽写操作入参（nonce 由前端 crypto.getRandomValues 生成） */
export interface VaultSetSecretInput {
  key: string
  value: string
  nonce: string
  ts?: string
}

/** 密钥槽读操作返回 */
export interface VaultSecretValue {
  key: string
  value: string
}

// ==================== 会话 / 消息（UI 侧形状） ====================

/** 会话记录（`assistant_conversations` 表） */
export interface ConversationRecord {
  id: string
  title: string
  kind: 'companion' | 'task'
  createdAt: string
  updatedAt: string
  archived: boolean
}

/** 消息记录（`assistant_messages` 表；content 已解密） */
export interface MessageRecord {
  id: string
  conversationId: string
  seq: number
  role: 'user' | 'assistant'
  content: string
  meta: Record<string, unknown>
  createdAt: string
}

/** UI 消息卡状态（流式 / 错误可重试 / 完成） */
export type ChatMessageStatus = 'done' | 'streaming' | 'error' | 'aborted'

/** UI 消息（历史加载与实时流式共用形状） */
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  status: ChatMessageStatus
  /** 思考内容（折叠展示；流式增量累加） */
  thinking?: string
  /** 错误 / 中止原因（用户可见文案，技术细节只进日志） */
  errorMessage?: string
  /** 本轮模型与用量（结束后填充） */
  model?: string
  createdAt: string
}

/** 会话命令 */
export const ASSISTANT_CONVERSATIONS_LIST_COMMAND = 'assistant.conversations-list'
export const ASSISTANT_CONVERSATIONS_CREATE_COMMAND = 'assistant.conversations-create'
export const ASSISTANT_CONVERSATIONS_RENAME_COMMAND = 'assistant.conversations-rename'
/** 归档 / 恢复会话（票 09；默认陪伴会话受 Rust 侧守卫保护，不可归档） */
export const ASSISTANT_CONVERSATIONS_ARCHIVE_COMMAND = 'assistant.conversations-archive'
export const ASSISTANT_MESSAGES_LIST_COMMAND = 'assistant.messages-list'
export const ASSISTANT_MESSAGES_APPEND_COMMAND = 'assistant.messages-append'
/** 消息计数命令（票 09：摘要阈值判定依据，只读轻量查询） */
export const ASSISTANT_MESSAGES_COUNT_COMMAND = 'assistant.messages-count'
/** 设置读取命令（值可为 null） */
export const ASSISTANT_SETTINGS_GET_COMMAND = 'assistant.settings-get'
/** 设置写入命令 */
export const ASSISTANT_SETTINGS_SET_COMMAND = 'assistant.settings-set'
/** 导出全部业务数据（会话元数据 + 已确认记忆 + 审计摘要；密钥不导出） */
export const ASSISTANT_EXPORT_COMMAND = 'assistant.export'
/** 清空全部业务数据（本地加密密钥保留） */
export const ASSISTANT_CLEAR_DATA_COMMAND = 'assistant.clear-data'

// ==================== 首次使用非人声明（票 11） ====================

/** 首次使用声明的已阅标记设置键（值 '1' = 已阅，不再弹出） */
export const FIRST_RUN_NOTICE_SETTING = 'firstRun.noticeShown'

// ==================== 多会话（票 09 / spec §5.3、§5.7） ====================

/**
 * 默认长期陪伴会话 id（固定值，Rust 侧归档守卫同值）。
 *
 * 该会话随激活幂等建立（Rust `activate` + 前端 `ensureDefaultCompanion` 双保险），
 * 不可归档；是「记忆跨会话共享」的默认落点（spec D15）。
 */
export const DEFAULT_COMPANION_ID = 'nest-companion'

/** 冷启动上下文恢复：加载最近 N 条消息（缺省 20，票内记录默认值） */
export const CONTEXT_LIMIT_SETTING = 'conversation.contextLimit'
export const DEFAULT_CONTEXT_LIMIT = 20

/**
 * 冷启动上下文恢复：消息总数超过阈值时依赖会话摘要补上下文
 * （缺省 40，票内记录默认值）。摘要的生成归票 12，本票只留注入钩子。
 */
export const SUMMARY_THRESHOLD_SETTING = 'conversation.summaryThreshold'
export const DEFAULT_SUMMARY_THRESHOLD = 40

// ==================== 附件与语音输入（桌面） ====================

/** 系统文件选择 + 逐文件文本门禁，回复 { attachments, rejected } */
export const ASSISTANT_ATTACH_PICK_COMMAND = 'assistant.attach-pick'

export const ASSISTANT_VOICE_PROBE_COMMAND = 'assistant.voice.probe'
export const ASSISTANT_VOICE_START_COMMAND = 'assistant.voice.start'
export const ASSISTANT_VOICE_STOP_COMMAND = 'assistant.voice.stop'
export const ASSISTANT_VOICE_CANCEL_COMMAND = 'assistant.voice.cancel'
export const ASSISTANT_VOICE_STATUS_COMMAND = 'assistant.voice.status'
export const ASSISTANT_VOICE_PREVIEW_COMMAND = 'assistant.voice.preview'
export const ASSISTANT_VOICE_RETRY_COMMAND = 'assistant.voice.retry'

/** 插件后端语音状态事件名；载荷与 `assistant.voice.status` 同构 */
export const ASSISTANT_VOICE_STATE_EVENT = 'voice:state'

/** 附件门禁逐文件拒绝理由（与 Rust attach.rs 词表同值） */
export type AttachmentRejectReason = 'too-large' | 'unreadable' | 'empty' | 'too-many'

/** 已读入的文本附件（content 只在前端内存，随消息内联后丢弃） */
export interface TextAttachment {
  /** 实例内唯一 id（前端生成，用于 chips 与移除） */
  id: string
  /** 宿主授权路径（只用于去重，不进消息、不进日志） */
  path: string
  name: string
  size: number
  content: string
}

/** 被门禁拒绝的文件（逐文件点名，不静默丢弃） */
export interface RejectedAttachment {
  path: string
  name: string
  reason: AttachmentRejectReason
}

/** `assistant.attach-pick` 回复形状 */
export interface AttachPickResult {
  attachments: Array<Omit<TextAttachment, 'id'>>
  rejected: RejectedAttachment[]
}

/** 语音会话相位（与 Rust voice::session::Phase 同词表） */
export type VoicePhase =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'transcribing'
  | 'completed'
  | 'failed'
  | 'cancelled'

/** 插件后端语音会话视图（字段弱契约：缺字段按未知处理） */
export interface VoiceView {
  ok?: boolean
  phase?: string | null
  speechSessionId?: string | null
  elapsedMs?: number
  audioBytes?: number
  startedAtMs?: number | null
  jobId?: string | null
  channel?: string | null
  text?: string | null
  partialText?: string | null
  committedText?: string | null
  tentativeText?: string | null
  seq?: number
  retryable?: boolean
  replayAvailable?: boolean
  noSpeech?: boolean
  code?: string | null
  errorKind?: string | null
  message?: string | null
}

/** 发送前把文本附件内联进消息内容（纯函数，可测） */
export function composeMessageText(text: string, attachments: TextAttachment[]): string {
  const blocks = attachments.map(
    (item) => `--- 附件: ${item.name} ---\n${item.content.replace(/\s+$/, '')}`,
  )
  const body = [text.trim(), ...blocks].filter((part) => part.length > 0).join('\n\n')
  return body
}
