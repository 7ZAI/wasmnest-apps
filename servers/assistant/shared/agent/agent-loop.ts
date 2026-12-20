/**
 * 本地 Agent 循环（pi-agent-core 1.5.0 的最小同形实现）
 *
 * NSH bundle 不能打包裸 npm 依赖；共享核消费的 Agent 能力是：
 * - 持有 transcript（首条 system 消息携带系统提示与工具声明）；
 * - `prompt()` / `continue()` 驱动流式响应与工具循环；
 * - `beforeToolCall`（四档风险确认）与工具执行结果合成 toolResult 消息；
 * - `subscribe()` 生命周期事件（message_start / message_update / message_end /
 *   tool_execution_* / turn_end / agent_end）与 `abort()` / `waitForIdle()`。
 *
 * 行为口径与既有实现一致：StreamFn 不抛异常（失败编码为 error 事件）；
 * 工具批按顺序执行；错误 / 中止是硬退出；工具结果消息在下一次请求前回灌。
 */
import type {
  AgentEvent,
  AgentMessage,
  AgentTool,
  AgentToolResult,
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  BeforeToolCallContext,
  BeforeToolCallResult,
  Message,
  Model,
  StreamFn,
  TextContent,
  ToolCall,
  ToolResultMessage,
  Usage,
  UserMessage,
} from '../pi/types'

const EMPTY_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

const DEFAULT_MODEL: Model<any> = {
  id: 'unknown',
  name: 'unknown',
  api: 'unknown',
  provider: 'unknown',
  baseUrl: '',
  input: [],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  reasoning: false,
  contextWindow: 0,
  maxTokens: 0,
}

export interface AgentInitialState {
  systemPrompt?: string
  model?: Model<any>
  messages?: Message[]
  tools?: AgentTool<any>[]
}

export interface AgentOptions {
  initialState?: AgentInitialState
  streamFn: StreamFn
  beforeToolCall?: (
    context: BeforeToolCallContext,
    signal?: AbortSignal,
  ) => Promise<BeforeToolCallResult | undefined>
  convertToLlm?: (messages: AgentMessage[]) => Message[] | Promise<Message[]>
  toolExecution?: 'sequential' | 'parallel'
}

export interface AgentState {
  messages: AgentMessage[]
  tools: AgentTool<any>[]
  model: Model<any>
  readonly isStreaming: boolean
  readonly streamingMessage?: AgentMessage
  readonly pendingToolCalls: ReadonlySet<string>
  readonly errorMessage?: string
}

type Listener = (event: AgentEvent, signal: AbortSignal) => unknown

function defaultConvertToLlm(messages: AgentMessage[]): Message[] {
  return messages.filter(
    (message): message is Message =>
      message.role === 'system' ||
      message.role === 'user' ||
      message.role === 'assistant' ||
      message.role === 'toolResult',
  )
}

function createInitialSystemMessage(
  systemPrompt: string | undefined,
  tools: Array<{ name: string; description: string; parameters: object }>,
): Message | undefined {
  const hasSystemPrompt = systemPrompt !== undefined && systemPrompt.length > 0
  const hasTools = tools.length > 0
  if (!hasSystemPrompt && !hasTools) return undefined
  return {
    role: 'system',
    content: systemPrompt ?? '',
    ...(hasTools ? { toolsAdded: tools } : {}),
    timestamp: 0,
  }
}

function toToolDeclaration(tool: AgentTool<any>): {
  name: string
  description: string
  parameters: object
} {
  return {
    name: tool.name,
    description: tool.description,
    parameters: cloneJson(tool.parameters ?? {}),
  }
}

function cloneJson<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return value
  }
}

function getCurrentTools(messages: Message[]): Array<{
  name: string
  description: string
  parameters: object
}> {
  const tools = new Map<string, { name: string; description: string; parameters: object }>()
  for (const message of messages) {
    if (message.role !== 'system') continue
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name)
    for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool)
  }
  return [...tools.values()]
}

