/**
 * useTerminalSubscription 单元测试（票 05：live 门控 = 收 subscribed + 超时兜底；
 * 订阅重试）
 *
 * 覆盖：
 * 1. 门控：phase 到达 'live'（收 subscribed）+ replayDone + firstFit → settled；
 *    phase 停在中间态（connecting/auth）不提前放行；订阅失败/无输出会话 →
 *    HISTORY_SETTLE_TIMEOUT_MS 超时兜底放行（timeout）。
 * 2. 订阅重试：订阅失败首次 toast + 3s 重试；成功收敛后停止；已订阅期间
 *    重试定时器不重播（fresh subscribe 翻转保护）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { useTerminalBufferStore, SUBSCRIBE_ACK_TIMEOUT_MS, RECONNECT_STALL_TIMEOUT_MS } from '../store'
import { useTerminalSubscription, HISTORY_SETTLE_TIMEOUT_MS, SUBSCRIBE_RETRY_INTERVAL_MS } from '../composables/useTerminalSubscription'
import type { TerminalKernelContext } from '../composables/terminalKernel'

// 票 15：域宿主服务 mock —— 命令面按旧断言面分发到 cmd spy；
// 事件经内存 handler 表注入（terminal-state / terminal-resync）
const mocks = vi.hoisted(() => {
  const cmd = {
    terminalSubscribe: vi.fn(async (_sid: string) => {}),
    terminalUnsubscribe: vi.fn(async (_sid: string) => {}),
    terminalUnsubscribeAll: vi.fn(async () => {}),
    terminalRemove: vi.fn(async (_sid: string) => {}),
    terminalSendInput: vi.fn(async (_sid: string, _data: string, _key?: string | null) => {}),
    terminalAckRendered: vi.fn(async (_sid: string, _offset: number) => {}),
    terminalGetState: vi.fn(async (sessionId: string) => ({
      sessionId,
      phase: 'idle',
      cursor: 0,
      acked: 0,
      stopped: false,
      subscribed: false,
    })),
  }
  const dispatch: Record<string, (args: any) => unknown> = {
    'bedcode.subscribe': (a) => cmd.terminalSubscribe(a?.sessionId),
    'bedcode.unsubscribe': (a) => cmd.terminalUnsubscribe(a?.sessionId),
    'bedcode.unsubscribe-all': () => cmd.terminalUnsubscribeAll(),
    'bedcode.remove': (a) => cmd.terminalRemove(a?.sessionId),
    'bedcode.send-input': (a) => cmd.terminalSendInput(a?.sessionId, a?.data, a?.specialKey),
    'bedcode.ack-rendered': (a) => cmd.terminalAckRendered(a?.sessionId, a?.offset),
    'bedcode.get-state': (a) => cmd.terminalGetState(a?.sessionId),
  }
  return {
    cmd,
    invoke: vi.fn(async (command: string, args?: any) => dispatch[command]?.(args)),
    toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn() },
    eventHandlers: {} as Record<string, ((payload: unknown) => void)[]>,
  }
})

vi.mock('../host', () => ({
  invokeTerminal: (command: string, args?: any) => mocks.invoke(command, args),
  t: (key: string) => key,
  toast: mocks.toast,
  logger: { log: () => {}, debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  events: {
    on: (event: string, handler: (payload: unknown) => void) => {
      ;(mocks.eventHandlers[event] ??= []).push(handler)
      return { dispose: () => {} }
    },
  },
}))

// isMockSession 经 SDK getMobileApi 判定（测试环境非 mock 会话）
vi.mock('@binblink/wasmnest-plugin-sdk-mobile', () => ({
  getMobileApi: () => ({
    mockSessionId: null,
    // 页面通道登记（registerRealtimeHandler → markPageEntered 需要）
    openTerminalStream: () => Promise.resolve({ dispose: () => {} }),
  }),
}))

const { cmd, eventHandlers } = mocks
const toastMock = mocks.toast

/** 注入 terminal-state 事件（store 的 events.on 回调直接收 payload） */
function emitState(payload: Record<string, unknown>): void {
  for (const fn of eventHandlers['plugin:bedcode:terminal-state'] ?? []) fn(payload)
}

function makeCtx(overrides?: Partial<TerminalKernelContext>): TerminalKernelContext {
  return {
    getSessionId: () => 's1',
    isConnected: () => true,
    isSessionActive: () => true,
    terminalRef: { value: null } as any,
    fitAddonRef: { value: null } as any,
    ...overrides,
  } as TerminalKernelContext
}

async function flushAsync(n = 3) {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0))
}

