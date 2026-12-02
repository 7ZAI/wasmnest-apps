/**
 * Terminal Buffer Store（票 05：终端流新协议 + 本地字节计数）
 *
 * 移动端终端输出订阅（对齐桌面插件 `ws_terminal.rs` 新协议，spec §3.3）：
 * - 订阅由终端插件管理、前端触发（票 12）：进入终端页 → `terminalSubscribe`（fresh
 *   subscribe = 插件回放环窗口，历史与实时同一条流）；离开终端页 →
 *   `terminalUnsubscribe`（关闭连接，不得后台常拉）；意外断开 → 宿主自动
 *   退避重连并重新订阅（无续传语义；环淘汰由 `ring_resync` 如实告知）
 * - 输出帧 = **裸字节**（无 TB v3 16B 头、无 per-frame offset）：段2 页面级
 *   Channel 的原始字节消息，按到达序直接渲染；本地**解析完成**字节计数（
 *   `lastRenderedOffset`）**仅用于 ack 水位**（`terminalAckRendered` → Rust
 *   按 64KB 推进量节流回发 `{"type":"ack","offset":<解析完成字节数>}`）。
 *   为什么是解析完成而不是已接收：桌面端按 ack 记账放行（未确认窗口 128 KiB），
 *   以收妥量为水位会让 WebView 解析跟不上时上游照旧全速灌入（背压失效，
 *   2026-10-15 修复）。推进点 = writeCoalescer 分块 parse 完成回调。
 * - `ring_resync` 是**唯一**重锚信号（终端插件发 `terminal-resync` 事件，票 12）：
 *   清屏 + 本地计数基准重置 + 一次性提示；重锚后到达的重播帧从新基准续
 * - 无缺口判定 / 无去重 / 无跨帧裁剪：字节连续性由 WS 帧序保证，缺口只经
 *   `ring_resync` 显性表达（缺口号不再误报）
 * - live 门控：收 `subscribed`（`terminal-state` phase=live）即进入 live；
 *   `subscribed` 之前的帧插件侧已丢弃（fresh subscribe 前旧流残留），
 *   前端无需缓冲拼接——「回放（历史）→ 实时」次序由 Channel FIFO 天然保证
 *
 * 状态机（对齐 Rust terminal_state 事件）：
 *   idle → connecting → auth → live
 *   （新协议无独立 history 阶段：收 `subscribed` 即 live）
 */

import { defineStore } from 'pinia'
import { reactive } from 'vue'
import { getMobileApi, type Disposable } from '@binblink/wasmnest-plugin-sdk-mobile'
import { logger, events, invokeTerminal } from './host'

// ==================== Types ====================

/** Rust 侧链路状态快照（bedcode.get-state 响应；与插件 Rust 域同形） */
export interface TerminalLinkState {
  sessionId: string
  phase: string
  /** 本地已收字节（统计；重锚后归零） */
  cursor: number
  /** 前端已渲染字节（本地计数，ack 帧 offset 值） */
  acked: number
  stopped: boolean
  /** 已收 subscribed（门控） */
  subscribed: boolean
}

/** 实时输出回调 — TerminalView 注册 */
export interface RealtimeHandler {
  onOutput: (data: Uint8Array) => void
  /** 历史写入背压信号（兼容保留；新协议无历史拼接，不调用） */
  writeParsed?: (data: Uint8Array) => Promise<void>
  /** 历史拼接完成（兼容保留；新协议回放随流，立即触发） */
  onReplayDone?: () => void
  /** 历史头部被淘汰通知（仅后台日志，不提示用户） */
  onTruncated?: (offset: number) => void
}

/** 单会话订阅状态 */
export interface SessionBuffer {
  /** 连接/订阅阶段（terminal-state 事件同步）：idle/connecting/auth/live */
  phase: 'idle' | 'connecting' | 'auth' | 'live'
  /** 已订阅后端（phase=live；供视图判断） */
  subscribed: boolean
  /** 订阅建立中（Rust 连接握手未完成前） */
  subscribing: boolean
  /**
   * 本地**解析完成**字节数（自上次重锚起；ack 水位唯一来源）
   *
   * 推进点 = `noteParsedBytes`（writeCoalescer 的分块 parse 完成回调）——
   * **不得**在收到字节时推进：桌面端按此值放行后续输出，收妥即计数等于
   * 放弃背压（真实缓冲退化为 WebView 消息队列）。重锚（resync/重放世代切换/
   * 页面重进）后归 null（下一个解析块从 0 重新计数）。
   */
  lastRenderedOffset: number | null
  /** 本地已**接收**字节数（统计/对账用；不进 ack 水位） */
  receivedBytes: number
  /** 会话是否已停止 */
  sessionStopped: boolean
  /**
   * 控制面停止已到、数据面停止帧未到（#12B 宽限窗）：字节照常交付
   * （sessionStopped 才丢弃），数据面停止帧到达或宽限到期后收尾
   */
  stopPending: boolean
  /**
   * 链路断开且正在退避重试（`terminal-state` detail=reconnecting）
   *
   * **为什么要显式建模**：phase 在退避期间恒为 `connecting`，与「首次订阅中」
   * 无法区分；两者的用户含义完全相反（前者是连接挂了正在自愈，后者是
   * 正常建立中）。不区分的结果就是 ui-ux-pro-max ux 域标记 Severity High
   * 的反模式「No feedback」——终端静默冻结，用户无从判断该不该等。
   */
  reconnecting: boolean
  /**
   * 下次重连的等待毫秒数（detail=reconnect_scheduled 携带；null = 未排期）
   *
   * 退避封顶 30s，无倒计时时用户无法区分「在重连」与「已死」。
   */
  reconnectInMs: number | null
  /**
   * 最近一次 reconnect_scheduled 到达的 wall-clock 时间戳（ms）。
   *
   * **为什么需要它**：reconnectInMs 是一次性的等待时长，不是截止时刻。前端
   * 倒计时 = `reconnectInMs − (now − reconnectReceivedAt)`；只读静态值会导致
   * 显示秒数恒定不递减（2026-10-04 OCR M-02——原实现每秒重读同一毫秒数）。
   */
  reconnectReceivedAt: number | null
  /**
   * 本代屏幕是否已有**解析完成**的内容（重放去重 / 截断提示门控）
   *
   * 推进点 = `noteParsedBytes`（xterm 解析完成），不是「收到字节」：收到与
   * 上屏之间有 rAF/WriteBuffer 窗口，用收到判定会把「重放还没上屏」当成
   * 「屏幕已有内容」，导致后续清屏吞掉重放头（P0-3）。
   */
  hasRenderedContent: boolean
  /**
   * 本次 subscribe 的重放首字节尚未上屏（P1-1）
   *
   * `subscribed` 已到、但重放字节还在路上时，`subscribed && hasRenderedContent`
   * 为假 → 第二次 subscribe 会放行 → 两段重放叠加（真机首屏重复）。此窗口由
   * 本标志封住：收到本代第一块**解析完成**字节或超时后清除。
   */
  replayInFlight: boolean
  /**
   * 本次页面生命周期内已见过的重放世代数（每个 `subscribed` 一代）
   *
   * **为什么需要**：桌面插件每次 subscribe 都从环窗口起点重放（fresh subscribe 语义），
   * 而页面进入/断线重连/会话重启都会触发重放。第 2 代及以后开重放前若屏幕上
   * 已有上一代内容，必须先清屏，否则两代内容叠加渲染（重复显示）。
   * 首代是本代屏幕的建立点（不能清，详见 onStateEvent 注释）。
   * `registerRealtimeHandler`（页面挂载）归零。
   */
  replayGenerations: number
  /** 截断通知已派发（每会话一次；仅后台日志，防重复刷屏） */
  truncatedNotified: boolean
}

