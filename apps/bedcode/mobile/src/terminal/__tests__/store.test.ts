/**
 * terminalBuffer store 单元测试（票 05：终端流新协议 + 本地字节计数）
 *
 * 覆盖：fresh subscribe 触发（已订阅也重播）、terminal-state 事件同步
 * phase/subscribed、裸字节输出交付（本地计数 + hasRenderedContent）、
 * resync 清屏重锚（有内容才清/提示）、停止帧、生命周期（停止/恢复/删除/
 * 页面进出 = 关闭链路）、输入门控、渲染背压 ack。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

// 票 15：域宿主服务 mock —— 命令面按旧断言面分发到 cmd spy；
// 事件经内存 handler 表注入；页面字节流经 SDK getMobileApi().openTerminalStream 捕获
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
    eventHandlers: {} as Record<string, ((payload: unknown) => void)[]>,
    /** openTerminalStream 捕获（页面通道登记/注销） */
    streamCalls: [] as {
      sessionId: string
      onBytes: (b: Uint8Array) => void
      disposed: boolean
      dispose: () => void
    }[],
    /** 页面通道登记落定控制：true = 登记挂起，由用例显式落定（验证「登记→订阅」序） */
    deferStreamRegistration: false,
    pendingStreamResolvers: [] as (() => void)[],
    /** 页面通道登记失败控制：true = openTerminalStream 直接拒绝（#13 失败路径） */
    failStreamRegistration: false,
  }
})

vi.mock('../host', () => ({
  invokeTerminal: (command: string, args?: any) => mocks.invoke(command, args),
  t: (key: string) => key,
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  logger: { log: () => {}, debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  events: {
    on: (event: string, handler: (payload: unknown) => void) => {
      ;(mocks.eventHandlers[event] ??= []).push(handler)
      return { dispose: () => {} }
    },
  },
}))

vi.mock('@binblink/wasmnest-plugin-sdk-mobile', () => ({
  getMobileApi: () => ({
    mockSessionId: null,
    openTerminalStream: (sessionId: string, onBytes: (b: Uint8Array) => void) => {
      const entry: {
        sessionId: string
        onBytes: (b: Uint8Array) => void
        disposed: boolean
        dispose: () => void
      } = {
        sessionId,
        onBytes,
        disposed: false,
        dispose: () => {
          entry.disposed = true
        },
      }
      mocks.streamCalls.push(entry)
      const handle = { dispose: entry.dispose }
      if (mocks.failStreamRegistration) {
        return Promise.reject(new Error('terminal_page_subscribe failed (mock)'))
      }
      if (mocks.deferStreamRegistration) {
        return new Promise<typeof handle>((resolve) => {
          mocks.pendingStreamResolvers.push(() => resolve(handle))
        })
      }
      return Promise.resolve(handle)
    },
  }),
}))

const { cmd, eventHandlers } = mocks

import { SESSION_STOP_GRACE_MS, useTerminalBufferStore } from '../store'

// 票 12：事件源 = com.wasmnest.bedcode 插件 emit（事件名用短命名空间
// `bedcode`——Tauri 事件名不允许 `.`，插件 reverse-DNS id 不能直接进事件名）。
// 与 store 内常量保持字面同步（store 不导出这两个常量，此处按事件名字面锁）
const TERMINAL_STATE_EVENT = 'plugin:bedcode:terminal-state'
const TERMINAL_RESYNC_EVENT = 'plugin:bedcode:terminal-resync'

/** 取会话最近一次经 openTerminalStream 登记的页面流 */
function pageStream(sessionId: string) {
  const stream = mocks.streamCalls.filter((c) => c.sessionId === sessionId).pop()
  if (!stream) throw new Error(`no page stream for ${sessionId}`)
  return stream
}

/** 经段2 页面流投递一段裸字节（新协议：无帧头、无 per-frame offset） */
function emitRaw(sessionId: string, data: string) {
  pageStream(sessionId).onBytes(new TextEncoder().encode(data))
}

/** 模拟 Rust 推送链路状态事件 */
function emitState(sessionId: string, phase: string, detail?: string) {
  for (const fn of eventHandlers[TERMINAL_STATE_EVENT] ?? []) {
    fn({ session_id: sessionId, phase, detail })
  }
}

/** 模拟 Rust 推送重锚事件（ring_resync / 重订阅回包） */
function emitResync(sessionId: string, offset: number, reason?: string) {
  for (const fn of eventHandlers[TERMINAL_RESYNC_EVENT] ?? []) {
    fn({ session_id: sessionId, offset, reason })
  }
}

async function flushAsync(n = 3) {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0))
}

