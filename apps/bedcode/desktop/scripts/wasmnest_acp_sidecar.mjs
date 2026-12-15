#!/usr/bin/env node
/**
 * WasmNest ACP bridge sidecar
 *
 * 一条 structured run 一个进程：向上通过回环 HTTP 复用既有桥接契约
 * （run-commands 轮询 / run-events 事件上行 / run-commands-ack 回执 /
 * task-status 状态），向下以 JSON-RPC 2.0 over stdio 驱动 ACP adapter。
 *
 * 约束（与插件侧共同遵守）：
 * - 只接受插件经 `WASMNEST_ACP_CONFIG` 注入的 run 身份与项目目录；
 * - 不记录 prompt / 模型输出 / 工具参数正文，日志只留类型、长度、状态与错误码；
 * - 客户端侧 fs / terminal 能力由本进程自己的路径规范化与白名单裁决
 *   （宿主权限门之外的同机进程，不是内核强制）；
 * - elicitation、工作区外 fs、网络型 terminal 一律拒绝，不静默放行。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const CONFIG = (() => {
  try {
    return JSON.parse(process.env.WASMNEST_ACP_CONFIG || '{}')
  } catch {
    return {}
  }
})()

const RUN_ID = String(CONFIG.runId || '')
const PLUGIN_ID = String(CONFIG.pluginId || 'com.wasmnest.bedcode')
const PORT = Number(CONFIG.port || 0)
const CWD = path.resolve(String(CONFIG.cwd || ''))
const WORKSPACE = path.resolve(String(CONFIG.workspaceRoot || CONFIG.cwd || ''))
const AGENT = String(CONFIG.agent || '')
const ADAPTER_ENTRY = String(CONFIG.adapterEntry || '')
const ADAPTER_NAME = String(CONFIG.adapterName || '')
const ADAPTER_VERSION = String(CONFIG.adapterVersion || '')
const EXPECTED_PROTOCOL = Number(CONFIG.protocolVersion || 2)
const CANCEL_GRACE_MS = Number(CONFIG.cancelGraceMs || 5000)
const HTTP_TIMEOUT_MS = 3000
/// prompt 是长任务：轮次结束上限沿用编排 limits 的 30 分钟，不能用普通
/// JSON-RPC 的 30 秒超时把还在跑的一轮误判为失败。
const PROMPT_TIMEOUT_MS = 30 * 60 * 1000
const POLL_INTERVAL_MS = 600
const EVENT_FLUSH_MS = 200
const MAX_EVENT_BATCH = 500
const MAX_TERMINAL_OUTPUT = 1024 * 1024

function log(message) {
  // 只写类型 / 状态 / 错误码；绝不写正文
  process.stderr.write(`[acp-sidecar] ${message}\n`)
}

function fatal(code, message) {
  log(`fatal ${code}: ${message}`)
  void pushTaskStatus('interrupted', code)
  process.exit(1)
}

if (!RUN_ID || !PORT || !CWD || !WORKSPACE || !ADAPTER_ENTRY) {
  fatal('acp-config-invalid', 'runId / port / cwd / adapterEntry are required')
}

const BASE_URL = `http://127.0.0.1:${PORT}/api/plugin/${PLUGIN_ID}`

async function post(pathname, body) {
  const response = await fetch(`${BASE_URL}/${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  })
  let parsed = null
  try {
    parsed = await response.json()
  } catch {
    parsed = null
  }
  return { status: response.status, body: parsed }
}

// ==================== 任务状态 ====================

function eventTime() {
  const now = new Date()
  const ms = String(now.getMilliseconds()).padStart(3, '0')
  return `${now.toISOString().slice(0, 19).replace('T', ' ')}.${ms}`
}

async function pushTaskStatus(status, reason) {
  try {
    await post('task-status', {
      session_id: RUN_ID,
      status,
      reason: String(reason || ''),
      event_time: eventTime(),
      wasmnest_session_id: RUN_ID,
    })
  } catch (error) {
    log(`task-status ${status} failed: ${error?.message || error}`)
  }
}

// ==================== 事件合批 ====================

let pendingEvents = []
let flushTimer = null

function emit(event) {
  if (pendingEvents.length >= MAX_EVENT_BATCH) {
    // 超限不截断丢弃：显性失败，让编排看到协议误用。
    failTurn('event-batch-overflow', 'sidecar produced more than the bridge batch limit')
    return
  }
  pendingEvents.push({ ...event, time: Date.now() })
  if (!flushTimer) {
    flushTimer = setTimeout(() => void flushEvents(), EVENT_FLUSH_MS)
  }
}

async function flushEvents() {
  flushTimer = null
  if (pendingEvents.length === 0) return
  const batch = pendingEvents
  pendingEvents = []
  try {
    const result = await post('run-events', { runId: RUN_ID, events: batch })
    if (result.status === 404) {
      log('run-events: run not found; stopping sidecar')
      shutdown(0)
    }
  } catch (error) {
    log(`run-events failed: ${error?.message || error}`)
  }
}

function emitStatus(state) {
  emit({ type: 'acp.status', state })
}

function emitError(code, message) {
  emit({ type: 'acp.error', code, message: String(message || '').slice(0, 400) })
}

// ==================== JSON-RPC / adapter ====================

class AcpConnection {
  constructor(child) {
    this.child = child
    this.nextId = 1
    this.pending = new Map()
    this.buffer = Buffer.alloc(0)
    this.closed = false
    child.stdout.on('data', (chunk) => this.onData(chunk))
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim()
      if (text) log(`adapter stderr: ${text.slice(0, 400)}`)
    })
    child.on('exit', (code, signal) => {
      this.closed = true
      for (const { reject } of this.pending.values()) {
        reject(new Error(`adapter exited (code=${code}, signal=${signal})`))
      }
      this.pending.clear()
      onAdapterExit(code, signal)
    })
    child.on('error', (error) => {
      log(`adapter spawn error: ${error.message}`)
      this.closed = true
    })
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk])
    for (;;) {
      const parsed = this.takeMessage()
      if (!parsed) break
      this.dispatch(parsed)
    }
  }

  takeMessage() {
    if (this.buffer.length === 0) return null
    const headerMatch = this.buffer.toString('utf8', 0, Math.min(this.buffer.length, 64)).match(/^Content-Length:\s*(\d+)\r?\n/i)
    if (headerMatch) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) return null
      const length = Number(headerMatch[1])
      const bodyStart = headerEnd + 4
      if (this.buffer.length < bodyStart + length) return null
      const body = this.buffer.toString('utf8', bodyStart, bodyStart + length)
      this.buffer = this.buffer.subarray(bodyStart + length)
      return parseJson(body)
    }
    const newline = this.buffer.indexOf('\n')
    if (newline < 0) return null
    const line = this.buffer.toString('utf8', 0, newline).trim()
    this.buffer = this.buffer.subarray(newline + 1)
    if (!line) return null
    return parseJson(line)
  }

  dispatch(message) {
    if (!message || typeof message !== 'object') return
    if (message.id !== undefined && message.method) {
      void this.handleRequest(message)
      return
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) {
        pending.reject(new Error(String(message.error.message || 'json-rpc error')))
      } else {
        pending.resolve(message.result)
      }
      return
    }
    if (message.method) this.handleNotification(message)
  }

  async handleRequest(message) {
    try {
      const result = await handleClientRequest(message.method, message.params || {})
      this.send({ jsonrpc: '2.0', id: message.id, result })
    } catch (error) {
      this.send({
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32601, message: String(error?.message || error) },
      })
    }
  }

  handleNotification(message) {
    if (message.method === 'session/update') {
      handleSessionUpdate(message.params || {})
      return
    }
    emit({ type: 'acp.unknown', method: String(message.method || '') })
  }

  send(message) {
    if (this.closed || !this.child.stdin.writable) return
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  request(method, params, timeoutMs = 30_000) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`json-rpc timeout: ${method}`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method, params) {
    this.send({ jsonrpc: '2.0', method, params })
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch (error) {
    log(`adapter sent invalid JSON: ${String(error?.message || error)}`)
    return null
  }
}

let adapter = null
let sessionId = null
let activeTurn = null
let closing = false

function onAdapterExit(code, signal) {
  if (closing) {
    shutdown(0)
    return
  }
  emitError('adapter-exit', `adapter exited (code=${code}, signal=${signal || 'none'})`)
  void pushTaskStatus('interrupted', 'adapter-exit')
  void flushEvents().finally(() => shutdown(1))
}

function shutdown(code) {
  if (closing) return
  closing = true
  for (const terminal of terminals.values()) {
    try {
      terminal.child.kill('SIGKILL')
    } catch {
      // 进程可能已经退出
    }
  }
  terminals.clear()
  if (adapter && !adapter.closed) {
    try {
      adapter.child.kill('SIGTERM')
    } catch {
      // 同上
    }
  }
  void flushEvents().finally(() => process.exit(code))
}

// ==================== 会话更新 → 桥接事件 ====================

let turnSeq = 0
let blockSeq = 0
const textBuffers = new Map()

function handleSessionUpdate(params) {
  const update = params.update || params
  const kind = String(update.sessionUpdate || update.type || '')
  if (!kind) {
    emit({ type: 'acp.unknown', method: 'session/update' })
    return
  }
  if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
    const block = update.content || update
    const type = String(block.type || (kind === 'agent_thought_chunk' ? 'thinking' : 'text'))
    if (type !== 'text' && type !== 'thinking') return
    const text = String(block.text || '')
    if (!text) return
    const index = Number.isInteger(update.contentIndex) ? update.contentIndex : 0
    const messageId = String(update.messageId || params.messageId || `turn-${turnSeq}`)
    const key = `${messageId}:${kind}:${index}`
    const accumulated = `${textBuffers.get(key) || ''}${text}`
    textBuffers.set(key, accumulated)
    emit({
      type: kind === 'agent_thought_chunk' ? 'acp.thinking' : 'acp.text',
      id: key,
      text: accumulated,
    })
    return
  }
  if (kind === 'tool_call') {
    const callId = String(update.toolCallId || update.toolCallID || `tool-${blockSeq++}`)
    emit({
      type: 'acp.tool_call',
      callId,
      name: String(update.title || update.kind || 'tool'),
      status: String(update.status || 'in_progress'),
    })
    return
  }
  if (kind === 'tool_call_update') {
    const callId = String(update.toolCallId || update.toolCallID || '')
    if (!callId) return
    const status = String(update.status || '')
    if (status === 'completed' || status === 'failed') {
      emit({
        type: 'acp.tool_result',
        callId,
        failed: status === 'failed',
        status,
      })
    } else {
      emit({
        type: 'acp.tool_call',
        callId,
        name: String(update.title || update.kind || 'tool'),
        status: status || 'in_progress',
      })
    }
    return
  }
  if (kind === 'plan') {
    const entries = Array.isArray(update.entries) ? update.entries : []
    emit({
      type: 'acp.plan',
      entries: entries
        .slice(0, 100)
        .map((entry) => ({
          title: String(entry.title || entry.content || '').slice(0, 300),
          status: String(entry.status || ''),
        }))
        .filter((entry) => entry.title),
    })
    return
  }
  if (kind === 'usage_update') {
    emit({ type: 'acp.usage', tokens: update.usage || update })
    return
  }
  if (kind === 'session_info_update' || kind === 'current_mode_update' || kind === 'config_option_update') {
    const model = update.currentModel || update.model || null
    emit({ type: 'acp.meta', model: model ? String(model) : null, title: null })
    return
  }
  // available_commands_update 等不进入事件账本
  emit({ type: 'acp.unknown', method: `session/update:${kind}` })
}

// ==================== 客户端侧能力（fs / terminal / permission） ====================

const terminals = new Map()

function isInside(target) {
  const resolved = path.resolve(target)
  const root = path.resolve(WORKSPACE)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return false
  let cursor = resolved
  for (;;) {
    try {
      const real = fs.realpathSync(cursor)
      return real === root || real.startsWith(`${root}${path.sep}`)
    } catch {
      const parent = path.dirname(cursor)
      if (parent === cursor) return false
      cursor = parent
    }
  }
}

function requireInside(target) {
  if (!isInside(target)) {
    throw new Error('path escapes the workspace')
  }
  return path.resolve(target)
}

function credentialEnv(env) {
  const out = {}
  for (const [key, value] of Object.entries(env || {})) {
    if (/(token|secret|password|passwd|credential|api[_-]?key|auth)/i.test(key)) continue
    out[key] = String(value)
  }
  return out
}

function networkLike(text) {
  return /(\bcurl\b|\bwget\b|\bnc\b|\bnetcat\b|\bssh\b|\bscp\b|\bsocat\b|https?:\/\/)/i.test(
    String(text || ''),
  )
}

function permissionDecision(toolCall) {
  const title = String(toolCall?.title || '')
  const locations = Array.isArray(toolCall?.locations) ? toolCall.locations : []
  if (networkLike(title)) return { allow: false, reason: 'network-denied' }
  for (const location of locations) {
    const target = location?.path || location?.uri
    if (target && !isInside(String(target))) return { allow: false, reason: 'path-denied' }
  }
  const raw = toolCall?.rawInput
  if (raw && typeof raw === 'object') {
    const cwd = raw.cwd || raw.workdir || raw.directory
    if (cwd && !isInside(String(cwd))) return { allow: false, reason: 'path-denied' }
    const command = raw.command || raw.argv
    if (networkLike(Array.isArray(command) ? command.join(' ') : command)) {
      return { allow: false, reason: 'network-denied' }
    }
  }
  return { allow: true, reason: 'workspace-policy' }
}

async function handleClientRequest(method, params) {
  switch (method) {
    case 'fs/read_text_file': {
      const target = requireInside(String(params.path || ''))
      const content = fs.readFileSync(target, 'utf8')
      return { content: content.slice(0, 256 * 1024) }
    }
    case 'fs/write_text_file': {
      const target = requireInside(String(params.path || ''))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, String(params.content || ''), 'utf8')
      return {}
    }
    case 'terminal/create': {
      return createTerminal(params)
    }
    case 'terminal/output': {
      return terminalOutput(params)
    }
    case 'terminal/wait_for_exit': {
      return waitForTerminal(params)
    }
    case 'terminal/kill': {
      const terminal = terminals.get(String(params.terminalId || ''))
      if (terminal) terminal.child.kill('SIGKILL')
      return {}
    }
    case 'terminal/release': {
      const id = String(params.terminalId || '')
      const terminal = terminals.get(id)
      if (terminal) {
        try {
          terminal.child.kill('SIGKILL')
        } catch {
          // 已退出
        }
        terminals.delete(id)
      }
      return {}
    }
    case 'session/request_permission': {
      const decision = permissionDecision(params.toolCall)
      emit({
        type: 'acp.permission',
        callId: String(params.toolCall?.toolCallId || ''),
        tool: String(params.toolCall?.title || '').slice(0, 200),
        decision: decision.allow ? 'allow' : 'deny',
        reason: decision.reason,
      })
      if (!decision.allow) {
        deniedCount += 1
        if (deniedCount >= MAX_DENIALS) {
          failTurn('permission-denied', `denied ${deniedCount} permission requests`)
        }
      }
      const options = Array.isArray(params.options) ? params.options : []
      const wanted = decision.allow ? /allow/i : /reject|deny/i
      const matched =
        options.find((candidate) => wanted.test(String(candidate.kind || ''))) ||
        options.find((candidate) => wanted.test(String(candidate.name || '')))
      // 只在「放行」时才允许兜底取首项：拒绝时若没有明确的拒绝项，
      // 首项可能是 allow，等于把策略拒绝变成放行。拒绝拿不到选项就按取消处理。
      const option = matched || (decision.allow ? options[0] : undefined)
      if (option) {
        return { outcome: { outcome: 'selected', optionId: String(option.optionId || option.id) } }
      }
      return { outcome: { outcome: 'cancelled' } }
    }
    case 'elicitation/create': {
      emitError('elicitation-unsupported', 'P1 rejects elicitation')
      return { action: 'decline' }
    }
    default:
      throw new Error(`unsupported client method: ${method}`)
  }
}

let deniedCount = 0
const MAX_DENIALS = 5

function createTerminal(params) {
  const cwd = params.cwd ? requireInside(String(params.cwd)) : WORKSPACE
  const command = String(params.command || '')
  if (!command) throw new Error('terminal command is required')
  if (networkLike([command, ...(params.args || [])].join(' '))) {
    throw new Error('network terminals are not allowed')
  }
  const id = `term-${Date.now()}-${Math.floor(Math.random() * 1000)}`
  const chunks = []
  const child = spawn(command, Array.isArray(params.args) ? params.args.map(String) : [], {
    cwd,
    env: credentialEnv({ ...process.env, ...(params.env || {}) }),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const terminal = { id, child, chunks, bytes: 0, exit: null, waiters: [] }
  const append = (chunk) => {
    const text = chunk.toString('utf8')
    terminal.bytes += Buffer.byteLength(text)
    chunks.push(text)
    while (terminal.bytes > MAX_TERMINAL_OUTPUT && chunks.length > 1) {
      terminal.bytes -= Buffer.byteLength(chunks.shift())
    }
  }
  child.stdout.on('data', append)
  child.stderr.on('data', append)
  child.on('exit', (exitCode, signal) => {
    terminal.exit = { exitCode, signal }
    for (const resolve of terminal.waiters.splice(0)) resolve(terminal.exit)
  })
  child.on('error', (error) => {
    terminal.exit = { exitCode: null, signal: null, error: error.message }
    for (const resolve of terminal.waiters.splice(0)) resolve(terminal.exit)
  })
  terminals.set(id, terminal)
  return { terminalId: id }
}

function terminalOutput(params) {
  const terminal = terminals.get(String(params.terminalId || ''))
  if (!terminal) throw new Error('terminal not found')
  return {
    output: terminal.chunks.join(''),
    truncated: terminal.bytes >= MAX_TERMINAL_OUTPUT,
    exitStatus: terminal.exit ? { exitCode: terminal.exit.exitCode, signal: terminal.exit.signal } : null,
  }
}

function waitForTerminal(params) {
  const terminal = terminals.get(String(params.terminalId || ''))
  if (!terminal) throw new Error('terminal not found')
  if (terminal.exit) return Promise.resolve({ exitCode: terminal.exit.exitCode, signal: terminal.exit.signal })
  return new Promise((resolve) => terminal.waiters.push(resolve)).then((exit) => ({
    exitCode: exit.exitCode,
    signal: exit.signal,
    error: exit.error,
  }))
}

// ==================== 命令下行 ====================

const seenCommands = new Set()
let polling = false
let pollFailures = 0

async function pollCommands() {
  if (polling || closing) return
  polling = true
  try {
    const result = await post('run-commands', { runId: RUN_ID })
    if (result.status === 404) {
      pollFailures += 1
      if (pollFailures >= 3) {
        log('run-commands: run not found; stopping sidecar')
        shutdown(0)
      }
      return
    }
    if (result.status !== 200) {
      pollFailures += 1
      if (pollFailures >= 10) {
        log(`run-commands: repeated HTTP ${result.status}; stopping sidecar`)
        shutdown(1)
      }
      return
    }
    pollFailures = 0
    const data = result.body?.data || {}
    if (Number(data.protocol || EXPECTED_PROTOCOL) !== EXPECTED_PROTOCOL) {
      fatal(
        'protocol-mismatch',
        `bridge protocol ${data.protocol} != expected ${EXPECTED_PROTOCOL}`,
      )
      return
    }
    const commands = Array.isArray(data.commands) ? data.commands : []
    for (const command of commands) {
      await handleCommand(command)
    }
  } catch (error) {
    pollFailures += 1
    if (pollFailures === 1) log(`run-commands poll failed: ${error?.message || error}`)
  } finally {
    polling = false
  }
}

async function ack(id, ok, error) {
  try {
    await post('run-commands-ack', {
      runId: RUN_ID,
      results: [{ id, ok, error: error ? String(error).slice(0, 300) : undefined }],
    })
  } catch (ackError) {
    log(`ack failed (id=${id}): ${ackError?.message || ackError}`)
  }
}

async function handleCommand(command) {
  const id = Number(command?.id)
  const kind = String(command?.kind || '')
  if (!Number.isInteger(id) || seenCommands.has(id)) return
  seenCommands.add(id)
  const payload = command.payload || {}
  if (kind === 'send') {
    const text = String(payload.text || '')
    if (!text.trim()) {
      await ack(id, false, 'send: empty text')
      return
    }
    if (activeTurn) {
      await ack(id, false, 'send: a turn is already active')
      return
    }
    // 一轮 prompt 可跑 30 分钟：这里必须脱离轮询串行链，否则 cancel /
    // agent-control 会被排在 prompt 后面，取消永远送不进正在跑的轮次。
    // sendPrompt 同步段已先置 activeTurn，后续命令仍会被上面的检查挡住。
    void sendPrompt(id, text)
    return
  }
  if (kind === 'agent-control') {
    await applyAgentControl(id, payload)
    return
  }
  if (kind === 'cancel') {
    await cancelTurn(id)
    return
  }
  await ack(id, false, `unknown command kind: ${kind}`)
}

async function sendPrompt(commandId, text) {
  turnSeq += 1
  blockSeq = 0
  textBuffers.clear()
  deniedCount = 0
  const turn = { id: commandId, started: Date.now(), cancelled: false, done: false }
  activeTurn = turn
  emit({ type: 'acp.turn', phase: 'started', turnId: String(commandId) })
  emitStatus('busy')
  void pushTaskStatus('in_progress', 'acp-turn')
  // 先回执「已接受」：prompt 是长任务，ack 不表示执行完成。
  await ack(commandId, true)
  try {
    const result = await adapter.request(
      'session/prompt',
      {
        sessionId,
        prompt: [{ type: 'text', text }],
      },
      PROMPT_TIMEOUT_MS,
    )
    if (turn.done) return
    turn.done = true
    activeTurn = null
    const stopReason = String(result?.stopReason || result?.stop_reason || 'end_turn')
    const phase = stopReason === 'cancelled' ? 'cancelled' : stopReason === 'refusal' ? 'failed' : 'completed'
    emit({ type: 'acp.turn', phase, turnId: String(commandId), reason: stopReason })
    emitStatus('idle')
    if (phase === 'completed') {
      void pushTaskStatus('completed', stopReason)
    } else {
      emitError(`turn-${phase}`, stopReason)
      void pushTaskStatus('interrupted', stopReason)
    }
  } catch (error) {
    if (turn.done) return
    turn.done = true
    activeTurn = null
    emit({ type: 'acp.turn', phase: 'failed', turnId: String(commandId), reason: 'turn-error' })
    emitStatus('idle')
    emitError('prompt-failed', String(error?.message || error).slice(0, 300))
    void pushTaskStatus('interrupted', 'prompt-failed')
  }
}

async function applyAgentControl(commandId, payload) {
  try {
    const model = payload.model ? String(payload.model) : null
    const level = payload.thinkingLevel ? String(payload.thinkingLevel) : null
    if (model) {
      await adapter.request('session/set_config_option', {
        sessionId,
        configId: 'model',
        value: model,
      })
      emit({ type: 'acp.meta', model, title: null })
    }
    if (level) {
      await adapter.request('session/set_config_option', {
        sessionId,
        configId: 'reasoning_effort',
        value: level,
      })
    }
    await ack(commandId, true)
  } catch (error) {
    await ack(commandId, false, String(error?.message || error).slice(0, 300))
  }
}

async function cancelTurn(commandId) {
  if (!activeTurn) {
    await ack(commandId, true, 'no active turn')
    return
  }
  activeTurn.cancelled = true
  try {
    adapter.notify('session/cancel', { sessionId })
  } catch (error) {
    log(`session/cancel notify failed: ${error?.message || error}`)
  }
  await ack(commandId, true)
  const turn = activeTurn
  setTimeout(() => {
    if (turn.done) return
    turn.done = true
    activeTurn = null
    emit({ type: 'acp.turn', phase: 'cancelled', turnId: String(turn.id), reason: 'cancel-grace-expired' })
    emitStatus('idle')
    void pushTaskStatus('interrupted', 'cancel-grace-expired')
    void flushEvents().finally(() => shutdown(0))
  }, CANCEL_GRACE_MS)
}

function failTurn(code, message) {
  const turnId = activeTurn ? String(activeTurn.id) : ''
  if (activeTurn && !activeTurn.done) {
    activeTurn.done = true
    activeTurn = null
    emit({ type: 'acp.turn', phase: 'failed', turnId, reason: code })
  }
  emitError(code, message)
  emitStatus('idle')
  void pushTaskStatus('interrupted', code)
}

// ==================== 启动 ====================

async function main() {
  log(`starting (run=${RUN_ID}, agent=${AGENT}, adapter=${ADAPTER_NAME}@${ADAPTER_VERSION})`)
  // npm 包的 bin 可能是 JS 入口，也可能是自带 shebang / 原生可执行文件：
  // 只有 JS 后缀才用 node 解释，其余直接执行（Windows 的 .cmd shim 仍按原样）。
  const adapterIsScript = /\.(?:mjs|cjs|js)$/i.test(ADAPTER_ENTRY)
  const adapterCommand = adapterIsScript ? process.execPath : ADAPTER_ENTRY
  const adapterArgs = adapterIsScript ? [ADAPTER_ENTRY] : []
  adapter = new AcpConnection(
    spawn(adapterCommand, adapterArgs, {
      cwd: CWD,
      env: credentialEnv(process.env),
      stdio: ['pipe', 'pipe', 'pipe'],
    }),
  )
  try {
    await adapter.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: true, writeTextFile: true },
        terminal: true,
      },
      clientInfo: { name: 'wasmnest-bedcode', version: '0.1.0' },
    })
    const session = await adapter.request('session/new', { cwd: CWD, mcpServers: [] })
    sessionId = String(session?.sessionId || session?.session_id || '')
    if (!sessionId) throw new Error('session/new returned no sessionId')
    emit({ type: 'acp.session', sessionId, title: null, model: null })
    emitStatus('idle')
    await pushTaskStatus('idle', 'session-ready')
    await pollCommands()
    setInterval(() => void pollCommands(), POLL_INTERVAL_MS)
    log(`session established (session=${sessionId.slice(0, 8)}…)`)
  } catch (error) {
    emitError('session-start-failed', String(error?.message || error).slice(0, 300))
    await flushEvents()
    await pushTaskStatus('interrupted', 'session-start-failed')
    shutdown(1)
  }
}

process.on('SIGTERM', () => shutdown(0))
process.on('SIGINT', () => shutdown(0))
process.on('uncaughtException', (error) => {
  log(`uncaught exception: ${error?.message || error}`)
  emitError('sidecar-crash', String(error?.message || error).slice(0, 300))
  void flushEvents().finally(() => shutdown(1))
})
process.on('unhandledRejection', (error) => {
  log(`unhandled rejection: ${error?.message || error}`)
  emitError('sidecar-crash', String(error?.message || error).slice(0, 300))
  void flushEvents().finally(() => shutdown(1))
})

void main()