/** Rust 侧 phase 映射 */
const PHASE_MAP: Record<string, SessionBuffer['phase']> = {
  idle: 'idle',
  connecting: 'connecting',
  auth: 'auth',
  live: 'live',
}

/** 订阅阶段推进序（对账时只前进不回退：命令响应可能晚于更新的状态事件到达） */
const PHASE_RANK: Record<SessionBuffer['phase'], number> = {
  idle: 0,
  connecting: 1,
  auth: 2,
  live: 3,
}

// ==================== Store ====================

/**
 * 终端状态事件名（事件源 = `com.wasmnest.bedcode` 插件 emit）。
 *
 * 命名空间用短名 `bedcode`（`plugin:bedcode:<action>`，与
 * `plugin:file-transfer:*` 同约定），**不能**直接用插件 id：Tauri 事件名只允许
 * alphanumeric / `-` / `/` / `:` / `_`，reverse-DNS id 里的 `.` 会被 Tauri 拒绝
 * （emit 静默失败 + `listen` 抛 `invalid args event`）。
 */
const TERMINAL_STATE_EVENT = 'plugin:bedcode:terminal-state'
/** 重锚事件名（ring_resync / 重订阅回包） */
const TERMINAL_RESYNC_EVENT = 'plugin:bedcode:terminal-resync'

/**
 * 订阅确认看门狗（ms）：invoke 成功但 `subscribed` 迟迟不到（桌面回帧发送失败 /
 * 帧丢失）时，`subscribing` 去重会把 3s 重试永久挡在门外——终端永久空白、输入
 * 被 `subscribed` 门控拒绝。超窗即视为本轮订阅意图失效，允许重试重新发起
 * fresh subscribe。
 */
export const SUBSCRIBE_ACK_TIMEOUT_MS = 5000

/**
 * 断线重连停滞判据（ms）：`reconnecting` 置位后长期收不到任何重连事件
 * （`ws:open` 永不到达——重连会话被取消 / 桌面不可达），前端据此放弃等待
 * 并兜底重订阅。取 2× 宿主退避上限（30s），给正常退避留出余量。
 */
export const RECONNECT_STALL_TIMEOUT_MS = 60_000

/**
 * 控制面停止事件的宽限窗（ms）：桌面侧数据面（尾帧 + session_stopped 帧走
 * WS 通道）先行、控制面（session:stopped 走宿主事件总线）后发，但两条投递
 * 通道之间没有强序——控制面事件可能先到。宽限窗内不丢字节、不断链，
 * 等数据面停止帧收尾；到期仍无数据面信号则兑底强收（#12B）
 */
export const SESSION_STOP_GRACE_MS = 1500

