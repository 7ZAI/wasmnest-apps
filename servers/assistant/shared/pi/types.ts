/**
 * Nest 助手共享核 —— pi 协议最小类型镜像
 *
 * NSH bundle 不允许裸 npm 依赖（QuickJS 无 Node / DOM），`@earendil-works/pi-ai`
 * 与 `pi-agent-core` 的运行时也不可直接打包。共享核只消费其中的消息 / 流事件 /
 * 工具调用形状，故在此保留与协议逐字一致的最小类型集，实现落在
 * `shared/agent/`（事件流与 Agent 循环）。
 */

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject
export interface JsonObject {
  [key: string]: JsonValue
}

export type Api = string
export type StopReason = 'pending' | 'stop' | 'length' | 'toolUse' | 'error' | 'aborted' | 'deferred'

export interface TextContent {
  type: 'text'
  text: string
  textSignature?: string
}

export interface ThinkingContent {
  type: 'thinking'
  thinking: string
  thinkingSignature?: string
  redacted?: boolean
}

export interface ImageContent {
  type: 'image'
  data: string
  mimeType: string
}

export interface ToolCall {
  type: 'toolCall'
  id: string
  name: string
  arguments: JsonObject
  thoughtSignature?: string
  namespace?: string
  argumentsError?: string
}

export interface Usage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalTokens: number
  cost: {
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    total: number
  }
}

export interface Tool<TParameters extends object = object> {
  name: string
  description: string
  parameters: TParameters
}

export interface ToolReference {
  name: string
}

export interface SystemMessage {
  role: 'system'
  content: string | TextContent[]
  sections?: Record<string, string | null>
  toolsAdded?: Tool[]
  toolsRemoved?: ToolReference[]
  timestamp: number
}

export interface UserMessage {
  role: 'user'
  content: string | (TextContent | ImageContent)[]
  timestamp: number
}

export interface AssistantMessage {
  role: 'assistant'
  content: (TextContent | ThinkingContent | ToolCall)[]
  api: Api
  provider: string
  model: string
  responseModel?: string
  responseId?: string
  usage: Usage
  stopReason: StopReason
  errorMessage?: string
  timestamp: number
  durationMs?: number
  thinkingLevel?: string
}

export interface ToolResultMessage {
  role: 'toolResult'
  toolCallId: string
  toolName: string
  content: (TextContent | ImageContent)[]
  details?: unknown
  usage?: Usage
  isError: boolean
  timestamp: number
  durationMs?: number
}

export type Message = SystemMessage | UserMessage | AssistantMessage | ToolResultMessage
export type AgentMessage = Message

export interface Model<TApi extends Api = Api> {
  id: string
  name: string
  api: TApi
  provider: string
  baseUrl: string
  input: string[]
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number }
  reasoning: boolean
  contextWindow: number
  maxTokens: number
}

export interface TranscriptContext {
  messages: Message[]
}

export interface SimpleStreamOptions {
  signal?: AbortSignal
  temperature?: number
  maxTokens?: number
  [key: string]: unknown
}

export type AssistantMessageEvent =
  | { type: 'start'; partial: AssistantMessage }
  | { type: 'text_start'; contentIndex: number; partial: AssistantMessage }
  | { type: 'text_delta'; contentIndex: number; delta: string; partial: AssistantMessage }
  | { type: 'text_end'; contentIndex: number; content: string; partial: AssistantMessage }
  | { type: 'thinking_start'; contentIndex: number; partial: AssistantMessage }
  | { type: 'thinking_delta'; contentIndex: number; delta: string; partial: AssistantMessage }
  | { type: 'thinking_end'; contentIndex: number; content: string; partial: AssistantMessage }
  | { type: 'toolcall_start'; contentIndex: number; partial: AssistantMessage }
  | { type: 'toolcall_delta'; contentIndex: number; delta: string; partial: AssistantMessage }
  | { type: 'toolcall_end'; contentIndex: number; toolCall: ToolCall; partial: AssistantMessage }
  | {
      type: 'done'
      reason: Extract<StopReason, 'stop' | 'length' | 'toolUse' | 'deferred'>
      message: AssistantMessage
    }
  | { type: 'error'; reason: Extract<StopReason, 'aborted' | 'error'>; error: AssistantMessage }

export interface AssistantMessageEventStream extends AsyncIterable<AssistantMessageEvent> {
  push(event: AssistantMessageEvent): void
  end(result?: AssistantMessage): void
  result(): Promise<AssistantMessage>
}

export type StreamFn = (
  model: Model<any>,
  context: TranscriptContext,
  options?: SimpleStreamOptions,
) => AssistantMessageEventStream | Promise<AssistantMessageEventStream>

export interface AgentToolResult<T = JsonValue | undefined> {
  content: (TextContent | ImageContent)[]
  details?: T
  usage?: Usage
  isError?: boolean
  terminate?: boolean
  durationMs?: number
}

export interface AgentTool<TParameters extends object = object, TDetails = any>
  extends Tool<TParameters> {
  label: string
  prepareArguments?: (args: unknown) => unknown
  execute: (
    toolCallId: string,
    params: any,
    signal?: AbortSignal,
    onUpdate?: (partialResult: AgentToolResult<TDetails>) => void,
  ) => Promise<AgentToolResult<TDetails>>
  executionMode?: 'sequential' | 'parallel'
}

export interface BeforeToolCallContext {
  assistantMessage: AssistantMessage
  toolCall: ToolCall
  args: unknown
  context: { messages: Message[]; tools?: AgentTool<any>[] }
}

export interface BeforeToolCallResult {
  block?: boolean
  reason?: string
  terminate?: boolean
}

export type AgentEvent =
  | { type: 'agent_start' }
  | { type: 'agent_end'; messages: AgentMessage[] }
  | { type: 'turn_start' }
  | { type: 'turn_end'; message: AgentMessage; toolResults: ToolResultMessage[] }
  | { type: 'message_start'; message: AgentMessage }
  | { type: 'message_update'; message: AgentMessage; assistantMessageEvent: AssistantMessageEvent }
  | { type: 'message_end'; message: AgentMessage }
  | { type: 'tool_execution_start'; toolCallId: string; toolName: string; args: any }
  | {
      type: 'tool_execution_update'
      toolCallId: string
      toolName: string
      args: any
      partialResult: any
    }
  | {
      type: 'tool_execution_end'
      toolCallId: string
      toolName: string
      result: any
      isError: boolean
      durationMs?: number
    }