function declarationsEqual(left: object, right: object): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function getToolStateChanges(
  previous: Array<{ name: string; description: string; parameters: object }>,
  current: Array<{ name: string; description: string; parameters: object }>,
) {
  const previousTools = new Map(previous.map((tool) => [tool.name, tool]))
  const currentTools = new Map(current.map((tool) => [tool.name, tool]))
  return {
    toolsAdded: current
      .filter((tool) => {
        const old = previousTools.get(tool.name)
        return old === undefined || !declarationsEqual(old, tool)
      })
      .map((tool) => cloneJson(tool)),
    toolsRemoved: previous
      .filter((tool) => {
        const next = currentTools.get(tool.name)
        return next === undefined || !declarationsEqual(tool, next)
      })
      .map((tool) => ({ name: tool.name })),
  }
}

function withToolChanges(
  message: Message,
  changes: { toolsAdded: Array<{ name: string; description: string; parameters: object }>; toolsRemoved: Array<{ name: string }> },
): Message {
  if (message.role !== 'system') return message
  const { toolsAdded: _added, toolsRemoved: _removed, ...rest } = message
  return {
    ...rest,
    ...(changes.toolsAdded.length > 0 ? { toolsAdded: changes.toolsAdded } : {}),
    ...(changes.toolsRemoved.length > 0 ? { toolsRemoved: changes.toolsRemoved } : {}),
  }
}

/**
 * 把「可执行工具集」与 transcript 里声明的工具集的差异写成 system 消息。
 * 工具不变时原样返回待发送消息；有变化时插入（或更新）一条 system 增量。
 */
function declareToolChanges(
  context: { messages: Message[]; tools?: AgentTool<any>[] },
  pendingMessages: Message[],
): Message[] {
  let systemIndex = -1
  for (let i = pendingMessages.length - 1; i >= 0; i--) {
    if (pendingMessages[i].role === 'system') {
      systemIndex = i
      break
    }
  }
  const pending = systemIndex >= 0 ? pendingMessages[systemIndex] : undefined
  const noChanges = { toolsAdded: [], toolsRemoved: [] }
  const baseline = pending
    ? pendingMessages.map((message, index) =>
        index === systemIndex ? withToolChanges(pending, noChanges) : message,
      )
    : pendingMessages
  const changes = getToolStateChanges(
    getCurrentTools([...context.messages, ...baseline]),
    (context.tools ?? []).map(toToolDeclaration),
  )
  const unchanged = changes.toolsAdded.length === 0 && changes.toolsRemoved.length === 0
  if (pending) {
    const pendingSystem = pending.role === 'system' ? pending : undefined
    if (unchanged && !pendingSystem?.toolsAdded?.length && !pendingSystem?.toolsRemoved?.length) {
      return pendingMessages
    }
    return baseline.map((message, index) =>
      index === systemIndex ? withToolChanges(pending, changes) : message,
    )
  }
  if (unchanged) return pendingMessages
  const update: Message = {
    role: 'system',
    content: '',
    ...(changes.toolsAdded.length > 0 ? { toolsAdded: changes.toolsAdded } : {}),
    ...(changes.toolsRemoved.length > 0 ? { toolsRemoved: changes.toolsRemoved } : {}),
    timestamp: Date.now(),
  }
  const insertIndex = pendingMessages.findIndex((message) => message.role !== 'system')
  const index = insertIndex === -1 ? pendingMessages.length : insertIndex
  return [...pendingMessages.slice(0, index), update, ...pendingMessages.slice(index)]
}

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function createErrorToolResult(message: string): AgentToolResult<any> {
  return {
    content: [{ type: 'text', text: message }],
    details: {},
    isError: true,
  }
}

/**
 * 工具参数校验：覆盖声明式工具实际用到的 JSON Schema 子集（required /
 * additionalProperties=false / 基本类型），失败信息含工具名与原因（点名，不静默）。
 */