export const useTerminalBufferStore = defineStore('terminalBuffer', () => {
  // ==================== State ====================

  /** sessionId → 订阅状态 */
  const buffers = reactive(new Map<string, SessionBuffer>())

  /** sessionId → 实时回调（TerminalView 注册的） */
  const realtimeHandlers = reactive(new Map<string, RealtimeHandler>())

  let stateUnlisten: Disposable | null = null
  let resyncUnlisten: Disposable | null = null
  /**
   * 段2 推送通道（宿主 mobileApi.openTerminalStream 登记的页面级字节流，
   * 输出帧唯一出口）。
   *
   * 与页面进出严格配对：`markPageEntered` 登记（宿主内部创建 Channel +
   * terminal_page_subscribe），`markPageLeft` dispose（宿主内部作废回调 +
   * terminal_page_unsubscribe）。`pageTokens` 为页面代际号：登记是异步的，
   * 完成时若已换代/离开则立即注销本代通道
   */
  const pageStreams = new Map<string, { dispose(): void }>()
  /** sessionId → 页面代际号（异步登记完成前校验） */
  const pageTokens = new Map<string, number>()
  /**
   * sessionId → 页面通道登记落定信号（markPageEntered 写入，settle 即删）
   *
   * 为什么需要：通道登记（`terminal_page_subscribe`）与订阅（`bedcode.subscribe`）
   * 是两条独立异步调用——若订阅先落地，桌面端会立即从环窗口起点**整段重放**，
   * 而宿主的窄转发表里还没有通道 → 全部重放字节被 `dropped_no_channel` 丢弃；
   * 此时插件已回 `subscribed`（subscribe_ack 置真），订阅意向去重会阻止重发，
   * 页面就只剩后续实时字节（历史缺失且无自愈路径）。订阅前等登记落定即可
   * 让两条链路的时序变成确定性关系。
   */
  const pageChannelReady = new Map<string, Promise<void>>()

  /** sessionId → 页面通道登记失败（markPageEntered catch 写入，登记成功清除）。
   *  #13：登记失败若被订阅路径无视，整段重放会被宿主窄转发层 `no page channel`
   *  丢弃，且订阅去重阻止自愈 → 终端永久空白。订阅前查此标记就地重登记 */
  const pageChannelFailed = new Set<string>()

  /** 等页面通道登记落定的上限（登记是本地 IPC 往返，正常毫秒级；超时则按现状继续，
   *  不阻塞订阅与重试路径） */
  const PAGE_CHANNEL_READY_TIMEOUT_MS = 2000

  /** 已知订阅阶段（key = sessionId → phase）：onStateEvent 在 buffer 未创建时
   *  也记录——live 事件早于页面挂载（直接进页面路径）时若被丢弃，buffer 挂载后
   *  phase 停在 idle。ensureBuffer 继承该值 */
  const knownPhases = new Map<string, SessionBuffer['phase']>()

  /** sessionId → 本轮订阅发起时刻（`subscribing` 看门狗基准；非响应式） */
  const subscribeRequestedAt = new Map<string, number>()

  /** sessionId → 最近一次重连相关事件的时刻（`reconnecting` 停滞判据；非响应式） */
  const reconnectSince = new Map<string, number>()

  /** sessionId → 控制面停止宽限定时器（markSessionStopped 写入，收口即删；非响应式） */
  const stopGraceTimers = new Map<string, ReturnType<typeof setTimeout>>()

  /** sessionId → 重放首字节看门狗（页面长时间无输出时不能让 replayInFlight 永久置真） */
  const replayInFlightTimers = new Map<string, ReturnType<typeof setTimeout>>()

  /**
   * 重放首字节看门狗窗口（ms）
   *
   * 置位后到「第一块解析完成」之间同会话不允许再次 subscribe。空会话（无回放
   * 字节）不能因此永久锁死，给一个与订阅确认同量级的窗口兜底。
   */
  const REPLAY_FIRST_BYTES_TIMEOUT_MS = 3000

  // ==================== 链路调试统计（终端字节对账，5s 节流） ====================

  /** 会话级帧统计（非响应式，纯日志对账用，不进渲染路径） */
  interface FrameStats {
    /** 收到的 Channel 字节消息数 */
    framesReceived: number
    /** 收流字节（Channel 走 Raw 字节，与 bytesRendered 同口径） */
    bytesReceived: number
    /** 页面未挂载被丢弃的帧数（设计行为：宿主不缓存，靠重进页面的重订阅整段重放补齐） */
    framesNoHandler: number
    /** 实际交给渲染管线的字节（精确值） */
    bytesRendered: number
    lastLogAt: number
    lastLogCursor: number
  }

  /** sessionId → 帧统计 */
  const frameStats = new Map<string, FrameStats>()

  /** 统计打点间隔（ms）：输出风暴期不逐帧刷日志 */
  const FRAME_STATS_INTERVAL_MS = 5000

  function statsFor(sessionId: string): FrameStats {
    let s = frameStats.get(sessionId)
    if (!s) {
      s = {
        framesReceived: 0,
        bytesReceived: 0,
        framesNoHandler: 0,
        bytesRendered: 0,
        lastLogAt: 0,
        lastLogCursor: -1,
      }
      frameStats.set(sessionId, s)
    }
    return s
  }

  /** 周期打点（5s 且游标有推进才打）：与终端插件收帧统计对账（票 12），
   * bytesReceived ≈ bytesRendered 差值即页面未挂载丢弃；parsed 落后 received
   * 的部分即仍在渲染管线内排队的字节（背压窗口观测量） */
  function maybeLogFrameStats(sessionId: string) {
    const s = frameStats.get(sessionId)
    if (!s) return
    const now = Date.now()
    if (now - s.lastLogAt < FRAME_STATS_INTERVAL_MS) return
    const buffer = buffers.get(sessionId)
    const cursor = buffer?.lastRenderedOffset ?? -1
    if (cursor === s.lastLogCursor && s.lastLogAt !== 0) return
    s.lastLogAt = now
    s.lastLogCursor = cursor
    logger.debug(
      `[terminalBuffer] frame stats (${sessionId}): frames=${s.framesReceived} ` +
        `bytesReceived=${s.bytesReceived} rendered=${s.bytesRendered} ` +
        `noHandler=${s.framesNoHandler} parsed=${cursor} received=${buffer?.receivedBytes ?? -1}`,
    )
  }

  // ==================== 事件监听（Rust → 前端） ====================

  /**
   * 惰性注册全局事件监听（终端状态 / 重锚，票 12 起事件源 = 插件 emit，
   * 事件名带插件命名空间前缀；payload 形状与退役前宿主事件逐字段一致）。
   *
   * 输出帧不在此列：段2 帧经页面级 Tauri Channel 投递（见 `pageChannels`），
   * 全局事件只承载低频的状态机迁移与重锚信号——两者解耦后互不影响
   */
  function ensureEventListeners() {
    if (stateUnlisten && resyncUnlisten) return
    if (!stateUnlisten) {
      stateUnlisten = events.on(TERMINAL_STATE_EVENT, (payload: any) => {
        if (!payload?.session_id) return
        onStateEvent(payload as { session_id: string; phase?: string; detail?: string })
      })
    }
    if (!resyncUnlisten) {
      resyncUnlisten = events.on(TERMINAL_RESYNC_EVENT, (payload: any) => {
        if (!payload?.session_id) return
        onResyncEvent(payload as { session_id: string; offset: number })
      })
    }
  }

  /**
   * 重锚事件（`ring_resync` / 重订阅回包，Rust 侧已重置计数与门控）：
   * 本地计数基准重置 + 一次性提示。重锚后到达的重播帧从新基准续。
   *
   * **不再调 `terminal.clear()`**（P0-3）：清屏已改成**带内**字节（桌面插件在
   * 重放/重锚字节前发 `ESC[2J ESC[H ESC[3J`），顺序由 WS 帧序保证。带外事件
   * 与字节是两条投递通道，事件晚到会把已上屏的重放头清掉（丢头），事件早到
   * 又拦不住 xterm 已入 WriteBuffer 的旧分块（旧字节回刷）。
   */
  function onResyncEvent(payload: { session_id: string; offset: number; reason?: string }) {
    const buffer = buffers.get(payload.session_id)
    if (!buffer || buffer.sessionStopped) return
    const hadContent = buffer.hasRenderedContent
    // 基准重置是协议语义（桌面端 base 也跟着重锚），与清屏无关
    buffer.lastRenderedOffset = null
    buffer.receivedBytes = 0
    // 本代屏幕即将被带内清屏取代：在下一块解析完成前不算「有内容」
    buffer.hasRenderedContent = false
    knownPhases.set(payload.session_id, 'live')
    if (PHASE_RANK[buffer.phase] < PHASE_RANK.live) buffer.phase = 'live'
    buffer.subscribed = true
    if (!hadContent) return
    // reason：truncated = 环淘汰（数据真有缺口，需上报）/ replay = 重放世代切换
    // （重订阅/重连/会话重启，无丢失）。旧插件不带该字段 → 按 truncated 处理
    const reason = payload.reason ?? 'truncated'
    logger.warn(
      `[terminalBuffer] resync (${payload.session_id}): reason=${reason} offset=${payload.offset}, in-band clear + anchored replay`,
    )
    if (reason === 'truncated' && !buffer.truncatedNotified) {
      buffer.truncatedNotified = true
      realtimeHandlers.get(payload.session_id)?.onTruncated?.(payload.offset)
    }
  }

  // ==================== 段2 Channel 帧入口（裸字节） ====================

  /**
   * 段2 Channel 消息入口：**裸字节**（无帧头、无 per-frame offset）。
   * Rust 侧已按序转发（subscribed 之后的回放 + 实时同一条流），此处直接渲染，
   * 本地计数仅作 ack 水位推进
   */
  function onChannelMessage(sessionId: string, payload: ArrayBuffer | Uint8Array) {
    const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload)
    deliverRawBytes(sessionId, bytes)
  }

  /**
   * 交付一段输出字节：本地接收计数 + 渲染。
   *
   * 无去重 / 无缺口判定 / 无跨帧裁剪（旧 TB v3 语义退役）：字节连续性由 WS
   * 帧序保证，缺口只经 `ring_resync` 显性表达——缺口号不再误报。
   * ack 水位（`lastRenderedOffset`）**不在此推进**：那是解析完成水位，由
   * writeCoalescer 的分块回调经 `noteParsedBytes` 推进。
   */
  function deliverRawBytes(sessionId: string, data: Uint8Array) {
    const buffer = buffers.get(sessionId)
    if (!buffer || buffer.sessionStopped) return
    const handler = realtimeHandlers.get(sessionId)
    const stats = statsFor(sessionId)
    stats.framesReceived++
    stats.bytesReceived += data.byteLength
    if (!handler) {
      // 页面未开：帧只进 Rust 侧门控（无通道不转发），此处兜底丢弃
      stats.framesNoHandler++
      maybeLogFrameStats(sessionId)
      return
    }
    buffer.receivedBytes += data.byteLength
    // 注意：不在此置 hasRenderedContent（P0-3）。收到 ≠ 上屏：rAF 合并与 xterm
    // WriteBuffer 会让字节在“已收到但还没解析”的窗口里停留；用收到判定会把
    // 这个窗口当成“屏幕已有内容”，后续事件清屏就会吞掉重放头。
    stats.bytesRendered += data.byteLength
    maybeLogFrameStats(sessionId)

    handler.onOutput(data)
  }

  /**
   * 解析完成推进（writeCoalescer 分块回调）：ack 水位的唯一推进点。
   *
   * 前端不做节流计数——每次解析完成都上报事实（命令调用），节流（64KB 推进量）
   * 归插件协议层（`should_send_ack`）。重锚清屏后旧世代在飞分块的回调已被
   * writeCoalescer 的世代守卫拦下，不会污染新基准。
   */
  function noteParsedBytes(sessionId: string, bytes: number) {
    const buffer = buffers.get(sessionId)
    if (!buffer || buffer.sessionStopped || bytes <= 0) return
    buffer.lastRenderedOffset = (buffer.lastRenderedOffset ?? 0) + bytes
    // 本代屏幕第一块重放字节已上屏：重放窗口结束，后续 subscribe 重新进入去重
    buffer.hasRenderedContent = true
    clearReplayInFlight(sessionId)
    ackRendered(sessionId)
  }

  /**
   * 重放首字节看门狗：`replayInFlight` 置真后到首块解析完成之间阻止再次 subscribe；
   * 空会话（无回放字节）不能因此永久锁死，到期自动解除。
   */
  function armReplayInFlight(sessionId: string) {
    const existing = replayInFlightTimers.get(sessionId)
    if (existing) clearTimeout(existing)
    const buffer = buffers.get(sessionId)
    if (buffer) buffer.replayInFlight = true
    replayInFlightTimers.set(
      sessionId,
      setTimeout(() => {
        replayInFlightTimers.delete(sessionId)
        const current = buffers.get(sessionId)
        if (current) current.replayInFlight = false
      }, REPLAY_FIRST_BYTES_TIMEOUT_MS),
    )
  }

  /** 解除重放窗口（首块上屏 / 会话收尾 / 页面离开 / 订阅失败） */
  function clearReplayInFlight(sessionId: string) {
    const timer = replayInFlightTimers.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      replayInFlightTimers.delete(sessionId)
    }
    const buffer = buffers.get(sessionId)
    if (buffer) buffer.replayInFlight = false
  }