describe('useTerminalSubscription（票 05：subscribed 门控 + 超时兜底 + 订阅重试）', () => {
  let store: ReturnType<typeof useTerminalBufferStore>

  beforeEach(async () => {
    setActivePinia(createPinia())
    store = useTerminalBufferStore()
    vi.clearAllMocks()
    for (const key of Object.keys(eventHandlers)) delete eventHandlers[key]
    // 预注册事件监听（subscribeSession 路径）
    await store.subscribeSession('s1')
    cmd.terminalSubscribe.mockClear()
    await flushAsync()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('渲染就绪门控（subscribed = phase=live + replayDone + fit）', () => {
    it('三条件齐备 → settled', async () => {
      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      sub.armGate()

      // replayDone（新协议立即触发）+ fit
      sub.markReplayDone()
      sub.markFirstFitDone()
      await flushAsync()

      // 未到 live：不提前放行
      let settled = false
      const p = sub.waitForHistoryGate().then((r) => {
        settled = r === 'settled'
      })

      // 收 subscribed → phase=live
      emitState({ session_id: 's1', phase: 'live', detail: 'subscribed' })
      const result = await Promise.race([p, Promise.resolve('__pending')])
      expect(result === 'settled' || (await p) === undefined).toBe(true)
      await p
      expect(settled).toBe(true)
    })

    it('phase 停在中间态（connecting）：不提前放行（等 subscribed；超时兜底）', async () => {
      vi.useFakeTimers()
      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      sub.armGate()
      sub.markReplayDone()
      sub.markFirstFitDone()

      emitState({ session_id: 's1', phase: 'connecting' })
      let gate: string | null = null
      const p = sub.waitForHistoryGate().then((r) => (gate = r))

      // 中间态不提前放行：兜底窗口过半仍未定
      await vi.advanceTimersByTimeAsync(HISTORY_SETTLE_TIMEOUT_MS / 2)
      expect(gate).toBeNull()

      // 8s 兜底窗口到期放行（server 门控自兜底 settle；mask 不悬挂）
      await vi.advanceTimersByTimeAsync(HISTORY_SETTLE_TIMEOUT_MS + 100)
      await p
      expect(gate).toBe('settled')
    })

    it('无输出会话（mock/非活跃）：settleServerHistoryNow 立即放行订阅条件', async () => {
      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      sub.armGate()
      sub.markReplayDone()
      sub.markFirstFitDone()
      sub.settleServerHistoryNow()
      const result = await sub.waitForHistoryGate()
      expect(result).toBe('settled')
    })
  })

  describe('订阅重试（subscribeWithRetry）', () => {
    it('订阅失败：首次 toast + 定时重试；成功收敛后停止', async () => {
      vi.useFakeTimers()
      // beforeEach 的在途订阅先复位（模拟链路已断、信念回落），否则一页一代
      // 去重会把下面的首次 invoke 当成重复意图跳过
      emitState({ session_id: 's1', phase: 'idle', detail: 'unsubscribed' })
      // 首次 invoke 失败（Rust 侧错误）
      cmd.terminalSubscribe.mockRejectedValueOnce(new Error('link error'))

      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      const p = sub.subscribeWithRetry()
      await vi.advanceTimersByTimeAsync(0) // 冲刷失败路径（微任务链）

      expect(toastMock.error).toHaveBeenCalledWith('terminal.subscribeFailed')

      // 重试窗口到期：Rust 恢复 → 订阅成功 → subscribed 事件收敛
      cmd.terminalSubscribe.mockResolvedValue(undefined)
      await vi.advanceTimersByTimeAsync(SUBSCRIBE_RETRY_INTERVAL_MS + 100)
      emitState({ session_id: 's1', phase: 'live', detail: 'subscribed' })
      await vi.advanceTimersByTimeAsync(0)

      // 收敛后不再发起新 subscribe（fresh subscribe 翻转保护：重试不再重播）
      const callsAfterSettle = cmd.terminalSubscribe.mock.calls.length
      await vi.advanceTimersByTimeAsync(SUBSCRIBE_RETRY_INTERVAL_MS * 2)
      expect(cmd.terminalSubscribe.mock.calls.length).toBe(callsAfterSettle)
      expect(toastMock.error).toHaveBeenCalledTimes(1)
      sub.disposeSubscription()
      await p
    })

    it('已订阅期间触发 subscribeWithRetry：仍发起一次 fresh subscribe（页面挂载语义）', async () => {
      // 预加载后进入终端页：页面挂载复位重放窗口/在屏内容，belief 已真仍需重播一次
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState({ session_id: 's1', phase: 'live', detail: 'subscribed' })
      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      await sub.subscribeWithRetry()
      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')
      sub.disposeSubscription()
    })

    it('已停止会话：订阅不发起（早退 null）', async () => {
      store.markSessionStopped('s1')
      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      await sub.subscribeWithRetry()
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
      sub.disposeSubscription()
    })

    it('未连接：不发起订阅、不提示订阅失败（等 isConnected watch 重发）', async () => {
      emitState({ session_id: 's1', phase: 'idle', detail: 'unsubscribed' })
      cmd.terminalSubscribe.mockClear()
      const sub = useTerminalSubscription(makeCtx({ isConnected: () => false }), {
        bufferStore: store,
        subscribeSession: store.subscribeSession,
      })

      await sub.subscribeWithRetry()

      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
      expect(toastMock.error).not.toHaveBeenCalled()
      sub.disposeSubscription()
    })

    it('设备断开→重连：断开时静默跳过，连接恢复后订阅正常发起', async () => {
      emitState({ session_id: 's1', phase: 'idle', detail: 'unsubscribed' })
      let connected = false
      const sub = useTerminalSubscription(makeCtx({ isConnected: () => connected }), {
        bufferStore: store,
        subscribeSession: store.subscribeSession,
      })

      // 断开期间（含设备断开的全量退订）不得订阅、不得弹失败提示
      store.markAllUnsubscribed()
      await sub.subscribeWithRetry()
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
      expect(toastMock.error).not.toHaveBeenCalled()

      // 连接恢复：TerminalView 的 isConnected watch 会再次触发订阅
      connected = true
      await sub.subscribeWithRetry()
      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')
      sub.disposeSubscription()
    })

    // #9：订阅回包丢失时 `subscribing` 去重会让重试链永久空转（终端永久空白）
    it('订阅确认丢失（subscribed 不到）：看门狗超窗后重新 subscribe', async () => {
      vi.useFakeTimers()
      emitState({ session_id: 's1', phase: 'idle', detail: 'unsubscribed' })
      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      await sub.subscribeWithRetry()
      expect(cmd.terminalSubscribe).toHaveBeenCalledTimes(1)

      // 首轮重试（3s）仍在看门狗窗口内：去重跳过，不重复重播
      await vi.advanceTimersByTimeAsync(SUBSCRIBE_RETRY_INTERVAL_MS + 100)
      expect(cmd.terminalSubscribe).toHaveBeenCalledTimes(1)

      // 越过看门狗窗口后的下一轮：判定本轮订阅意图失效，重新 fresh subscribe
      await vi.advanceTimersByTimeAsync(SUBSCRIBE_ACK_TIMEOUT_MS)
      expect(cmd.terminalSubscribe).toHaveBeenCalledTimes(2)
      sub.disposeSubscription()
    })

    // #9：插件会话缺失重试发 retry（不 close）——前端必须放开 subscribing 才能真的再订阅
    it('会话缺失 retry 信号：清 subscribing，重试链能再次 subscribe', async () => {
      vi.useFakeTimers()
      emitState({ session_id: 's1', phase: 'idle', detail: 'unsubscribed' })
      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      await sub.subscribeWithRetry()
      expect(cmd.terminalSubscribe).toHaveBeenCalledTimes(1)

      emitState({ session_id: 's1', phase: 'connecting', detail: 'retry' })
      expect(store.getBuffer('s1')?.subscribing).toBe(false)

      await vi.advanceTimersByTimeAsync(SUBSCRIBE_RETRY_INTERVAL_MS + 100)
      expect(cmd.terminalSubscribe).toHaveBeenCalledTimes(2)
      sub.disposeSubscription()
    })

    // #9：宿主退避永远不回来时，重连态不得成为新的永久卡死
    it('断线重连长期无 ws:open：停滞超窗后兜底重订阅', async () => {
      vi.useFakeTimers()
      emitState({ session_id: 's1', phase: 'idle', detail: 'unsubscribed' })
      const sub = useTerminalSubscription(makeCtx(), { bufferStore: store, subscribeSession: store.subscribeSession })
      emitState({ session_id: 's1', phase: 'connecting', detail: 'reconnecting' })

      // 重连中：不重播（插件会在 ws:open 后自行重订阅）
      await sub.subscribeWithRetry()
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()

      // 停滞窗口内只保留观察链
      await vi.advanceTimersByTimeAsync(RECONNECT_STALL_TIMEOUT_MS / 2)
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()

      // 越过停滞窗口 → 放弃等待并 fresh subscribe
      await vi.advanceTimersByTimeAsync(RECONNECT_STALL_TIMEOUT_MS / 2 + SUBSCRIBE_RETRY_INTERVAL_MS + 100)
      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')
      expect(store.getBuffer('s1')?.reconnecting).toBe(false)
      sub.disposeSubscription()
    })
  })
})