export function validateToolArguments(tool: AgentTool<any>, toolCall: ToolCall): any {
  if (toolCall.argumentsError) {
    throw new Error(`Invalid arguments for tool "${toolCall.name}": ${toolCall.argumentsError}`)
  }
  const raw = toolCall.arguments ?? {}
  const schema = (tool.parameters ?? {}) as {
    type?: unknown
    properties?: Record<string, { type?: unknown; enum?: unknown[] }>
    required?: unknown
    additionalProperties?: unknown
  }
  const looksLikeObject =
    schema.type === 'object' ||
    schema.properties !== undefined ||
    schema.additionalProperties !== undefined
  if (looksLikeObject) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`Validation failed for tool "${toolCall.name}":\n  - root: must be an object`)
    }
    const record = raw as Record<string, unknown>
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === 'string' && !(key in record)) {
          throw new Error(
            `Validation failed for tool "${toolCall.name}":\n  - ${key}: required property missing`,
          )
        }
      }
    }
    if (schema.properties && schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in schema.properties)) {
          throw new Error(
            `Validation failed for tool "${toolCall.name}":\n  - ${key}: additional property not allowed`,
          )
        }
      }
    }
    if (schema.properties) {
      for (const [key, rule] of Object.entries(schema.properties)) {
        if (!(key in record) || record[key] === undefined) continue
        const value = record[key]
        if (rule.type === 'string' && typeof value !== 'string') {
          throw new Error(
            `Validation failed for tool "${toolCall.name}":\n  - ${key}: must be a string`,
          )
        }
        if (rule.type === 'integer' && !Number.isInteger(value)) {
          throw new Error(
            `Validation failed for tool "${toolCall.name}":\n  - ${key}: must be an integer`,
          )
        }
        if (rule.type === 'number' && typeof value !== 'number') {
          throw new Error(
            `Validation failed for tool "${toolCall.name}":\n  - ${key}: must be a number`,
          )
        }
        if (rule.type === 'boolean' && typeof value !== 'boolean') {
          throw new Error(
            `Validation failed for tool "${toolCall.name}":\n  - ${key}: must be a boolean`,
          )
        }
        if (Array.isArray(rule.enum) && !rule.enum.includes(value)) {
          throw new Error(
            `Validation failed for tool "${toolCall.name}":\n  - ${key}: must be one of ${rule.enum.join(', ')}`,
          )
        }
      }
    }
  }
  return cloneJson(raw)
}

export class Agent {
  private _messages: Message[]
  private _tools: AgentTool<any>[]
  private listeners = new Set<Listener>()
  private activeRun: {
    promise: Promise<void>
    resolve: () => void
    abortController: AbortController
  } | null = null
  private streamFn: StreamFn
  private beforeToolCall?: AgentOptions['beforeToolCall']
  private convertToLlm: (messages: AgentMessage[]) => Message[] | Promise<Message[]>
  private _isStreaming = false
  private _streamingMessage: AgentMessage | undefined
  private _pendingToolCalls = new Set<string>()
  private _errorMessage: string | undefined
  readonly state: AgentState
  readonly model: Model<any>