/** Rust 链路状态事件：同步 phase/subscribed/停止等 */
  function onStateEvent(payload: { session_id: string; phase?: string; detail?: string; retry_in_ms?: number }) {
    const statePhase = PHASE_MAP[payload.phase ?? ''] ?? null
    if (payload.detail === 'stopped' || payload.detail === 'session_missing' || payload.detail === 'unsubscribed') {
      knownPhases.delete(payload.session_id)
    }
    if (statePhase) knownPhases.set(payload.session_id, statePhase)
    const buffer = buffers.get(payload.session_id)
    if (!buffer) return
    // 重放世代计数（仅诊断）：每个 `subscribed` 之后都跟着一段从环起点/尾窗的
    // 重放（桌面插件 fresh subscribe 语义）。**清屏不在这里做**（P0-3）：桌面
    // 插件把清屏编进了重放字节流（带内），事件与 Channel 两条投递通道无序，
    // 任何一侧按事件清屏都可能吞掉已上屏的重放头或纵容旧字节回刷。
    if (payload.detail === 'subscribed') {
      buffer.replayGenerations += 1
      logger.debug(
        `[terminalBuffer] replay generation #${buffer.replayGenerations} (${payload.session_id}): in-band clear + anchored replay`,
      )
    }
    const phase = PHASE_MAP[payload.phase ?? ''] ?? buffer.phase
    if (phase !== buffer.phase) {
      logger.debug(
        `[terminalBuffer] state (${payload.session_id}): phase ${buffer.phase} -> ${phase}` +
        `${payload.detail ? ` (${payload.detail})` : ''}`,
      )
    }
    buffer.phase = phase
    buffer.subscribed = phase === 'live'
    if (phase === 'live') {
      buffer.subscribing = false
      buffer.sessionStopped = false
      subscribeRequestedAt.delete(payload.session_id)
      reconnectSince.delete(payload.session_id)
      // 恢复 live → 断开提示与倒计时一并撤除（否则残留的倒计时会继续跑）
      buffer.reconnecting = false
      buffer.reconnectInMs = null
      buffer.reconnectReceivedAt = null
    }
    // 退避重试：Rust 在每次断线后发 reconnecting（进入退避）+ reconnect_scheduled
    // （本次等多久）。两者都置 reconnecting=true，只有后者带倒计时。
    if (payload.detail === 'reconnecting' || payload.detail === 'reconnect_scheduled') {
      buffer.reconnecting = true
      // 停滞判据基准：任何重连事件都刷新——「停滞」= 一连串退避之后再无下文
      // （ws:open 永不到达）
      reconnectSince.set(payload.session_id, Date.now())
      if (payload.detail === 'reconnect_scheduled' && typeof payload.retry_in_ms === 'number') {
        buffer.reconnectInMs = payload.retry_in_ms
        // 排期到达时刻 = 倒计时基准（只在此处重置：同一轮退避内的 reconnecting
        // 事件不得把已开始的倒计时拨回满值）
        buffer.reconnectReceivedAt = Date.now()
      } else {
        buffer.reconnectInMs = null
        buffer.reconnectReceivedAt = null
      }
    }
    if (payload.detail === 'stopped' || payload.detail === 'session_missing') {
      buffer.phase = 'idle'
      buffer.subscribed = false
      buffer.subscribing = false
      subscribeRequestedAt.delete(payload.session_id)
      reconnectSince.delete(payload.session_id)
      buffer.sessionStopped = true
      buffer.lastRenderedOffset = null
      buffer.receivedBytes = 0
      clearReplayInFlight(payload.session_id)
      // 链路已放弃（strikes 耗尽 / 会话停止）：Rust 不再发事件，不清除会让
      // 横幅永久卡「正在重连/30s 后重连」（2026-10-04 OCR M-03）
      buffer.reconnecting = false
      buffer.reconnectInMs = null
      buffer.reconnectReceivedAt = null
      // 数据面停止帧已到：立即收口宽限窗（尾帧已按序落屏，无尾帧可等）
      finalizeSessionStopped(payload.session_id)
    }
    if (payload.detail === 'unsubscribed') {
      buffer.subscribed = false
      if (buffer.phase !== 'idle') buffer.phase = 'idle'
      buffer.subscribing = false
      clearReplayInFlight(payload.session_id)
      // 主动取消订阅同样终止重连：横幅一并撤除（M-03 同款）
      buffer.reconnecting = false
      buffer.reconnectInMs = null
      buffer.reconnectReceivedAt = null
      reconnectSince.delete(payload.session_id)
    }
    if (payload.detail === 'retry') {
      // 会话启动竞态的 retry 信号：插件**保持连接**等前端再订阅（不 close——
      // close 会取消宿主 auto-reconnect）。本轮订阅意图已失效，复位
      // subscribing 与基准，让 3s 重试链真的能再发 fresh subscribe。
      buffer.subscribing = false
      subscribeRequestedAt.delete(payload.session_id)
      clearReplayInFlight(payload.session_id)
    }
  }

  // ==================== 辅助 ====================

  function ensureBuffer(sessionId: string): SessionBuffer {
    let buffer = buffers.get(sessionId)
    if (!buffer) {
      // 继承最近一次订阅阶段（页面挂载晚于订阅完成时，live 事件已由
      // onStateEvent 记录到此 map）
      const known = knownPhases.get(sessionId) ?? 'idle'
      buffer = {
        phase: known,
        subscribed: known === 'live',
        subscribing: false,
        lastRenderedOffset: null,
        receivedBytes: 0,
        sessionStopped: false,
        stopPending: false,
        // 重连态**不**从 knownPhases 继承：继承的是 phase，而 phase=connecting
        // 分不清「首次订阅中」与「断线退避中」，必须由 reconnecting 事件单独置位
        reconnecting: false,
        reconnectInMs: null,
        reconnectReceivedAt: null,
        hasRenderedContent: false,
        replayInFlight: false,
        replayGenerations: 0,
        truncatedNotified: false,
      }
      buffers.set(sessionId, buffer)
    }
    return buffer
  }

  // ==================== 渲染 ====================

  // ==================== Socket/订阅生命周期（Rust 驱动） ====================

  /**
   * 应用 Rust 链路状态快照（`terminal_get_state`）：收敛前端订阅信念。
   *
   * 为什么需要：Rust `terminal_subscribe` 是幂等的——链路已在运行时**不发任何
   * 状态事件**，前端仅靠事件会永久停在「未订阅」：输入被 `sendInput` 的
   * subscribed 门控拒绝。对账是唯一兜底。
   *
   * 只前进不回退：命令响应与状态事件分属两条通道，响应可能晚于更新的
   * 事件到达，回退会把已推进的 phase 冲掉。
   */
  function applyLinkState(sessionId: string, state: TerminalLinkState | null | undefined) {
    if (!state) return
    const incoming = PHASE_MAP[state.phase ?? ''] ?? null
    const buffer = buffers.get(sessionId)
    if (state.stopped) {
      knownPhases.delete(sessionId)
      subscribeRequestedAt.delete(sessionId)
      reconnectSince.delete(sessionId)
      if (buffer) {
        buffer.sessionStopped = true
        buffer.subscribed = false
        buffer.subscribing = false
        buffer.phase = 'idle'
      }
      return
    }
    if (!incoming) return
    if (buffer && PHASE_RANK[incoming] < PHASE_RANK[buffer.phase]) return
    knownPhases.set(sessionId, incoming)
    if (!buffer) return
    buffer.phase = incoming
    buffer.subscribed = incoming === 'live'
    if (buffer.subscribed) {
      buffer.subscribing = false
      buffer.sessionStopped = false
      subscribeRequestedAt.delete(sessionId)
      reconnectSince.delete(sessionId)
    }
  }

  /** 主动拉取 Rust 链路状态并对账（订阅/刷新路径的收敛兜底） */
  async function reconcileState(sessionId: string): Promise<void> {
    try {
      const state = (await invokeTerminal('bedcode.get-state', { sessionId })) as TerminalLinkState
      if (!buffers.has(sessionId)) return
      applyLinkState(sessionId, state)
    } catch (e: any) {
      logger.warn(`[terminalBuffer] state reconcile failed for ${sessionId}:`, e?.message || e)
    }
  }

  /**
   * 断线重连是否已停滞：`reconnecting` 置位后超过 RECONNECT_STALL_TIMEOUT_MS
   * 仍无任何新的重连事件（`ws:open` 永不到达）。重连会话可能已被取消（宿主侧
   * close / 插件重建），前端必须放弃等待并兜底重订阅，否则横幅永久「重连中」
   * 且没有任何恢复路径。
   */
  function isReconnectStalled(sessionId: string): boolean {
    const buffer = buffers.get(sessionId)
    if (!buffer?.reconnecting) return false
    const since = reconnectSince.get(sessionId)
    if (since === undefined) return false
    return Date.now() - since >= RECONNECT_STALL_TIMEOUT_MS
  }

  /** 放弃停滞的重连等待（兜底重订阅前的复位） */
  function resumeFromStalledReconnect(sessionId: string) {
    reconnectSince.delete(sessionId)
    subscribeRequestedAt.delete(sessionId)
    const buffer = buffers.get(sessionId)
    if (!buffer) return
    buffer.reconnecting = false
    buffer.reconnectInMs = null
    buffer.reconnectReceivedAt = null
    buffer.subscribing = false
  }

  /**
   * 订阅会话（统一入口；**fresh subscribe 语义**）：确保 Rust 链路订阅并触发
   * 环窗口回放。无论前端信念如何都 invoke（链路已在运行 → Rust 发 fresh
   * subscribe 帧 → 插件重播）；订阅确认经 terminal-state 事件/状态对账异步到达。
   *
   * 幂等性由调用方守卫：页面挂载 / 会话恢复运行触发；重试路径见
   * useTerminalSubscription（订阅成功即停）
   */
  async function subscribeSession(sessionId: string, opts?: { force?: boolean }): Promise<null> {
    const buffer = ensureBuffer(sessionId)
    if (buffer.sessionStopped || buffer.stopPending) return null
    try {
      ensureEventListeners()
    } catch (e) {
      logger.warn('[terminalBuffer] event listener init failed:', e)
    }

    // 手动刷新的显式 fresh subscribe（#14）：force 绕过「一页一代一次」去重——
    // 用户明确要求重播；重放世代计数照常累加，onStateEvent 的 subscribed 分支
    // 据 hasRenderedContent 在重放前清屏，旧内容不与新重放叠加
    if (opts?.force) {
      buffer.subscribing = false
      subscribeRequestedAt.delete(sessionId)
    }
    // 订阅确认看门狗：invoke 成功但 `subscribed` 丢失时，下面的 subscribing
    // 去重会让重试链永久空转（每 3s 调一次、每次都被跳过）——终端永久空白。
    // 超窗视为本轮意图失效，放下一轮重试重新 subscribe。
    if (!opts?.force && buffer.subscribing) {
      const startedAt = subscribeRequestedAt.get(sessionId) ?? 0
      if (Date.now() - startedAt >= SUBSCRIBE_ACK_TIMEOUT_MS) {
        logger.warn(
          `[terminalBuffer] subscribe ack timeout (${sessionId}): re-arm retry after ${SUBSCRIBE_ACK_TIMEOUT_MS}ms`,
        )
        buffer.subscribing = false
        subscribeRequestedAt.delete(sessionId)
      }
    }

    // 订阅意图去重（一页一代只回放一次）。桌面插件每次 subscribe 都从环起点/
    // 尾窗**整段重放**（fresh subscribe 语义），所以重复调用不是幂等：
    // 重复传输 + 多一轮带内清屏重绘。四条跳过依据：
    // ① `subscribing`——本端已发出 subscribe 且链路未落定（插件自带退避重试）；
    // ② `reconnecting`——断线重连中，插件在 ws:open 后自行重订阅（含清屏重放）；
    // ③ `replayInFlight`——`subscribed` 已到、本代重放首字节还没上屏（P1-1）；
    //    没有这条时 `subscribed && !hasRenderedContent` 会放行第二次 subscribe，
    //    两段重放叠加正是真机首屏整屏重复的成因；
    // ④ `subscribed && hasRenderedContent`——本代屏幕已有输出。
    // 页面挂载路径**不会**被 ④ 误跳：`registerRealtimeHandler` 已把
    // hasRenderedContent 复位；会话重启/停止后重新订阅时 subscribed 也为假。
    if (
      !opts?.force &&
      (buffer.subscribing ||
        buffer.reconnecting ||
        buffer.replayInFlight ||
        (buffer.subscribed && buffer.hasRenderedContent))
    ) {
      logger.debug(
        `[terminalBuffer] subscribe skipped (${sessionId}): subscribing=${buffer.subscribing} ` +
          `reconnecting=${buffer.reconnecting} replayInFlight=${buffer.replayInFlight} ` +
          `hasContent=${buffer.hasRenderedContent}`,
      )
      return null
    }

    buffer.subscribing = true
    subscribeRequestedAt.set(sessionId, Date.now())
    buffer.phase = 'connecting'
    // 重放窗口提前置位（P1-1）：订阅发出到首块解析完成之间不允许再次 subscribe。
    // 失败路径（通道登记失败 / invoke 失败）会立即解除。
    armReplayInFlight(sessionId)
    // 登记→订阅的确定序：见 `pageChannelReady` 注释（通道未登记时的整段重放会被
    // 宿主窄转发层丢弃且当前无自愈路径）
    await waitForPageChannel(sessionId)
    // 通道登记失败的自愈（#13）：登记失败时照发订阅，整段重放会被宿主窄
    // 转发层丢弃且订阅去重阻止重试 → 永久空白。就地重登记一次（宿主以最后
    // 一次登记为准）；仍失败则本轮订阅意图作废，交由 3s 重试链下一轮再试
    //（通道重试随重试链自然续命）
    if (pageChannelFailed.has(sessionId)) {
      logger.warn(
        `[terminalBuffer] page channel registration failed (${sessionId}): re-register before subscribe`,
      )
      markPageEntered(sessionId)
      await waitForPageChannel(sessionId)
      if (pageChannelFailed.has(sessionId)) {
        buffer.subscribing = false
        subscribeRequestedAt.delete(sessionId)
        clearReplayInFlight(sessionId)
        return null
      }
    }
    let invoked = true
    await invokeTerminal('bedcode.subscribe', { sessionId }).catch((e) => {
      logger.warn(`[terminalBuffer] subscribe ${sessionId} failed:`, e)
      invoked = false
    })
    // 幂等订阅不发事件：调用成功后主动对账一次，保证信念必然收敛
    if (invoked) await reconcileState(sessionId)
    // 调用失败且未订阅：复位订阅中标志，交由调用方重试（成功路径保持
    // subscribing=true 直到状态事件/对账落定，避免重试路径误判失败）
    if (!invoked && !buffer.subscribed) {
      buffer.subscribing = false
      subscribeRequestedAt.delete(sessionId)
      clearReplayInFlight(sessionId)
    }
    return null
  }

  function resetMissingStrikes(sessionId: string) {
    // Rust 侧管理会话缺失重试；前端无需计数。保留签名兼容
    void sessionId
  }

  /** 进入终端页 = 全量重播：xterm 每次进入都是全新实例；本地计数基准归零
   *  （重播帧从新基准续，无需旧游标续传） */
  function resetCursor(sessionId: string) {
    const buffer = buffers.get(sessionId)
    if (buffer) {
      buffer.lastRenderedOffset = null
      buffer.receivedBytes = 0
    }
  }

  function getBuffer(sessionId: string): SessionBuffer | undefined {
    return buffers.get(sessionId)
  }

  function markSubscribed(sessionId: string) {
    const buffer = ensureBuffer(sessionId)
    buffer.subscribed = true
  }

  /**
   * 渲染背压 ack：上报本地**解析完成水位**（Rust 侧按 64KB 推进量节流回发桌面端）。
   * 由 `noteParsedBytes`（writeCoalescer 分块 parse 回调）驱动——不是收到字节时。
   */
  function ackRendered(sessionId: string) {
    const buffer = buffers.get(sessionId)
    if (!buffer || buffer.lastRenderedOffset === null) return
    invokeTerminal('bedcode.ack-rendered', {
      sessionId,
      offset: buffer.lastRenderedOffset,
    }).catch((e) => {
      logger.warn(`[terminalBuffer] ack failed for ${sessionId}:`, e)
    })
  }

  /**
   * 复位单会话的订阅信念（不含渲染缓存与游标）
   *
   * 设备断开 / 页面离开 / 手动退订都是「本轮订阅生命周期结束」：链路不再
   * 收发事件，`reconnecting` 之后不会再有 `ws:open` 或 `stopped` 来收尾。
   * 若残留该标记，下一次进入终端页会被订阅路径误判为「仍在退避重连」而
   * 永久跳过 subscribe（终端空白且没有任何事件能解套）。因此三类清理路径
   * 一律回到 idle 初始信念。
   */
  function resetSubscriptionBelief(sessionId: string) {
    knownPhases.delete(sessionId)
    subscribeRequestedAt.delete(sessionId)
    reconnectSince.delete(sessionId)
    clearReplayInFlight(sessionId)
    const buffer = buffers.get(sessionId)
    if (!buffer) return
    buffer.phase = 'idle'
    buffer.subscribed = false
    buffer.subscribing = false
    buffer.reconnecting = false
    buffer.reconnectInMs = null
    buffer.reconnectReceivedAt = null
  }

  /** 退出终端页：清理前端消费态 + 段2 注销 + **关闭链路**（离开页面即
   *  退订/关闭，不得后台常拉；重进时重订阅回放补齐） */
  function markPageLeft(sessionId: string) {
    // 先作废代际（在途帧不得写进已卸载的 xterm），再注销通道与链路。
    // 代际先删：异步登记完成的 openTerminalStream 见 token 不匹配即自行注销
    cancelStopGrace(sessionId)
    pageTokens.delete(sessionId)
    resetSubscriptionBelief(sessionId)
    const stream = pageStreams.get(sessionId)
    if (stream) {
      pageStreams.delete(sessionId)
      stream.dispose()
    }
    // 段1 关闭连接：桌面环窗口保留输出，重进时重订阅回放补齐
    invokeTerminal('bedcode.unsubscribe', { sessionId }).catch((e) => {
      logger.warn(`[terminalBuffer] unsubscribe ${sessionId} failed:`, e)
    })
  }

  /** 进入终端页：段2 登记（开启输出推送）。订阅本身由 subscribeSession 触发
   *  （fresh subscribe = 回放）；先登记通道再 invoke：invoke 在途时若有帧到达，
   *  也不会因缺回调而丢。重复进入（未配对 markPageLeft）时先作废上一代：
   *  其回调仍指向本会话，在途帧会写进已被丢弃的 xterm 实例 */
  function markPageEntered(sessionId: string) {
    const previous = pageStreams.get(sessionId)
    if (previous) {
      pageStreams.delete(sessionId)
      previous.dispose()
    }
    const token = (pageTokens.get(sessionId) ?? 0) + 1
    pageTokens.set(sessionId, token)
    const ready = getMobileApi()
      .openTerminalStream(sessionId, (bytes) => {
        if (pageTokens.get(sessionId) !== token) return
        onChannelMessage(sessionId, bytes)
      })
      .then((stream) => {
        if (pageTokens.get(sessionId) === token) {
          pageChannelFailed.delete(sessionId)
          pageStreams.set(sessionId, stream)
        } else {
          // 登记完成前页面已离开 / 已换代：本代通道已无用。**不得 dispose**：
          // terminal_page_unsubscribe 按会话键控，此刻新代通道可能已登记落定，
          // 旧注销会把新通道摘掉（#13：新通道被摘后重放/实时全部
          // `no page channel` 丢弃且不可自愈）。宿主窄转发表同一会话以最后
          // 一次登记为准，旧通道已被顶替；悬挂槽位由 leave / 会话删除 /
          // unsubscribe-all 清理
        }
      })
      .catch((e) => {
        pageChannelFailed.add(sessionId)
        logger.warn(`[terminalBuffer] page subscribe ${sessionId} failed:`, e)
      })
    // 登记落定信号（成功/失败都落定）：订阅路径据此把「登记 → 订阅」排成确定序；
    // 落定后清表——后续 subscribeSession 不再等待（重订阅走 fresh subscribe 语义，
    // 通道已在表里）
    pageChannelReady.set(sessionId, ready)
    void ready.finally(() => {
      if (pageChannelReady.get(sessionId) === ready) pageChannelReady.delete(sessionId)
    })
  }

  /** 等在途的页面通道登记落定（有上限；无在途登记或已落定则立即返回） */
  async function waitForPageChannel(sessionId: string): Promise<void> {
    const ready = pageChannelReady.get(sessionId)
    if (!ready) return
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      await Promise.race([
        ready,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, PAGE_CHANNEL_READY_TIMEOUT_MS)
        }),
      ])
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  /** 标记未订阅（手动取消）：关闭链路 + 清订阅信念，保留游标 */
  function markUnsubscribed(sessionId: string) {
    invokeTerminal('bedcode.unsubscribe', { sessionId }).catch(() => {})
    resetSubscriptionBelief(sessionId)
  }

  /** 全部未订阅（设备断开时；Rust 链路全部关闭，重连后由页面重新订阅） */
  function markAllUnsubscribed() {
    invokeTerminal('bedcode.unsubscribe-all', {}).catch(() => {})
    for (const sessionId of [...stopGraceTimers.keys()]) cancelStopGrace(sessionId)
    // 每个会话都必须回到初始订阅信念：重连后页面重新进入时，任何残留的
    // reconnecting / phase=live 都会把订阅路径挡在门外。
    knownPhases.clear()
    for (const sessionId of [...buffers.keys()]) resetSubscriptionBelief(sessionId)
  }

  /** 标记会话停止：**先入宽限窗**（#12B）——控制面事件可能先于数据面尾帧到达，
   *  立即断链会让在途最后一段输出被 deliverRawBytes 的 sessionStopped 门控丢弃。
   *  宽限期内字节照常落屏；数据面停止帧到达或宽限到期后由 finalize 收尾。
   *  hasRenderedContent 保留——xterm 仍显示最终输出，重启后重播前需清屏提示 */
  function markSessionStopped(sessionId: string) {
    const buffer = buffers.get(sessionId)
    if (!buffer || buffer.sessionStopped || buffer.stopPending) return
    buffer.stopPending = true
    stopGraceTimers.set(
      sessionId,
      setTimeout(() => {
        stopGraceTimers.delete(sessionId)
        finalizeSessionStopped(sessionId)
      }, SESSION_STOP_GRACE_MS),
    )
  }

  /** 作废宽限窗（数据面停止帧到达 / 会话重启 running / 页面与会话清理时） */
  function cancelStopGrace(sessionId: string) {
    const timer = stopGraceTimers.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      stopGraceTimers.delete(sessionId)
    }
    const buffer = buffers.get(sessionId)
    if (buffer) buffer.stopPending = false
  }

  /** 停止收尾（宽限到期兑底 or 数据面停止帧即时收口，幂等）：关链路 + 终态信念落定 */
  function finalizeSessionStopped(sessionId: string) {
    cancelStopGrace(sessionId)
    const buffer = buffers.get(sessionId)
    if (buffer && !buffer.sessionStopped) {
      knownPhases.delete(sessionId)
      buffer.sessionStopped = true
      buffer.subscribed = false
      buffer.phase = 'idle'
      buffer.subscribing = false
      buffer.lastRenderedOffset = null
      buffer.receivedBytes = 0
    }
    clearReplayInFlight(sessionId)
    invokeTerminal('bedcode.unsubscribe', { sessionId }).catch(() => {})
  }

  /** 标记会话恢复运行：复位停止信念。**不在此订阅**——后台会话不得常拉，
   *  订阅由页面驱动（TerminalView watch(isSessionActive) → subscribeWithRetry） */
  function markSessionRunning(sessionId: string) {
    // 会话重启：作废未收口的停止宽限（stop 事件后紧跟 running 的重启竞态）
    cancelStopGrace(sessionId)
    const buffer = buffers.get(sessionId)
    if (buffer) {
      buffer.sessionStopped = false
    }
  }

  /** 清理单个会话（会话删除时）：Rust 链路一并清 */
  function clearBuffer(sessionId: string) {
    cancelStopGrace(sessionId)
    clearReplayInFlight(sessionId)
    knownPhases.delete(sessionId)
    subscribeRequestedAt.delete(sessionId)
    reconnectSince.delete(sessionId)
    invokeTerminal('bedcode.remove', { sessionId }).catch(() => {})
    buffers.delete(sessionId)
    realtimeHandlers.delete(sessionId)
    frameStats.delete(sessionId)
  }

  /** 清理所有订阅状态（连接断开/退出） */
  function clearAllBuffers() {
    knownPhases.clear()
    subscribeRequestedAt.clear()
    reconnectSince.clear()
    invokeTerminal('bedcode.unsubscribe-all', {}).catch(() => {})
    for (const timer of replayInFlightTimers.values()) clearTimeout(timer)
    replayInFlightTimers.clear()
    buffers.clear()
    realtimeHandlers.clear()
    frameStats.clear()
    // 段2 推送通道随全部缓冲区一并作废（页面已不存在，宿主窄转发层的槽位由
    // terminal_unsubscribe_all / 会话删除清理）
    for (const stream of pageStreams.values()) stream.dispose()
    pageStreams.clear()
    pageTokens.clear()
    if (stateUnlisten) {
      stateUnlisten.dispose()
      stateUnlisten = null
    }
    if (resyncUnlisten) {
      resyncUnlisten.dispose()
      resyncUnlisten = null
    }
  }

  // ==================== Realtime Handler（TerminalView 挂载/卸载） ====================

  /** 注册实时输出回调（TerminalView onMounted）：登记页面通道与渲染入口。
   *  历史由 fresh subscribe 回放随流到达（无独立拼接）；onReplayDone 立即触发
   *  （兼容门控信号：live 门控以 `subscribed` 为准） */
  function registerRealtimeHandler(sessionId: string, handler: RealtimeHandler) {
    const buffer = ensureBuffer(sessionId)
    realtimeHandlers.set(sessionId, handler)
    // 新页面生命周期：无在屏内容（重锚提示/清屏门控复位）+ 重放世代计数归零
    // （首个 subscribed = 本代屏幕建立点，不得清屏）
    buffer.hasRenderedContent = false
    clearReplayInFlight(sessionId)
    buffer.replayGenerations = 0
    markPageEntered(sessionId)
    try {
      ensureEventListeners()
    } catch (e) {
      logger.warn('[terminalBuffer] event listener init failed:', e)
    }
    // 新协议无历史拼接：回放随订阅流直达，门控以 subscribed 为准；
    // 兼容信号立即放行（遮罩仍等 phase=live + fit）
    handler.onReplayDone?.()
  }

  /** 注销实时输出回调（TerminalView onUnmounted）：停止消费 + 关闭链路 */
  function unregisterRealtimeHandler(sessionId: string) {
    realtimeHandlers.delete(sessionId)
    markPageLeft(sessionId)
  }

  // ==================== Input ====================

  /** 发送终端输入（经 Rust 终端链路 → WS 帧 → 桌面端 PTY） */
  function sendInput(sessionId: string, data: string, specialKey?: string): boolean {
    const buffer = buffers.get(sessionId)
    if (!buffer || !buffer.subscribed) {
      logger.warn(`[terminalBuffer] sendInput: session ${sessionId} not subscribed`)
      return false
    }
    invokeTerminal('bedcode.send-input', {
      sessionId,
      data,
      specialKey: specialKey ?? null,
    }).catch((e) => {
      logger.warn(`[terminalBuffer] sendInput failed for ${sessionId}:`, e)
    })
    return true
  }

  return {
    buffers,
    realtimeHandlers,
    ensureBuffer,
    getBuffer,
    markSubscribed,
    markUnsubscribed,
    markAllUnsubscribed,
    markPageEntered,
    markPageLeft,
    markSessionStopped,
    markSessionRunning,
    resetCursor,
    ackRendered,
    noteParsedBytes,
    clearBuffer,
    clearAllBuffers,
    registerRealtimeHandler,
    unregisterRealtimeHandler,
    subscribeSession,
    reconcileState,
    isReconnectStalled,
    resumeFromStalledReconnect,
    resetMissingStrikes,
    sendInput,
  }
})
