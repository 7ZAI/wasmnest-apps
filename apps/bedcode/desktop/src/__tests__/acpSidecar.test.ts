// @vitest-environment node

/**
 * ACP sidecar 契约测试（真实子进程 + 假 adapter + 假桥接 HTTP）
 *
 * 这条链路没有编译期形状检查：sidecar 用 JSON-RPC 驱动 adapter，再把事件翻译
 * 成桥接载荷。测试直接起真实 sidecar 进程与一个按 ACP 形状回放的假 adapter，
 * 断言「session 建立 → 命令下行 → 流式事件 → 状态完成 → 回执」。
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

interface BridgeCall {
  path: string
  body: Record<string, unknown>
}

interface QueuedCommand {
  id: number
  kind: string
  payload: Record<string, unknown>
}

const SIDECAR = fileURLToPath(new URL('../../scripts/wasmnest_acp_sidecar.mjs', import.meta.url))
const RUN_ID = 'run-acp-sidecar-test'

const FAKE_ADAPTER = `
import readline from 'node:readline'

const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n')
const rl = readline.createInterface({ input: process.stdin })
let pendingPromptId = null
let permissionPromptId = null

rl.on('line', (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (message.id === 9001 && !message.method) {
    // 收到 sidecar 对权限请求的裁决：把选中的 optionId（或 cancelled）回显成文本
    const outcome = message.result?.outcome || {}
    const label = outcome.optionId || outcome.outcome || 'none'
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-test',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'chosen:' + label },
        },
      },
    })
    if (permissionPromptId !== null) {
      send({ jsonrpc: '2.0', id: permissionPromptId, result: { stopReason: 'end_turn' } })
      permissionPromptId = null
    }
    return
  }
  if (message.method === 'initialize') {
    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: 1 } })
    return
  }
  if (message.method === 'session/new') {
    send({ jsonrpc: '2.0', id: message.id, result: { sessionId: 'sess-test' } })
    return
  }
  if (message.method === 'session/prompt') {
    const text = String(message.params?.prompt?.[0]?.text || '')
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-test',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'hello from fake adapter' },
        },
      },
    })
    if (text.includes('slow')) {
      // 慢轮次：挂住 prompt，等 session/cancel 通知再以 cancelled 收敛
      pendingPromptId = message.id
      return
    }
    if (text.includes('guard')) {
      // 权限请求：只有 allow 与自定义两个选项，没有任何 reject 项。
      // 策略拒绝时 sidecar 不得兜底选中 allow。
      permissionPromptId = message.id
      send({
        jsonrpc: '2.0',
        id: 9001,
        method: 'session/request_permission',
        params: {
          sessionId: 'sess-test',
          toolCall: {
            toolCallId: 't1',
            title: 'run curl https://example.com',
            locations: [],
          },
          options: [
            { optionId: 'opt-allow', name: 'Allow', kind: 'allow_once' },
            { optionId: 'opt-other', name: 'Other', kind: 'other' },
          ],
        },
      })
      return
    }
    send({ jsonrpc: '2.0', id: message.id, result: { stopReason: 'end_turn' } })
    return
  }
  if (message.method === 'session/cancel') {
    if (pendingPromptId !== null) {
      send({ jsonrpc: '2.0', id: pendingPromptId, result: { stopReason: 'cancelled' } })
      pendingPromptId = null
    }
    return
  }
  if (message.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: message.id, result: {} })
    return
  }
  if (message.id !== undefined) {
    send({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: 'unsupported in fake adapter' },
    })
  }
})
`

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, timeoutMs = 12_000): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return
    await sleep(50)
  }
  throw new Error('timed out waiting for sidecar contract condition')
}

describe('wasmnest ACP sidecar', () => {
  let server: Server
  let child: ChildProcessWithoutNullStreams | null = null
  let workspace = ''
  let calls: BridgeCall[] = []
  let queued: QueuedCommand[] = []
  let stderr = ''

  const eventList = () =>
    calls
      .filter((call) => call.path === 'run-events')
      .flatMap((call) => (call.body as { events?: Record<string, unknown>[] }).events ?? [])

  beforeEach(async () => {
    calls = []
    queued = []
    stderr = ''
    workspace = mkdtempSync(join(tmpdir(), 'wasmnest-acp-'))
    writeFileSync(join(workspace, 'adapter.mjs'), FAKE_ADAPTER)

    server = createServer((request, response) => {
      let raw = ''
      request.on('data', (chunk) => {
        raw += chunk
      })
      request.on('end', () => {
        const path = (request.url || '').split('/').filter(Boolean).pop() || ''
        let body: Record<string, unknown> = {}
        try {
          body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
        } catch {
          body = {}
        }
        calls.push({ path, body })
        let data: Record<string, unknown> = {}
        if (path === 'run-commands') {
          // 每次轮询取走队列里的命令；测试据此在轮次进行中投递 cancel。
          data = { protocol: 2, commands: queued.splice(0) }
        }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ code: 0, message: 'ok', data }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no server port')

    child = spawn(process.execPath, [SIDECAR], {
      cwd: workspace,
      env: {
        ...process.env,
        WASMNEST_ACP_CONFIG: JSON.stringify({
          runId: RUN_ID,
          pluginId: 'com.wasmnest.bedcode',
          port: address.port,
          cwd: workspace,
          workspaceRoot: workspace,
          agent: 'codex',
          adapterName: 'codex-acp',
          adapterVersion: '2.13.0',
          adapterEntry: join(workspace, 'adapter.mjs'),
          protocolVersion: 2,
          cancelGraceMs: 2000,
        }),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
  })

  afterEach(async () => {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM')
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), 2000)
        child?.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
    child = null
    await new Promise<void>((resolve) => server.close(() => resolve()))
    if (workspace) rmSync(workspace, { recursive: true, force: true })
  })

  it('establishes a session, consumes a prompt and reports completion', async () => {
    queued.push({ id: 1, kind: 'send', payload: { text: 'do work' } })
    await waitFor(() =>
      calls.some(
        (call) =>
          call.path === 'task-status' && (call.body as { status?: string }).status === 'completed',
      ),
    )

    await waitFor(() => eventList().some((event) => event.type === 'acp.session'))
    const events = eventList()
    expect(events.some((event) => event.type === 'acp.session')).toBe(true)
    expect(
      events.some(
        (event) =>
          event.type === 'acp.text' &&
          String((event as { text?: string }).text || '').includes('hello from fake adapter'),
      ),
      `stderr: ${stderr}`,
    ).toBe(true)

    const ack = calls.find((call) => call.path === 'run-commands-ack')
    expect(ack?.body).toMatchObject({ runId: RUN_ID, results: [{ id: 1, ok: true }] })

    const statuses = calls
      .filter((call) => call.path === 'task-status')
      .map((call) => (call.body as { status?: string }).status)
    expect(statuses).toContain('in_progress')
    expect(statuses).toContain('completed')

    // 所有上行都绑定同一条运行；sidecar 不得认领别的 run。
    for (const call of calls.filter(
      (entry) => entry.path === 'run-events' || entry.path === 'run-commands',
    )) {
      expect((call.body as { runId?: string }).runId).toBe(RUN_ID)
    }
  }, 20_000)

  it('accepts cancel while a turn is still running', async () => {
    queued.push({ id: 1, kind: 'send', payload: { text: 'slow work' } })
    await waitFor(() =>
      eventList().some((event) => event.type === 'acp.turn' && event.phase === 'started'),
    )

    // 轮次进行中投递 cancel：sidecar 的轮询不能被 prompt 串行链卡住。
    queued.push({ id: 2, kind: 'cancel', payload: {} })
    await waitFor(
      () =>
        calls.some(
          (call) =>
            call.path === 'run-commands-ack' && JSON.stringify(call.body).includes('"id":2'),
        ),
      6_000,
    )

    const cancelAck = calls.find(
      (call) => call.path === 'run-commands-ack' && JSON.stringify(call.body).includes('"id":2'),
    )
    expect(cancelAck?.body).toMatchObject({ runId: RUN_ID, results: [{ id: 2, ok: true }] })

    // 假 adapter 收到 session/cancel 后以 cancelled 收敛当前轮
    await waitFor(
      () => eventList().some((event) => event.type === 'acp.turn' && event.phase === 'cancelled'),
      6_000,
    )
  }, 20_000)

  it('never selects an allow option for a policy-denied request', async () => {
    queued.push({ id: 1, kind: 'send', payload: { text: 'guard work' } })

    await waitFor(() => eventList().some((event) => event.type === 'acp.permission'))
    const permission = eventList().find((event) => event.type === 'acp.permission')
    expect(permission?.decision).toBe('deny')

    // 选项里没有任何 reject 项：sidecar 必须回 cancelled，不能兜底选 allow
    await waitFor(() =>
      eventList().some(
        (event) =>
          event.type === 'acp.text' &&
          String((event as { text?: string }).text || '').includes('chosen:'),
      ),
    )
    const chosen = eventList().find(
      (event) =>
        event.type === 'acp.text' &&
        String((event as { text?: string }).text || '').includes('chosen:'),
    ) as { text?: string } | undefined
    // 文本事件是累积快照：断言尾部裁决值，并确认没有选中 allow 项
    expect(chosen?.text).toContain('chosen:cancelled')
    expect(chosen?.text).not.toContain('opt-allow')
  }, 20_000)
})