  constructor(options: AgentOptions) {
    const initial = options.initialState
    this.model = initial?.model ?? DEFAULT_MODEL
    const tools = initial?.tools?.slice() ?? []
    const messages = initial?.messages?.slice() ?? []
    const initialMessage = createInitialSystemMessage(
      initial?.systemPrompt,
      tools.map(toToolDeclaration),
    )
    if (messages[0]?.role !== 'system' && initialMessage) messages.unshift(initialMessage)
    this._messages = messages
    this._tools = tools
    this.streamFn = options.streamFn
    this.beforeToolCall = options.beforeToolCall
    this.convertToLlm = options.convertToLlm ?? defaultConvertToLlm
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
    this.state = {
      get messages() {
        return self._messages
      },
      set messages(next: AgentMessage[]) {
        self._messages = next.slice() as Message[]
      },
      get tools() {
        return self._tools
      },
      set tools(next: AgentTool<any>[]) {
        self._tools = next.slice()
      },
      get model() {
        return self.model
      },
      get isStreaming() {
        return self._isStreaming
      },
      get streamingMessage() {
        return self._streamingMessage
      },
      get pendingToolCalls() {
        return self._pendingToolCalls
      },
      get errorMessage() {
        return self._errorMessage
      },
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  abort(): void {
    this.activeRun?.abortController.abort()
  }

  waitForIdle(): Promise<void> {
    return this.activeRun?.promise ?? Promise.resolve()
  }

  reset(): void {
    if (this.activeRun) throw new Error('Agent is already processing. Wait for completion before resetting.')
    const head = this._messages.find((message) => message.role === 'system')
    this._messages = head ? [head] : []
    this._isStreaming = false
    this._streamingMessage = undefined
    this._pendingToolCalls = new Set()
    this._errorMessage = undefined
  }

  async prompt(input: string | UserMessage | UserMessage[]): Promise<void> {
    if (this.activeRun) {
      throw new Error('Agent is already processing a prompt. Wait for completion before continuing.')
    }
    const messages = this.normalizePromptInput(input)
    await this.runPromptMessages(messages)
  }

  async continue(): Promise<void> {
    if (this.activeRun) {
      throw new Error('Agent is already processing. Wait for completion before continuing.')
    }
    if (this._messages.length === 0 || this._messages.every((message) => message.role === 'system')) {
      throw new Error('No messages to continue from')
    }
    const last = this._messages[this._messages.length - 1]
    if (last.role === 'assistant') {
      throw new Error('Cannot continue from message role: assistant')
    }
    await this.runWithLifecycle(async (signal) => {
      const context = { messages: this._messages.slice(), tools: this._tools.slice() }
      await this.emit({ type: 'agent_start' })
      await this.emit({ type: 'turn_start' })
      await this.runLoop(context, [], signal)
    })
  }

  private normalizePromptInput(input: string | UserMessage | UserMessage[]): Message[] {
    if (Array.isArray(input)) return input
    if (typeof input === 'string') {
      return [
        {
          role: 'user',
          content: [{ type: 'text', text: input }],
          timestamp: Date.now(),
        },
      ]
    }
    return [input]
  }

  private async runPromptMessages(messages: Message[]): Promise<void> {
    await this.runWithLifecycle(async (signal) => {
      const context = { messages: this._messages.slice(), tools: this._tools.slice() }
      const initialMessages = declareToolChanges(context, messages)
      const currentContext = {
        ...context,
        messages: [...context.messages, ...initialMessages],
      }
      const newMessages: AgentMessage[] = []
      await this.emit({ type: 'agent_start' })
      await this.emit({ type: 'turn_start' })
      for (const message of initialMessages) {
        await this.emit({ type: 'message_start', message })
        await this.emit({ type: 'message_end', message })
      }
      await this.runLoop(currentContext, newMessages, signal)
    })
  }

  private async runWithLifecycle(executor: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.activeRun) throw new Error('Agent is already processing.')
    const abortController = new AbortController()
    let resolvePromise = () => {}
    const promise = new Promise<void>((resolve) => {
      resolvePromise = resolve
    })
    this.activeRun = { promise, resolve: resolvePromise, abortController }
    this._isStreaming = true
    this._streamingMessage = undefined
    this._errorMessage = undefined
    try {
      await executor(abortController.signal)
    } catch (error) {
      await this.handleRunFailure(error, abortController.signal.aborted)
    } finally {
      this._isStreaming = false
      this._streamingMessage = undefined
      this._pendingToolCalls = new Set()
      this.activeRun?.resolve()
      this.activeRun = null
    }
  }

  private async handleRunFailure(error: unknown, aborted: boolean): Promise<void> {
    const failureMessage: AssistantMessage = {
      role: 'assistant',
      content: [{ type: 'text', text: '' }],
      api: this.model.api,
      provider: this.model.provider,
      model: this.model.id,
      usage: EMPTY_USAGE,
      stopReason: aborted ? 'aborted' : 'error',
      errorMessage: errMsg(error),
      timestamp: Date.now(),
    }
    await this.emit({ type: 'message_start', message: failureMessage })
    await this.emit({ type: 'message_end', message: failureMessage })
    await this.emit({ type: 'turn_end', message: failureMessage, toolResults: [] })
    await this.emit({ type: 'agent_end', messages: [failureMessage] })
  }

  private async runLoop(
    initialContext: { messages: Message[]; tools?: AgentTool<any>[] },
    newMessages: AgentMessage[],
    signal: AbortSignal,
  ): Promise<void> {
    const context = initialContext
    let hasMoreToolCalls = true
    while (hasMoreToolCalls) {
      hasMoreToolCalls = false
      const message = await this.streamAssistantResponse(context, signal)
      newMessages.push(message)
      if (message.stopReason === 'error' || message.stopReason === 'aborted') {
        await this.emit({ type: 'turn_end', message, toolResults: [] })
        await this.emit({ type: 'agent_end', messages: newMessages })
        return
      }
      const toolCalls = message.content.filter((block): block is ToolCall => block.type === 'toolCall')
      const toolResults: ToolResultMessage[] = []
      if (toolCalls.length > 0) {
        const batch =
          message.stopReason === 'length'
            ? await this.failTruncatedToolCalls(toolCalls)
            : await this.executeToolCallsSequential(context, message, toolCalls, signal)
        toolResults.push(...batch.messages)
        hasMoreToolCalls = !batch.terminate
        for (const result of toolResults) {
          context.messages.push(result)
          newMessages.push(result)
        }
      }
      await this.emit({ type: 'turn_end', message, toolResults })
    }
    await this.emit({ type: 'agent_end', messages: newMessages })
  }

  private async streamAssistantResponse(
    context: { messages: Message[]; tools?: AgentTool<any>[] },
    signal: AbortSignal,
  ): Promise<AssistantMessage> {
    const llmMessages = await this.convertToLlm(context.messages)
    const response: AssistantMessageEventStream = await this.streamFn(
      this.model,
      { messages: llmMessages },
      { signal },
    )
    const finalOf = async (): Promise<AssistantMessage> => await response.result()
    let partial: AssistantMessage | null = null
    let addedPartial = false
    for await (const event of response) {
      switch (event.type) {
        case 'start':
          partial = event.partial
          context.messages.push(partial)
          addedPartial = true
          await this.emit({ type: 'message_start', message: { ...partial } })
          break
        case 'text_start':
        case 'text_delta':
        case 'text_end':
        case 'thinking_start':
        case 'thinking_delta':
        case 'thinking_end':
        case 'toolcall_start':
        case 'toolcall_delta':
        case 'toolcall_end': {
          if (!partial) break
          const nextPartial = event.partial
          partial = nextPartial
          context.messages[context.messages.length - 1] = nextPartial
          const assistantEvent = event as AssistantMessageEvent
          await this.emit({
            type: 'message_update',
            assistantMessageEvent: assistantEvent,
            message: { ...nextPartial },
          })
          break
        }
        case 'done':
        case 'error': {
          const finalMessage = await finalOf()
          if (addedPartial) context.messages[context.messages.length - 1] = finalMessage
          else context.messages.push(finalMessage)
          if (!addedPartial) {
            await this.emit({ type: 'message_start', message: { ...finalMessage } })
          }
          await this.emit({ type: 'message_end', message: finalMessage })
          return finalMessage
        }
      }
    }
    const finalMessage = await finalOf()
    if (addedPartial) context.messages[context.messages.length - 1] = finalMessage
    else {
      context.messages.push(finalMessage)
      await this.emit({ type: 'message_start', message: { ...finalMessage } })
    }
    await this.emit({ type: 'message_end', message: finalMessage })
    return finalMessage
  }

  private async failTruncatedToolCalls(toolCalls: ToolCall[]): Promise<{
    messages: ToolResultMessage[]
    terminate: boolean
  }> {
    const messages: ToolResultMessage[] = []
    for (const toolCall of toolCalls) {
      await this.emit({
        type: 'tool_execution_start',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        args: toolCall.arguments,
      })
      const result = createErrorToolResult(
        `Tool call "${toolCall.name}" was not executed: the response hit the output token limit, so its arguments may be truncated. Re-issue the tool call with complete arguments.`,
      )
      await this.emit({
        type: 'tool_execution_end',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        result,
        isError: true,
      })
      const toolResultMessage: ToolResultMessage = {
        role: 'toolResult',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        content: result.content ?? [],
        details: result.details,
        isError: true,
        timestamp: Date.now(),
      }
      await this.emit({ type: 'message_start', message: toolResultMessage })
      await this.emit({ type: 'message_end', message: toolResultMessage })
      messages.push(toolResultMessage)
    }
    return { messages, terminate: false }
  }

  private async executeToolCallsSequential(
    context: { messages: Message[]; tools?: AgentTool<any>[] },
    assistantMessage: AssistantMessage,
    toolCalls: ToolCall[],
    signal: AbortSignal,
  ): Promise<{ messages: ToolResultMessage[]; terminate: boolean }> {
    const messages: ToolResultMessage[] = []
    const finalResults: Array<AgentToolResult<any>> = []
    for (const toolCall of toolCalls) {
      await this.emit({
        type: 'tool_execution_start',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        args: toolCall.arguments,
      })
      const tool = (context.tools ?? []).find((item) => item.name === toolCall.name)
      let result: AgentToolResult<any>
      let isError: boolean
      let durationMs: number | undefined
      if (!tool) {
        result = createErrorToolResult(`Tool ${toolCall.name} not found`)
        isError = true
      } else {
        try {
          const preparedCall = tool.prepareArguments
            ? { ...toolCall, arguments: tool.prepareArguments(toolCall.arguments) as ToolCall['arguments'] }
            : toolCall
          const args = validateToolArguments(tool, preparedCall)
          let blocked: BeforeToolCallResult | undefined
          if (this.beforeToolCall) {
            blocked = await this.beforeToolCall(
              {
                assistantMessage,
                toolCall: preparedCall,
                args,
                context: { messages: context.messages, tools: context.tools },
              },
              signal,
            )
          }
          if (signal.aborted) {
            result = createErrorToolResult('Operation aborted')
            isError = true
          } else if (blocked?.block) {
            result = createErrorToolResult(blocked.reason || 'Tool execution was blocked')
            if (blocked.terminate === true) result.terminate = true
            isError = true
          } else {
            const startedAt = performance.now()
            try {
              const executed = await tool.execute(preparedCall.id, args, signal, () => {})
              durationMs = Math.round(performance.now() - startedAt)
              result = {
                ...executed,
                content: executed.content ?? [],
              }
              isError = executed.isError === true
            } catch (error) {
              durationMs = Math.round(performance.now() - startedAt)
              result = createErrorToolResult(errMsg(error))
              isError = true
            }
          }
        } catch (error) {
          result = createErrorToolResult(errMsg(error))
          isError = true
        }
      }
      finalResults.push(result)
      await this.emit({
        type: 'tool_execution_end',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        result,
        isError,
        ...(durationMs === undefined ? {} : { durationMs }),
      })
      const toolResultMessage: ToolResultMessage = {
        role: 'toolResult',
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        content: result.content ?? [],
        details: result.details,
        usage: result.usage,
        isError,
        ...(durationMs === undefined ? {} : { durationMs }),
        timestamp: Date.now(),
      }
      await this.emit({ type: 'message_start', message: toolResultMessage })
      await this.emit({ type: 'message_end', message: toolResultMessage })
      messages.push(toolResultMessage)
      if (signal.aborted) break
    }
    const terminate =
      finalResults.length > 0 && finalResults.every((item) => item.terminate === true)
    return { messages, terminate }
  }

  private async emit(event: AgentEvent): Promise<void> {
    switch (event.type) {
      case 'message_start':
        this._streamingMessage = event.message
        break
      case 'message_update':
        this._streamingMessage = event.message
        break
      case 'message_end':
        this._streamingMessage = undefined
        this._messages.push(event.message as Message)
        break
      case 'tool_execution_start': {
        const next = new Set(this._pendingToolCalls)
        next.add(event.toolCallId)
        this._pendingToolCalls = next
        break
      }
      case 'tool_execution_end': {
        const next = new Set(this._pendingToolCalls)
        next.delete(event.toolCallId)
        this._pendingToolCalls = next
        break
      }
      case 'turn_end':
        if (event.message.role === 'assistant' && event.message.errorMessage) {
          this._errorMessage = event.message.errorMessage
        }
        break
      case 'agent_end':
        this._streamingMessage = undefined
        break
      default:
        break
    }
    const signal = this.activeRun?.abortController.signal
    if (!signal) throw new Error('Agent listener invoked outside active run')
    for (const listener of this.listeners) {
      await listener(event, signal)
    }
  }
}

export type { AssistantMessage, TextContent }