describe('terminalBuffer store（票 05：新协议 + 本地字节计数）', () => {
  let store: ReturnType<typeof useTerminalBufferStore>

  /** 投递一段字节并模拟 xterm 解析完成（hasRenderedContent / 重放窗口的推进点） */
  function emitParsed(sessionId: string, data: string) {
    emitRaw(sessionId, data)
    store.noteParsedBytes(sessionId, new TextEncoder().encode(data).byteLength)
  }

  beforeEach(async () => {
    setActivePinia(createPinia())
    store = useTerminalBufferStore()
    vi.clearAllMocks()
    for (const key of Object.keys(eventHandlers)) delete eventHandlers[key]
    mocks.streamCalls.length = 0
    mocks.deferStreamRegistration = false
    mocks.pendingStreamResolvers.length = 0
    mocks.failStreamRegistration = false
    // 预注册事件监听：subscribeSession（任意路径触发）即 ensureEventListeners，
    // 挂载/测试中 emitState/emitRaw 依赖监听已就位（惰性注册是异步的）
    await store.subscribeSession('s1')
    cmd.terminalSubscribe.mockClear()
    await flushAsync()
  })

  describe('订阅触发（fresh subscribe 语义：已订阅也重播）', () => {
    it('subscribeSession 等在途页面通道登记落定后才发订阅（否则整段重放被无通道丢弃）', async () => {
      // 页面通道登记（terminal_page_subscribe）与订阅（bedcode.subscribe）
      // 是两条独立异步调用：订阅先落地时桌面端立即整段重放，而宿主窄转发表还没有
      // 通道 → 全部重放字节被 dropped_no_channel 丢弃且无自愈路径（历史缺失）。
      // 开一个新页面生命周期：复位重放窗口与在屏内容（否则一条一代去重会拦下本次调用）
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      await flushAsync()
      emitState('s1', 'live', 'subscribed')
      cmd.terminalSubscribe.mockClear()
      mocks.streamCalls.length = 0
      mocks.deferStreamRegistration = true
      store.markPageEntered('s1')
      const pending = store.subscribeSession('s1')
      await flushAsync()
      // 登记未落定：订阅不得先发
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()

      // 登记落定 → 订阅随即发出
      for (const resolve of mocks.pendingStreamResolvers.splice(0)) resolve()
      await pending
      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')
      expect(mocks.streamCalls.length).toBe(1) // 通道确实先登记
    })

    it('subscribeSession 触发 terminalSubscribe；terminal-state 事件同步 subscribed', async () => {
      // 页面挂载（复位重放窗口/在屏内容）后，即使链路已 live 也要再订阅拿回放；
      // 否则一页一代去重会把本次调用当成重复意图跳过
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      cmd.terminalSubscribe.mockClear()

      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')

      // 订阅回包：收 subscribed → phase=live → subscribed=true
      emitState('s1', 'live', 'subscribed')
      const buffer = store.getBuffer('s1')!
      expect(buffer.phase).toBe('live')
      expect(buffer.subscribed).toBe(true)
      expect(buffer.subscribing).toBe(false)
    })

    it('页面挂载后（重放窗口复位）即便已 live 也再订阅一次拿回放', async () => {
      // 页面挂载语义：新 xterm 实例需要拿到本代会话输出。registerRealtimeHandler
      // 会复位 hasRenderedContent / replayInFlight（新页面生命周期）。
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      cmd.terminalSubscribe.mockClear()
      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).toHaveBeenCalledTimes(1)
    })

    it('已 subscribed、重放首字节未上屏：第二次 subscribe 被 replayInFlight 挡下（P1-1）', async () => {
      // 真机首屏整屏重复的窗口：subscribed 已到（subscribing=false），但重放
      // 字节还在路上（hasRenderedContent=false）——旧判据会放行第二次订阅，
      // 两段重放搭叠。
      emitState('s1', 'live', 'subscribed')
      cmd.terminalSubscribe.mockClear()
      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
      expect(store.getBuffer('s1')!.replayInFlight).toBe(true)

      // 首块解析完成 → 窗口关闭（屏幕已有内容，仍被 ④ 挡下）
      store.noteParsedBytes('s1', 1)
      expect(store.getBuffer('s1')!.replayInFlight).toBe(false)
      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
    })

    it('会话已停止：subscribeSession 早退（null），不触发建连', async () => {
      store.markSessionStopped('s1')
      const result = await store.subscribeSession('s1')
      expect(result).toBeNull()
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
    })

    it('订阅在途（subscribing）时重复调用不发 subscribe 帧（会话启动双入口只留一条）', async () => {
      // beforeEach 的首个订阅仍在途（未收 subscribed ⇒ subscribing=true）：
      // 这正是 onMounted 与 isSessionActive watcher 同时触发的竞态窗口
      expect(store.getBuffer('s1')!.subscribing).toBe(true)
      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
    })

    it('本代屏幕已有内容后重复订阅被跳过（一页一代只回放一次，无重复传输）', async () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      emitParsed('s1', 'A')
      cmd.terminalSubscribe.mockClear()

      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
    })

    it('已 live 但本代屏幕尚无内容时仍订阅（页面挂载/预热门控后必须拿到重放）', async () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      cmd.terminalSubscribe.mockClear()

      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')
    })

    it('断线重连中不发 subscribe（插件在 ws:open 后自行重订阅，含清屏重放）', async () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      emitRaw('s1', 'A')
      emitState('s1', 'connecting', 'reconnecting')
      cmd.terminalSubscribe.mockClear()

      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
    })

    it('设备断开清空重连态后，重进订阅能正常发起（不被 reconnecting 去重挡住）', async () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      emitState('s1', 'connecting', 'reconnecting')
      expect(store.getBuffer('s1')?.reconnecting).toBe(true)

      store.markAllUnsubscribed()
      cmd.terminalSubscribe.mockClear()
      await store.subscribeSession('s1')

      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')
    })
  })

  describe('订阅信念收敛（Rust 幂等订阅不发事件 → 必须主动对账）', () => {
    it('链路已 live 而前端信念为假：对账后置真并放行输入', async () => {
      cmd.terminalGetState.mockResolvedValueOnce({
        sessionId: 's1',
        phase: 'live',
        cursor: 128,
        acked: 128,
        stopped: false,
        subscribed: true,
      })
      await store.reconcileState('s1')
      const buffer = store.getBuffer('s1')!
      expect(buffer.phase).toBe('live')
      expect(buffer.subscribed).toBe(true)
      expect(store.sendInput('s1', 'ls')).toBe(true)
      expect(cmd.terminalSendInput).toHaveBeenCalledWith('s1', 'ls', null)
    })

    it('对账只前进不回退：晚到的陈旧 idle 响应不覆盖已 live 的 phase', async () => {
      emitState('s1', 'live', 'subscribed')
      cmd.terminalGetState.mockResolvedValueOnce({
        sessionId: 's1',
        phase: 'idle',
        cursor: 0,
        acked: 0,
        stopped: false,
        subscribed: false,
      })
      await store.reconcileState('s1')
      expect(store.getBuffer('s1')!.phase).toBe('live')
      expect(store.getBuffer('s1')!.subscribed).toBe(true)
    })

    it('对账检出 stopped：标记会话停止并清订阅信念', async () => {
      cmd.terminalGetState.mockResolvedValueOnce({
        sessionId: 's1',
        phase: 'idle',
        cursor: 0,
        acked: 0,
        stopped: true,
        subscribed: false,
      })
      await store.reconcileState('s1')
      const buffer = store.getBuffer('s1')!
      expect(buffer.sessionStopped).toBe(true)
      expect(buffer.subscribed).toBe(false)
    })
  })

  describe('裸字节输出交付（本地计数 + 渲染）', () => {
    function mountHandler(onOutput: (d: Uint8Array) => void = () => {}) {
      store.registerRealtimeHandler('s1', { onOutput })
    }

    it('裸字节按到达序渲染：接收计数推进，hasRenderedContent 只在解析完成后置真', () => {
      const onOutput = vi.fn()
      mountHandler(onOutput)
      emitState('s1', 'live', 'subscribed')
      emitRaw('s1', 'hello')
      emitRaw('s1', ' world')
      const buffer = store.getBuffer('s1')!
      expect(buffer.receivedBytes).toBe(11) // 5 + 6，已接收字节
      // P0-3：收到 ≠ 上屏。rAF/WriteBuffer 窗口内不得置真（否则后续清屏
      // 会吞掉还没上屏的重放头）
      expect(buffer.hasRenderedContent).toBe(false)
      expect(onOutput.mock.calls.map((c) => new TextDecoder().decode(c[0] as Uint8Array))).toEqual([
        'hello',
        ' world',
      ])

      // 解析完成：屏幕才算有内容，重放窗口关闭
      store.noteParsedBytes('s1', 11)
      expect(buffer.hasRenderedContent).toBe(true)
      expect(buffer.replayInFlight).toBe(false)
    })

    it('接收不等于解析：帧到达不推进 ack 水位（背压不得被收妥量绕过）', () => {
      mountHandler()
      emitState('s1', 'live', 'subscribed')
      emitRaw('s1', 'received but not parsed')
      const buffer = store.getBuffer('s1')!
      expect(buffer.receivedBytes).toBe(23) // 'received but not parsed'
      expect(buffer.lastRenderedOffset).toBeNull() // 解析未完成 → 水位不动
      expect(cmd.terminalAckRendered).not.toHaveBeenCalled()
    })

    it('解析完成推进 ack 水位并上报（writeCoalescer 分块回调路径）', () => {
      mountHandler()
      emitState('s1', 'live', 'subscribed')
      emitRaw('s1', 'hello world')
      store.noteParsedBytes('s1', 5)
      store.noteParsedBytes('s1', 6)
      const buffer = store.getBuffer('s1')!
      expect(buffer.lastRenderedOffset).toBe(11)
      expect(cmd.terminalAckRendered).toHaveBeenNthCalledWith(1, 's1', 5)
      expect(cmd.terminalAckRendered).toHaveBeenNthCalledWith(2, 's1', 11)
    })

    it('页面未挂载（无 handler）：字节丢弃计数（重进由重订阅回放补齐）', () => {
      mountHandler()
      store.unregisterRealtimeHandler('s1') // 页面离开：handler 清除 + 链路关闭
      emitRaw('s1', 'dropped')
      const buffer = store.getBuffer('s1')!
      expect(buffer.lastRenderedOffset).toBeNull()
      expect(buffer.receivedBytes).toBe(0)
      expect(cmd.terminalUnsubscribe).toHaveBeenCalledWith('s1')
    })

    // 票 15 行为变更：`terminal_output_activity` 活动通知链已随 host-terminal /
    // terminal-hooks 退役（零消费者），此处不再有对应契约
  })

  describe('resync 清屏重锚（唯一重锚信号）', () => {
    it('有在屏内容：本地计数归零 + 一次性提示；清屏走带内字节（不再 terminal.clear）', () => {
      const onTruncated = vi.fn()
      store.registerRealtimeHandler('s1', { onOutput: () => {}, onTruncated })
      emitState('s1', 'live', 'subscribed')
      emitParsed('s1', 'old content')
      expect(store.getBuffer('s1')!.hasRenderedContent).toBe(true)

      emitResync('s1', 4096)
      const buffer = store.getBuffer('s1')!
      expect(buffer.lastRenderedOffset).toBeNull() // 基准重置
      expect(onTruncated).toHaveBeenCalledWith(4096)
      // 带内清屏由桌面插件在重锚字节前发出（ESC[2J...）：事件路径不再碰 xterm，
      // 否则事件晚到会清掉已上屏的重放头（P0-3）
      expect(buffer.hasRenderedContent).toBe(false)

      // 重锚后新流从 0 续计（解析完成回调推进）
      store.noteParsedBytes('s1', 3)
      expect(buffer.lastRenderedOffset).toBe(3)
      expect(buffer.receivedBytes).toBe(0)
    })

    it('无在屏内容（首次挂载空屏）：不清屏、不提示（清屏无意义）', () => {
      const onClear = vi.fn()
      const onTruncated = vi.fn()
      store.registerRealtimeHandler('s1', { onOutput: () => {}, onClear, onTruncated })
      emitResync('s1', 1024)
      expect(onClear).not.toHaveBeenCalled()
      expect(onTruncated).not.toHaveBeenCalled()
      expect(store.getBuffer('s1')!.subscribed).toBe(true) // 重锚后即视作已订阅（重播随流）
    })

    it('一次性提示：同会话二次 resync 不重复上报', () => {
      const onTruncated = vi.fn()
      store.registerRealtimeHandler('s1', { onOutput: () => {}, onTruncated })
      emitState('s1', 'live', 'subscribed')
      emitParsed('s1', 'x')
      emitResync('s1', 100)
      emitParsed('s1', 'y')
      emitResync('s1', 200)
      expect(onTruncated).toHaveBeenCalledTimes(1)
    })

    it('reason=replay 的重锚不上报历史截断（重放世代切换无数据丢失）', () => {
      const onTruncated = vi.fn()
      store.registerRealtimeHandler('s1', { onOutput: () => {}, onTruncated })
      emitState('s1', 'live', 'subscribed')
      emitParsed('s1', 'A')

      emitResync('s1', 0, 'replay')
      expect(onTruncated).not.toHaveBeenCalled()
    })

    it('reason 缺失（旧插件）按 truncated 处理：上报截断，行为不回归', () => {
      const onTruncated = vi.fn()
      store.registerRealtimeHandler('s1', { onOutput: () => {}, onTruncated })
      emitState('s1', 'live', 'subscribed')
      emitParsed('s1', 'A')

      emitResync('s1', 4096)
      expect(onTruncated).toHaveBeenCalledWith(4096)
    })
  })

  describe('重放世代切换（清屏改由桌面插件带内下发）', () => {
    it('第二个 subscribed 不再触发前端清屏：字节按到达序上屏，清屏由桌面带内完成', () => {
      // 真机症状（2026-10-15）：启动会话时 agent TUI 首屏整屏重复。旧实现靠
      // 第二个 subscribed 事件调 terminal.clear()，但事件与字节走两条通道：
      // 事件晚到会清掉已上屏的重放头，事件早到又拦不住已在 WriteBuffer 的旧
      // 分块（P0-3）。现在清屏编进重放字节流（桌面 ws_terminal 的
      // REPLAY_CLEAR_SEQUENCE），前端只按序写。
      const beats: string[] = []
      store.registerRealtimeHandler('s1', {
        onOutput: (d) => beats.push(`bytes:${new TextDecoder().decode(d)}`),
      })
      emitState('s1', 'live', 'subscribed')
      emitParsed('s1', 'A')
      emitState('s1', 'live', 'subscribed')
      emitParsed('s1', 'B')
      expect(beats).toEqual(['bytes:A', 'bytes:B'])
    })

    it('首个 subscribed 不清屏：字节先于状态事件到达也不得被吞', () => {
      const beats: string[] = []
      store.registerRealtimeHandler('s1', {
        onOutput: (d) => beats.push(`bytes:${new TextDecoder().decode(d)}`),
      })
      emitRaw('s1', 'A')
      emitState('s1', 'live', 'subscribed')
      emitRaw('s1', 'B')
      expect(beats).toEqual(['bytes:A', 'bytes:B'])
    })

    it('世代切换但页面无内容：不会产生任何额外清屏字节（由桌面带内负责）', () => {
      const onOutput = vi.fn()
      store.registerRealtimeHandler('s1', { onOutput })
      emitState('s1', 'live', 'subscribed')
      emitRaw('s1', 'A')
      store.unregisterRealtimeHandler('s1')
      store.registerRealtimeHandler('s1', { onOutput })
      emitState('s1', 'live', 'subscribed')
      emitState('s1', 'live', 'subscribed')
      expect(onOutput).toHaveBeenCalledTimes(1)
    })
  })

  describe('停止帧与恢复', () => {
    it('Rust 推 stopped 状态：phase=idle / subscribed=false / 计数归零', () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      emitRaw('s1', 'tail bytes') // 尾帧先到并渲染（帧序保证）
      emitState('s1', 'idle', 'stopped')
      const buffer = store.getBuffer('s1')!
      expect(buffer.phase).toBe('idle')
      expect(buffer.subscribed).toBe(false)
      expect(buffer.sessionStopped).toBe(true)
      expect(buffer.lastRenderedOffset).toBeNull()
    })

    it('停止后到达的字节被丢弃，不渲染', () => {
      const onOutput = vi.fn()
      store.registerRealtimeHandler('s1', { onOutput })
      emitState('s1', 'idle', 'stopped')
      emitRaw('s1', 'after stop')
      expect(onOutput).not.toHaveBeenCalled()
    })

    it('markSessionRunning：仅复位停止信念，不订阅（后台不常拉；页面驱动订阅）', async () => {
      store.markSessionStopped('s1')
      store.markSessionRunning('s1')
      const buffer = store.getBuffer('s1')!
      expect(buffer.sessionStopped).toBe(false)
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
    })
  })

  describe('手动刷新 force 重播（#14）', () => {
    it('subscribeSession force：已订阅且有内容仍重播（无 force 被一页一代去重跳过）', async () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      emitParsed('s1', 'A')
      cmd.terminalSubscribe.mockClear()

      // 无 force：被「一页一代只回放一次」去重跳过（③ subscribed && hasContent）
      await store.subscribeSession('s1')
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()

      // force：手动刷新的显式 fresh subscribe（重放世代清屏语义不变）
      await store.subscribeSession('s1', { force: true })
      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')
    })
  })

  describe('页面通道登记失败自愈（#13）', () => {
    it('登记失败：订阅前就地重登记一次，成功则正常订阅', async () => {
      mocks.failStreamRegistration = true
      // registerRealtimeHandler 内部已触发 markPageEntered（第 1 次登记，失败）
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      await flushAsync()
      expect(mocks.streamCalls.length).toBe(1)
      mocks.failStreamRegistration = false

      // 订阅路径感知失败：就地重登记（第 2 次，成功）后才发订阅
      emitState('s1', 'live', 'subscribed')
      await store.subscribeSession('s1')
      await flushAsync()
      expect(mocks.streamCalls.length).toBe(2)
      expect(cmd.terminalSubscribe).toHaveBeenCalledWith('s1')
    })

    it('登记失败且重登记仍失败：本轮订阅意图作废（不发 subscribe，交重试链）', async () => {
      mocks.failStreamRegistration = true
      // registerRealtimeHandler 内部已触发 markPageEntered（第 1 次登记，失败）
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      await flushAsync()
      emitState('s1', 'live', 'subscribed')
      cmd.terminalSubscribe.mockClear()

      await store.subscribeSession('s1')
      await flushAsync()
      expect(mocks.streamCalls.length).toBe(2) // 首次 + 重登记
      expect(cmd.terminalSubscribe).not.toHaveBeenCalled()
      expect(store.getBuffer('s1')!.subscribing).toBe(false)
    })

    it('换代落定的旧代通道不得 dispose（session 键控注销会摘掉新代通道，#13）', async () => {
      // 第一次登记挂起（未落定）
      mocks.deferStreamRegistration = true
      store.markPageEntered('s1')
      // 换代：第二次登记立即落定（成为当前通道）
      store.markPageEntered('s1')
      await flushAsync()
      expect(mocks.streamCalls.length).toBe(2)
      // 第一代此刻落定：token 不匹配 → 只弃句柄，不得注销（会摘掉第二代通道）
      for (const resolve of mocks.pendingStreamResolvers.splice(0)) resolve()
      await flushAsync()
      expect(mocks.streamCalls[0].disposed).toBe(false)
      expect(mocks.streamCalls[1].disposed).toBe(false)
    })
  })

  describe('生命周期（页面进出 = 关闭链路）', () => {
    it('markPageLeft：注销页面流（dispose）+ terminalUnsubscribe（关闭连接，不得后台常拉）', async () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      await flushAsync()
      const stream = pageStream('s1')
      store.unregisterRealtimeHandler('s1')
      expect(stream.disposed).toBe(true)
      expect(cmd.terminalUnsubscribe).toHaveBeenCalledWith('s1')
    })

    it('markPageEntered：登记页面流；重复进入作废上一代流', async () => {
      store.markPageEntered('s1')
      await flushAsync()
      expect(mocks.streamCalls.length).toBe(1)
      const first = pageStream('s1')
      store.markPageEntered('s1')
      await flushAsync()
      expect(mocks.streamCalls.length).toBe(2)
      // 上一代已 dispose（代际作废）：在途帧不再写进已丢弃的 handler
      expect(first.disposed).toBe(true)
      first.onBytes(new Uint8Array(4))
      expect(store.getBuffer('s1')!.lastRenderedOffset).toBeNull()
    })

    it('markSessionStopped：宽限窗内不断链，到期收尾（terminalUnsubscribe + 游标重置，#12B）', async () => {
      vi.useFakeTimers()
      try {
        cmd.terminalUnsubscribe.mockClear()
        store.markSessionStopped('s1')
        const buffer = store.getBuffer('s1')!
        // 宽限窗内：终态未落定、链路未关（在途尾帧照常交付）
        expect(buffer.stopPending).toBe(true)
        expect(buffer.sessionStopped).toBe(false)
        expect(cmd.terminalUnsubscribe).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(SESSION_STOP_GRACE_MS)
        // 到期兑底收尾：关链路 + 终态信念落定
        expect(cmd.terminalUnsubscribe).toHaveBeenCalledWith('s1')
        expect(buffer.sessionStopped).toBe(true)
        expect(buffer.lastRenderedOffset).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    it('markAllUnsubscribed：全量 terminalUnsubscribeAll（设备断开）并复位会话订阅信念', () => {
      store.ensureBuffer('s1')
      emitState('s1', 'connecting', 'reconnecting')
      expect(store.getBuffer('s1')?.reconnecting).toBe(true)

      store.markAllUnsubscribed()

      expect(cmd.terminalUnsubscribeAll).toHaveBeenCalled()
      const buffer = store.getBuffer('s1')!
      expect(buffer.phase).toBe('idle')
      expect(buffer.subscribed).toBe(false)
      expect(buffer.subscribing).toBe(false)
      expect(buffer.reconnecting).toBe(false)
      expect(buffer.reconnectInMs).toBeNull()
      expect(buffer.reconnectReceivedAt).toBeNull()
    })

    it('markPageLeft：关闭链路并清空重连态（重进终端可重新订阅）', () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'connecting', 'reconnecting')
      expect(store.getBuffer('s1')?.reconnecting).toBe(true)

      store.unregisterRealtimeHandler('s1')

      expect(cmd.terminalUnsubscribe).toHaveBeenCalledWith('s1')
      const buffer = store.getBuffer('s1')!
      expect(buffer.phase).toBe('idle')
      expect(buffer.reconnecting).toBe(false)
      expect(buffer.reconnectInMs).toBeNull()
      expect(buffer.reconnectReceivedAt).toBeNull()
    })

    it('clearBuffer：terminalRemove（会话删除）', () => {
      store.clearBuffer('s1')
      expect(cmd.terminalRemove).toHaveBeenCalledWith('s1')
      expect(store.getBuffer('s1')).toBeUndefined()
    })
  })

  describe('输入与背压（前端 → Rust）', () => {
    it('已订阅会话 sendInput 经 terminalSendInput 发送（文本 + 特殊键双形态透传）', () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      expect(store.sendInput('s1', 'ls -la')).toBe(true)
      expect(cmd.terminalSendInput).toHaveBeenCalledWith('s1', 'ls -la', null)
      expect(store.sendInput('s1', '', 'ctrl_c')).toBe(true)
      expect(cmd.terminalSendInput).toHaveBeenCalledWith('s1', '', 'ctrl_c')
    })

    it('未订阅会话 sendInput 拒绝', () => {
      expect(store.sendInput('s1', 'ls')).toBe(false)
      expect(cmd.terminalSendInput).not.toHaveBeenCalled()
    })

    it('ackRendered：按**解析完成**字节计数推进 Rust 水位', () => {
      store.registerRealtimeHandler('s1', { onOutput: () => {} })
      emitState('s1', 'live', 'subscribed')
      emitRaw('s1', 'abc') // 仅接收：不推进
      store.ackRendered('s1')
      expect(cmd.terminalAckRendered).not.toHaveBeenCalled()
      // 解析完成（xterm 分块回调）才是水位推进点
      store.noteParsedBytes('s1', 3)
      expect(cmd.terminalAckRendered).toHaveBeenCalledWith('s1', 3)
    })
  })

  describe('重锚后中断不产生缺口误报（缺口号不再误报）', () => {
    it('连续帧区间乱序到达也按序渲染（无 offset 判定，无 gap/resplice 路径）', () => {
      const onOutput = vi.fn()
      store.registerRealtimeHandler('s1', { onOutput })
      emitState('s1', 'live', 'subscribed')
      // 新协议无 per-frame offset：任何字节块到达即渲染，不存在「帧首越过游标」
      // 的缺口判定；字节连续性由 WS 帧序保证
      emitRaw('s1', 'part1')
      emitRaw('s1', 'part2')
      expect(onOutput).toHaveBeenCalledTimes(2)
      expect(store.getBuffer('s1')!.receivedBytes).toBe(10)
    })
  })
})