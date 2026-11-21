//! WS 终端流端点（websocket 业务下沉票 04）
//!
//! 客户端经 `/ws/plugin/com.wasmnest.bedcode/terminal` 直连（manifest
//! `contributes.wsEndpoints` 声明，`auth: jwt` 由宿主校验）。**终端协议完全归
//! 本插件**：输入直写 PTY、输出经 `ring-fetch` 按**每连接独立游标**拉取并以
//! 二进制帧下发、ACK/截断重同步/停止帧全部插件定义；宿主只转原始帧
//! （text/binary），不解析终端帧、不读 session id、不维护终端订阅表（spec §3.3）。
//!
//! ## 帧协议（插件定义，宿主不透明）
//!
//! 客户端 → 插件（text JSON）：
//! ```json
//! {"type":"subscribe","sessionId":"...","mode":"live"|"poll"}   // mode 缺省 live
//! {"type":"unsubscribe"}
//! {"type":"ack","offset":N}        // 流控信号：客户端确认收到 N 之前全部输出
//! {"type":"resync","offset":N}     // 客户端已清屏，从 N 继续（环淘汰后重锚）
//! {"type":"input","data":"..."}    // UTF-8 文本输入（无控制字符；控制字符走 binary）
//! {"type":"poll"}                  // 主动拉取（客户端驱动 drain 的触发）
//! ```
//! 客户端 → 插件（binary）：原始输入字节（可含控制字符，Ctrl-C 等）
//! 插件 → 客户端（binary）：输出字节（ring-fetch 原始数据，不 JSON 化）
//!   ——每次 fresh subscribe / 环淘汰重锚的首帧是**带内清屏前缀**
//!   （`ESC[2J ESC[H ESC[3J`，见 `REPLAY_CLEAR_SEQUENCE`）：清屏与重放同序，
//!   客户端不需要（也不应该）在带外事件里 `terminal.clear()`。
//! 插件 → 客户端（text JSON）：
//! ```json
//! {"type":"subscribed","sessionId":"...","mode":"..."}
//! {"type":"unsubscribed"}
//! {"type":"ring_resync","offset":N}              // 环已淘汰：N 之前数据不可恢复
//! {"type":"session_stopped","sessionId":"...","reason":"stopped|killed|error","exitCode":N?}
//! {"type":"error","code":"session_missing|other","message":"..."}
//! ```
//!
//! ## 输出泵（有界 drain，不在宿主回调内形成长链）
//!
//! 任何入站帧（subscribe/ack/resync/input/binary/poll）之后对订阅连接做一次
//! **有界 drain**：逐次 `ring-fetch`（单次上限 16 KiB）直到追平或周期预算用尽
//! （8 次 ≈ 128 KiB）；输出以二进制帧即时下发。慢客户端发送失败只停本人
//! （debug 留痕，fail-visible 计数），不阻塞其他连接与 PTY 产出（pull 模型：
//! 宿主环绝不回传背压，spec §7.4）。drain 的触发源有三个：
//!
//! 1. 客户端入站帧（输入 / ack / poll——**ack 自时钟**：每收 64 KiB 或最迟
//!    ~375 ms 一帧，构成本路径的主驱动）；
//! 2. 宿主限频唤醒 `<owner>::pty:output`（50 ms 限频，`drain_session`）——
//!    修掉「空闲后首个字节只能等 1 s tick」的延迟档；
//! 3. 1 s 调度 tick 兜底（`drain_all_on_tick`）。
//!
//! ## 背压（客户端交付水位窗口，与插件前端拉取路径同口径）
//!
//! 移动端按 **xterm 解析完成水位**回发 `ack`（writeCoalescer 分块 parse 完成回调 →
//! `terminal_ack_rendered`），
//! 插件据此记账：未确认积压达上沿（`output::HIGH_WATER_BYTES`）即**抑制**本轮
//! drain，数据留在宿主环内等 ack 回落（迟滞下沿 `LOW_WATER_BYTES` 才恢复），
//! 与插件自己前端 `session.output.pull` 的双水位迟滞**同一对常量、同一裁决
//! 函数**（`output::decide_pull_gate`）——两条消费路径的背压口径必须一致。
//!
//! ack 回发的是**本地累计字节**（`subscribed` / `ring_resync` 时归零），不是环
//! 绝对偏移，故 [`Watermark`] 持 `base` 做换算（`acked = base + ack_local`），
//! `base` 只在两个时刻重锚，与移动端归零点严格一一对应（见 `reanchor` /
//! `reset` 文档）。
//!
//! **背压不扩大缓冲，只换语义**：抑制的作用是「别把数据推进客户端邮箱」——
//! 邮箱（actix mailbox，64 槽）与数据帧共用，控制帧（`ring_resync` /
//! `session_stopped`）满时同样发不出去（`send_text` 走同一条 `try_send`）。
//! 邮箱被数据灌满 ⇒ 重锚信号静默丢失 ⇒ 客户端永远学不到缺口。所以抑制的
//! 真实收益是**给控制帧留出邮箱空间** + 不刷错误日志；抗丢字节的缓冲深度由环
//! 容量决定（`launch::SESSION_PTY_RING_BYTES`），不由窗口决定。
//!
//! ## 尾帧与停止帧
//!
//! `pty:exit` 事件先发布、宿主环后释放（lib 侧退出只读窗口，#12A），退出
//! 处理做**有界循环 fetch** 把退出前未 drain 的尾段取净下发，随后向该会话的
//! 全部订阅连接下发 `session_stopped` 停止帧（尾帧在前、停止帧在后）。控制面
//! `session:stopped` 事件在两帧之后才广播（lib.rs 侧顺序），移动端另有宽限
//! 窗兑底跨通道乱序（#12B）。
//!
//! ## 连接生命周期
//!
//! 订阅态只存内存（进程级静态表，wasm 同实例串行）；`client-disconnect` /
//! 插件停用 / `unsubscribe` 都摘除对应状态——无宿主订阅表、无后台任务
//! （全部 drain 同步执行于帧回调与 tick，不 spawn）。`pty:exit` 后连接保留
//! （客户端可重订阅重启后的同 id 会话），但订阅置空、游标归零。

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::ws::{ws_event_topic, WS_CLIENT_DISCONNECT};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostEvents, HostLog, HostPty, HostWebsocket};
// `PtyRingFetch` 在 `DrainPort` 签名里（native 单测也要构造它）
#[cfg(target_arch = "wasm32")]
use std::sync::Mutex;
use wasmnest_plugin_api::host::PtyRingFetch;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

#[cfg(target_arch = "wasm32")]
use crate::lock::lock_or_recover;

// 背压裁决与阈值直接复用插件前端拉取路径的**同一纯函数 / 同一对常量**
// （`output` 域）：两条消费路径若各持一套窗口，解释不了「桌面前端不卡而手机卡」。
use crate::output::{decide_pull_gate, PullGate, HIGH_WATER_BYTES, LOW_WATER_BYTES};

/// 端点路径（manifest `contributes.wsEndpoints` 声明，宿主注入命名空间段）
pub const ENDPOINT_PATH: &str = "terminal";

/// 单次 ring-fetch 上限（对齐宿主 `PLUGIN_PTY_RING_FETCH_MAX_BYTES` = 16 KiB；
/// 宿主侧仍会钳位）
const MAX_FETCH_BYTES: u32 = 16 * 1024;

/// 重放开始前的**带内清屏**（P0-3）：与重放字节同一条流、同一顺序下发。
///
/// 为什么不能用带外事件让前端 `terminal.clear()`：xterm 的 `write()` 是异步
/// 解析，`clear()` 只重置 buffer，**取消不了已入 WriteBuffer 的在飞分块**；
/// 而前端「收到字节」与「重锚事件」走两条投递通道，谁先到不确定。结果就是
/// 重放头被清掉（丢头）或旧字节在清屏后回刷（两代叠加）。把清屏编进字节流，
/// 顺序由 WS 帧序保证：旧内容 → 清屏 → 重放，最终屏必为最后一代。
/// `3J` 一并清 scrollback（否则普通缓冲区的历史行仍留在上面）。
const REPLAY_CLEAR_SEQUENCE: &[u8] = b"\x1b[2J\x1b[H\x1b[3J";

/// 进页重放的尾部窗口（issue #1 F6）：只回放环内最后 1 MiB。
///
/// xterm scrollback 10000 行约 0.7 MiB（80 列），而会话环可驻留 10 MiB——
/// 每次进页整段重放纯属浪费（移动端尤其明显）。1 MiB 给宽行 / CJK 留了余量；
/// 超出窗口的历史由 「环淘汰 → ring_resync」同款语义显性截断（客户端清屏从
/// 窗口起点续画），不会假装历史完整。
///
/// **仅用于非 agent 会话**：行式 shell 的尾部重放按行首对齐后基本自洽。
/// agent/TUI 走差分全屏重绘，任意后缀切片都不是自洽帧，见
/// [`TerminalConnection::replay_from_start`]。
const REPLAY_TAIL_BYTES: u64 = 1024 * 1024;

/// 重放起点对齐的扫描窗口（issue #1 F3）：在这段字节里找行首 / ESC 边界。
///
/// 起始游标可能落在转义序列或 UTF-8 多字节字符中段（环淘汰点、尾部窗口起点
/// 都是任意字节位置），直接从那里重放会在顶部留半行脏字 / 半个控制序列。
const REPLAY_ALIGN_SCAN_BYTES: u32 = 4 * 1024;

/// 重放尾部窗口起点（F6）：环累计产出往前推 `REPLAY_TAIL_BYTES`
fn replay_tail_start(producer: u64) -> u64 {
    producer.saturating_sub(REPLAY_TAIL_BYTES)
}

/// 重放起点对齐（F3）：返回应从 `bytes` 起跳过的字节数。
///
/// 优先级：**行首**（相对下一个 `\n`）> **ESC 边界**（避免半条转义序列）>
/// **UTF-8 字符边界**（跳过续字节，避免半个字符）。都找不到就原地起步——
/// 对齐是显示优化，宁可顶部脏半行，也不能把整块重放吞掉。
fn replay_align_skip(bytes: &[u8]) -> usize {
    if bytes.is_empty() {
        return 0;
    }
    // 1) 行首：第一个换行之后（块尾刚好是换行则整块跳过，下一块本就从行首起）
    if let Some(i) = bytes.iter().position(|b| *b == b'\n') {
        return i + 1;
    }
    // 2) 无换行（进度条 / alt-screen 重绘）：从第一个 ESC 起，避开半条序列
    if let Some(i) = bytes.iter().position(|b| *b == 0x1b) {
        return i;
    }
    // 3) 纯文本：跳过 UTF-8 续字节（0b10xx_xxxx），从完整字符起
    let mut i = 0;
    while i < bytes.len() && (bytes[i] & 0b1100_0000) == 0b1000_0000 {
        i += 1;
    }
    i
}

/// 单轮 drain 的最大 fetch 次数（≈128 KiB 预算：每帧回调不无限拉取，
/// 慢消费的积压靠下一轮 drain 续拉）
const MAX_FETCHES_PER_CYCLE: u32 = 8;

/// 退出尾帧的单连接 fetch 次数上限（16 × 16 KiB = 256 KiB 预算）：取净
/// 「最后一段未 drain 的输出」足够覆盖；10 MiB 环全量补发会让慢客户端邮箱
/// 爆炸。预算用尽 warn 留痕（fail-visible），客户端重进页面可整段重放补齐
const EXIT_TAIL_MAX_FETCHES: u32 = 16;

/// 连续抑制轮数上限（抗记账错位死锁）：达上限仍等不到 ack 回落 → 强制放行一轮
///
/// 正常背压下每轮抑制都会被下一次 ack 推进（未确认跌破下沿即恢复），所以
/// 「连续 N 轮抑制且水位不动」只可能是记账错位（`base` 换算错 / 客户端 ack
/// 停滞 / 客户端基准归零与插件重锚失配）。此时宁可过量下发
/// ≤128 KiB（邮箱有 64 槽兜底）也不能变成**永久静默**——背压机制的失败模式
/// 必须是「多发」而不是「不发」。
const PARK_MAX_CYCLES: u32 = 4;

// ==================== 交付水位（纯逻辑，native 单测） ====================

/// 单连接 drain 裁决（比 [`PullGate`] 多一态：区分「ack 驱动的放行」与
/// 「抗死锁强制的放行」——两者的可观测性要求完全不同，后者是记账错位告警）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    /// 放行（未确认在窗口内）
    Allow,
    /// 抗死锁强制放行（连续抑制超上限；**非 0 即记账错位信号**）
    AllowForced,
    /// 抑制：未确认积压达上沿（或驻留中未降到下沿）
    Throttle { unacked: u64 },
}

/// 单连接交付水位：插件环绝对偏移上的 `pushed` / `acked` 两水位 + 驻留态
///
/// **为什么必须换算**：移动端 `ack` 的 offset 是「自最近一次基准归零起的本地
/// 累计字节」（`terminal_link.rs` 在 `subscribed` / `ring_resync` 两处归零），
/// 与环绝对偏移不同源。`base` 记「客户端本地计数归零那一刻的环游标」，
/// `acked = base + ack_local`。两个重锚时刻与客户端的归零点严格一一对应：
///
/// | 插件动作 | 客户端动作 | `base` |
/// |---|---|---|
/// | `subscribe` → 首拉前裁到尾部窗口并对齐起点 | 收 `subscribed` → 本地计数归零 | [`Watermark::reset`] → [`Watermark::reanchor`] |
/// | 发 `ring_resync` → 游标跳新基准 | 收 `ring_resync` → 本地计数归零 | [`Watermark::reanchor`] |
///
/// 换算偏差的两个方向安全性不同（这是 `acked` 取单调 max 的理由）：
/// - `base` 偏**大** → `acked` 偏大 → 未确认偏小 → 少抑制（多发，安全）；
/// - `base` 偏**小** → 多抑制 → 由 `PARK_MAX_CYCLES` 逃生阀兜底（不会永久停）。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Watermark {
    /// 客户端本地计数归零时的环游标（ack 换算基准）
    pub base: u64,
    /// 已推送水位（最近一次成功 fetch 的 `next_offset`，单调不回退）
    pub pushed: u64,
    /// 已确认水位（`base + ack_local`，单调不回退：乱序 / 重放的旧 ack 不生效）
    pub acked: u64,
    /// 驻留态（双水位迟滞的中间态）
    pub parked: bool,
    /// 驻留进入次数（**仅状态翻转**累计）
    pub park_count: u64,
    /// 驻留退出次数
    pub unpark_count: u64,
    /// 被抑制的 drain 轮数（诊断：客户端侧「上游没再推」的观测量）
    pub throttled_cycles: u64,
    /// 抗死锁强制放行次数（**非 0 即记账错位的信号**，须告警）
    pub forced_drains: u64,
    /// 连续抑制轮数（逃生阀计数）
    park_cycles: u32,
}

impl Watermark {
    /// 全新订阅（`subscribe`）：水位全部归零
    ///
    /// 客户端本地计数归零 + 游标置 0，旧订阅的 `pushed`/`acked` 已无意义
    /// （会话重启后环偏移也从 0 起——沿用旧水位会把新环误判为「已推送远超
    /// 已确认」而永久驻留）。
    pub fn reset(&mut self) {
        *self = Watermark::default();
    }

    /// 环淘汰重锚（插件自己发出 `ring_resync`）：基准跳到**本块起点**
    ///
    /// 参数是从此刻起客户端会收到的第一个字节的环偏移（截断块 = 环驻留起点
    /// `next_offset - data.len()`；客户端 `resync{offset}` = 客户端给的重锚点），
    /// **不是** `next_offset`：多算一整块（≤16 KiB）方向安全但账不准，且每次
    /// 截断都会多一次驻留。
    ///
    /// `acked` 必须跟着提到新基准：块起点之前的字节已被环淘汰、永远不可恢复，
    /// 视同已确认。只换 `base` 不抬 `acked` 时，`pushed - acked` 仍停在高水位，
    /// 下一轮立刻再次驻留——数据只能靠每 `PARK_MAX_CYCLES` 轮一次的逃生阀推进，
    /// 且每次都打一条误导性的「基准换算错位」告警。
    ///
    /// 重锚是客户端唯一的自愈动作，必须解除驻留（抑制它等于把客户端锁死在
    /// 「永远拿不到新数据也永远不 ack」的死锁里；`decide_pull_gate` 还有
    /// `from_offset < acked` 一律放行的同向保险）。
    pub fn reanchor(&mut self, block_start: u64) {
        self.base = block_start;
        self.acked = self.acked.max(block_start);
        self.parked = false;
        self.park_cycles = 0;
    }

    /// 记录推送水位（单调 max）
    pub fn note_pushed(&mut self, next_offset: u64) {
        self.pushed = self.pushed.max(next_offset);
    }

    /// 记录客户端确认水位：`ack_local` 是**本地累计字节**（非环偏移）
    pub fn note_acked_local(&mut self, ack_local: u64) {
        self.acked = self.acked.max(self.base.saturating_add(ack_local));
    }

    /// 未确认积压（`pushed - acked`，饱和）
    pub fn unacked(&self) -> u64 {
        self.pushed.saturating_sub(self.acked)
    }

    /// 裁决本轮 drain 是否放行（双水位迟滞 + 抗死锁逃生），并推进驻留态与计数
    ///
    /// 裁决本身委托 [`output::decide_pull_gate`]（与插件前端拉取路径同一纯
    /// 函数）；本方法只负责「驻留态翻转计数 + 连续抑制逃生」。
    ///
    /// **逃生时不清 `parked`**：强制放行只是「本轮破例放行」，抑制状态要延续到
    /// ack 真的回落为止。早期实现在这里清 `parked` + 返回 `PullGate::Allow`，
    /// 后果是：① 强放行那一轮被误报为「解除驻留」（掩盖了错位信号）；
    /// ② 下一轮重新计一次 `park_count`（一次驻留被数成 N 次）。
    pub fn gate(&mut self, from_offset: u64) -> Gate {
        match decide_pull_gate(
            self.pushed,
            self.acked,
            from_offset,
            self.parked,
            HIGH_WATER_BYTES,
            LOW_WATER_BYTES,
        ) {
            PullGate::Allow => {
                if self.parked {
                    self.parked = false;
                    self.unpark_count += 1;
                }
                self.park_cycles = 0;
                Gate::Allow
            }
            PullGate::Throttle { unacked } => {
                self.park_cycles = self.park_cycles.saturating_add(1);
                if self.park_cycles > PARK_MAX_CYCLES {
                    // 逃生：连续抑制超上限仍无水位回落 → 本轮破例放行。
                    // 清连续计数但不解除驻留（保证「每 PARK_MAX_CYCLES 轮至少
                    // 放行一次」的前进性，且不虚增 park_count）。
                    self.park_cycles = 0;
                    self.forced_drains += 1;
                    return Gate::AllowForced;
                }
                if !self.parked {
                    // 仅翻转计数：驻留期每轮抑制都置真，不能把「一次驻留」
                    // 数成 N 次（与 output 域同口径）
                    self.parked = true;
                    self.park_count += 1;
                }
                self.throttled_cycles += 1;
                Gate::Throttle { unacked }
            }
        }
    }
}

/// 单连接水位诊断行（`session.output.watermarks` 报告的 `ws` 段）
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WsWatermarkRow {
    pub endpoint_id: String,
    pub client_id: String,
    pub session_id: String,
    pub base: u64,
    pub pushed: u64,
    pub acked: u64,
    pub unacked: u64,
    pub parked: bool,
    pub park_count: u64,
    pub unpark_count: u64,
    pub throttled_cycles: u64,
    pub forced_drains: u64,
}

/// 环淘汰重锚控制帧载荷：`{type, offset, gapFrom}`
///
/// - `offset`：新基准（客户端据此重锚，本地计数归零）；
/// - `gapFrom`：**缺口起点**（= 被淘汰前的请求游标）。既有移动端实现只读
///   `type` / `offset`，对本字段无感（增量字段，老端忽略未知字段，AGENTS §9）；
///   它让「重锚前到底丢了多少」在诊断面可见——重锚后 `offset` 与客户端
///   本地计数已不同源，缺了这个字段缺口范围就永久不可知。
pub fn ring_resync_payload(gap_from: u64, next_offset: u64) -> serde_json::Value {
    serde_json::json!({
        "type": "ring_resync",
        "offset": next_offset,
        "gapFrom": gap_from,
    })
}

/// 订阅模式：live = 每帧触发 drain + tick 兜底；poll = 仅在客户端 poll/ack 时拉
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TerminalMode {
    Live,
    Poll,
}

/// 单条连接的终端订阅态（进程级；client_id 为注册表键 = 对端地址串）
#[derive(Debug, Clone)]
struct TerminalConnection {
    client_id: String,
    endpoint_id: String,
    /// 订阅的会话（None = 未订阅）
    session_id: Option<String>,
    /// 会话登记域解析出的 PTY 句柄（订阅时解析，会话重启后重订阅再解析）
    pty_id: Option<String>,
    /// 每连接独立输出游标（ring-fetch 的 from_offset 基准）
    cursor: u64,
    /// 交付水位（背压记账；`Watermark` 是 Copy，drain 期间在局部副本上推进，
    /// 轮末 / 早退时整体回写——**不跨宿主调用持锁**）
    watermark: Watermark,
    /// 全新订阅的首拉待做「尾部裁剪 + 起点对齐」（issue #1 F3/F6）。
    /// 宿主 fetch 放在锁外的 [`prepare_replay`] 里做；无论成败都清标记，
    /// 只在订阅后的第一轮 drain 生效。
    replay_pending: bool,
    /// 本会话是 agent/TUI（差分全屏重绘）：重放**从环起点整段回放**，不裁尾巴。
    ///
    /// 差分 TUI 只在会话开始时发一次 `?1049h`（备用屏）/ `?7l`（关自动换行）/
    /// `2J`（清屏），之后是「基于上一帧的差分重绘」。从任意后缀切片重放会让
    /// 新 xterm 停在普通缓冲区、开启自动换行、缺半帧；之后 agent 的 diff 假设
    /// 客户端屏幕等于自己上一帧的屏幕，未被更新的错行永久保留、不自愈。
    /// 环上限 10 MiB 且 xterm scrollback 有限，整段回放的代价可接受。
    replay_from_start: bool,
    /// 首轮 drain 先下发 [`REPLAY_CLEAR_SEQUENCE`]（带内清屏）再送重放字节。
    /// 发送失败保持置位，下一轮重发（宁可多清一次，不可丢清屏）。
    replay_clear_pending: bool,
    mode: TerminalMode,
}

#[cfg(target_arch = "wasm32")]
static CONNECTIONS: Mutex<Vec<TerminalConnection>> = Mutex::new(Vec::new());

// ==================== 连接状态 ====================

/// 以锁内可变引用执行操作（不存在 → `None`；锁中毒 → 恢复内部值）。
///
/// wasm 单线程（同实例串行）：锁只作进程级静态表的互斥纪律，回调内不再嵌套
/// 取锁（发送等宿主调用不重入本表），闭包执行期间不会产生重入死锁。
///
/// 中毒（持锁期间 panic）按 [`crate::lock::lock_or_recover`] 的统一口径恢复，
/// **不**显性上抛：wasm 里 `expect` 是整插件 trap，比「连接表继续用」更糟。
#[cfg(target_arch = "wasm32")]
fn with_conn<R>(client_id: &str, f: impl FnOnce(&mut TerminalConnection) -> R) -> Option<R> {
    let mut table = lock_or_recover(&CONNECTIONS);
    let conn = table.iter_mut().find(|c| c.client_id == client_id)?;
    Some(f(conn))
}

/// 连接接入时登记空状态（client-connect 事件驱动；幂等）
#[cfg(target_arch = "wasm32")]
pub fn on_client_connect(client_id: &str, endpoint_id: &str) {
    let mut table = lock_or_recover(&CONNECTIONS);
    if !table.iter().any(|c| c.client_id == client_id) {
        table.push(TerminalConnection {
            client_id: client_id.to_string(),
            endpoint_id: endpoint_id.to_string(),
            session_id: None,
            pty_id: None,
            cursor: 0,
            watermark: Watermark::default(),
            replay_pending: false,
            replay_from_start: false,
            replay_clear_pending: false,
            mode: TerminalMode::Live,
        });
    }
}

/// 连接断开：摘除该连接的订阅态（client-disconnect 事件驱动；幂等）
#[cfg(target_arch = "wasm32")]
pub fn on_client_disconnect(client_id: &str) {
    let mut table = lock_or_recover(&CONNECTIONS);
    let before = table.len();
    table.retain(|c| c.client_id != client_id);
    if table.len() != before {
        tracing_dbg_disconnect(client_id);
    }
}

/// 插件停用：清空全部订阅态（不残留连接级任务/状态）
#[cfg(target_arch = "wasm32")]
pub fn purge_all() {
    let mut table = lock_or_recover(&CONNECTIONS);
    if !table.is_empty() {
        WasmHost.log_info(&format!(
            "ws terminal: purged {} connection(s)",
            table.len()
        ));
        table.clear();
    }
}

/// 调试留痕（断开清理）
#[cfg(target_arch = "wasm32")]
fn tracing_dbg_disconnect(client_id: &str) {
    WasmHost.log_debug(&format!(
        "ws terminal: connection state dropped (client_id={client_id})"
    ));
}

// ==================== 入站帧处理（events-ws 回调） ====================

/// 错误帧机器可读码：会话不存在（启动竞态 / 已停止）
///
/// **跨端只认这个字段**：移动端据此决定「计 strikes / 退避重试」。靠中文文案
/// 匹配时，桌面改一个字（英文 / i18n / 标点）就静默失效 → strikes 永远到不了
/// 上限 → 前端 3s 重试循环无限打，终端永久「重连中」。
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub const ERR_CODE_SESSION_MISSING: &str = "session_missing";

/// 错误帧机器可读码：其余一切（帧形状非法 / 未订阅 / 宿主调用失败）
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub const ERR_CODE_OTHER: &str = "other";

/// 入站帧处理错误：`code` 是跨端 wire 契约，`message` 仅供人读
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq)]
struct TerminalError {
    code: &'static str,
    message: String,
}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
impl TerminalError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn other(message: impl Into<String>) -> Self {
        Self::new(ERR_CODE_OTHER, message)
    }
}

impl From<String> for TerminalError {
    fn from(message: String) -> Self {
        Self::other(message)
    }
}

/// 错误帧载荷（`code` 必须在：跨端行为不得绑在人类可读文案上）
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
fn error_frame_json(err: &TerminalError) -> String {
    serde_json::json!({ "type": "error", "code": err.code, "message": err.message }).to_string()
}

/// 帧 JSON 的词表（小写 `type` 字段；未知/畸形 → 显性 error 帧）
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalFrame {
    #[serde(rename = "type")]
    frame_type: String,
    #[serde(default)]
    session_id: Option<String>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    offset: Option<u64>,
    #[serde(default)]
    data: Option<String>,
}

/// 文本帧分派（订阅/退订/ack/resync/input/poll）——纯状态机，可 native 单测
///
/// 返回给调用方一个「是否需要 drain」标记（任何推进输出的帧之后都要 drain）。
#[cfg(target_arch = "wasm32")]
fn handle_text_frame(
    conn: &mut TerminalConnection,
    frame: &serde_json::Value,
) -> Result<bool, TerminalError> {
    let parsed: TerminalFrame = serde_json::from_value(frame.clone())
        .map_err(|e| format!("invalid terminal frame: {e}"))?;
    match parsed.frame_type.as_str() {
        "subscribe" => {
            let session_id = parsed
                .session_id
                .filter(|s| !s.is_empty())
                .ok_or_else(|| TerminalError::other("subscribe: missing sessionId"))?;
            let record = crate::session::record_via_host(&session_id)?.ok_or_else(|| {
                TerminalError::new(
                    ERR_CODE_SESSION_MISSING,
                    format!("会话不存在：{session_id}"),
                )
            })?;
            let pty_id = record
                .pty_id
                .ok_or_else(|| TerminalError::other(format!("会话缺少 PTY 句柄：{session_id}")))?;
            let mode = match parsed.mode.as_deref() {
                Some("poll") => TerminalMode::Poll,
                _ => TerminalMode::Live,
            };
            // 回帧**先发后提交**：subscribed 发不出去（满邮箱）→ 连接留在未订阅态
            // （session_id 未设、水位未清）——客户端从未收到 subscribed，其本地
            // ack 基线未归零，若此时提交订阅态后续输出帧会对不上基线。
            // 发送成功才落状态（新订阅从头拉：历史 = 环驻留窗口内的字节；
            // 水位全归零：客户端收到 subscribed 时也把本地计数归零）
            let reply = serde_json::json!({ "type": "subscribed", "sessionId": session_id, "mode": if mode == TerminalMode::Live { "live" } else { "poll" } });
            send_text(&conn.endpoint_id, &conn.client_id, &reply.to_string())?;
            conn.session_id = Some(session_id);
            conn.pty_id = Some(pty_id);
            conn.cursor = 0;
            conn.watermark.reset();
            // 首轮 drain 前做「尾部窗口裁剪 + 起点对齐」（F3/F6）；宿主调用在
            // 锁外的 prepare_replay 里执行
            conn.replay_pending = true;
            // agent/TUI 会话整段回放（P0-2）：差分全屏重绘没有自洽的后缀切片
            conn.replay_from_start = record.agent_id.is_some();
            // 带内清屏（P0-3）：与重放字节同序，前端不再依赖带外事件清屏
            conn.replay_clear_pending = true;
            conn.mode = mode;
            Ok(true)
        }
        "unsubscribe" => {
            // 回帧先发后提交（与 subscribe 同理由）：unsubscribed 发不出去 →
            // 连接保留订阅态（客户端未收到确认、仍按订阅中自处），避免
            // 单侧清状态后客户端对不上基线
            send_text(
                &conn.endpoint_id,
                &conn.client_id,
                &serde_json::json!({ "type": "unsubscribed" }).to_string(),
            )?;
            conn.session_id = None;
            conn.pty_id = None;
            conn.cursor = 0;
            conn.replay_pending = false;
            conn.replay_from_start = false;
            conn.replay_clear_pending = false;
            Ok(false)
        }
        // 流控信号：客户端按 **xterm 解析完成水位**确认已消费的本地累计字节。
        //
        // 为什么强调「解析完成」：水位是上游放行的唯一依据——若客户端用「已接收」
        // 计数，WebView 解析落后时上游仍会全速下发，远端真实缓冲退化为对端
        // WebView 消息队列（背压名存实亡，2026-10-15 移动端修复）。
        //
        // offset 是**本地计数**（客户端在 `subscribed` / `ring_resync` 时归零），
        // 不是环绝对偏移——`Watermark::note_acked_local` 持 `base` 做换算。
        // ack 不推进游标（游标只由 ring-fetch 推进），只做两件事：
        // ① 推进已确认水位（让未确认窗口回落，解除抑制）；
        // ② 本身作为 drain 触发源（自时钟：每 64 KiB / 最迟 ~375 ms 一帧）。
        "ack" => {
            let offset = parsed
                .offset
                .ok_or_else(|| TerminalError::other("ack: missing offset"))?;
            conn.watermark.note_acked_local(offset);
            Ok(true)
        }
        // 客户端已清屏重锚：游标置为客户端给的新基准（ring_resync 后的续拉点）
        "resync" => {
            let offset = parsed
                .offset
                .ok_or_else(|| TerminalError::other("resync: missing offset"))?;
            conn.cursor = offset;
            conn.watermark.reanchor(offset);
            Ok(true)
        }
        "input" => {
            let data = parsed
                .data
                .ok_or_else(|| TerminalError::other("input: missing data"))?;
            let pty_id = conn
                .pty_id
                .clone()
                .ok_or_else(|| TerminalError::other("input: 未订阅会话"))?;
            WasmHost.pty_write(&pty_id, data.as_bytes()).map_err(|e| {
                TerminalError::other(format!("host pty write failed: {}", e.message))
            })?;
            // 输入后立即 drain（回声与随输入产生的输出即时返回）
            Ok(true)
        }
        "poll" => Ok(true),
        other => Err(TerminalError::other(format!(
            "unknown terminal frame type: {other}"
        ))),
    }
}

/// 二进制帧 = 原始输入字节（可含控制字符）→ 直写 PTY（特殊键由插件 keys.rs
/// 翻译，但客户端也可直接发送原始控制字节；这里不做二次解释）
#[cfg(target_arch = "wasm32")]
fn handle_binary_frame(
    conn: &mut TerminalConnection,
    payload: &[u8],
) -> Result<bool, TerminalError> {
    let pty_id = conn
        .pty_id
        .clone()
        .ok_or_else(|| TerminalError::other("binary input: 未订阅会话"))?;
    WasmHost
        .pty_write(&pty_id, payload)
        .map_err(|e| TerminalError::other(format!("host pty write failed: {}", e.message)))?;
    Ok(true)
}

/// events-ws 服务端域回调（声明端点 `terminal` 的入站帧）——宿主只转原始帧
#[cfg(target_arch = "wasm32")]
pub fn on_client_message(
    endpoint_id: &str,
    client_id: &str,
    kind: &str,
    payload: &[u8],
) -> anyhow::Result<()> {
    // 未登记连接（如 auth 事件先于 client-connect 投递的竞态）→ 惰性登记
    if with_conn(client_id, |_| ()).is_none() {
        on_client_connect(client_id, endpoint_id);
    }
    let need_drain = with_conn(client_id, |conn| {
        let result = match kind {
            "text" => {
                let text = String::from_utf8_lossy(payload);
                match serde_json::from_str::<serde_json::Value>(&text) {
                    Ok(frame) => handle_text_frame(conn, &frame),
                    Err(e) => Err(TerminalError::other(format!("terminal frame 非 JSON: {e}"))),
                }
            }
            "binary" => handle_binary_frame(conn, payload),
            other => Err(TerminalError::other(format!("unknown frame kind: {other}"))),
        };
        match result {
            Ok(need) => need,
            Err(e) => {
                let _ = send_text(endpoint_id, client_id, &error_frame_json(&e));
                false
            }
        }
    })
    .unwrap_or(false);
    if need_drain {
        // 首拉（subscribe 后第一轮）：先把重放窗口裁到尾部并对齐起点
        prepare_replay(client_id);
        drain_for(endpoint_id, client_id).map_err(anyhow::Error::msg)?;
    }
    Ok(())
}

// ==================== 输出泵（有界 drain） ====================

/// 探测环生产端累计偏移（宿主只暴露 `fetch`，没有水位查询接口）。
///
/// 语义依据（宿主 `pty_ring_fetch`）：`fetch(offset)` 在 `offset ≥ max_offset`
/// 时返回 `Ok(None)`，否则返回 `Some`（含「游标落后于驻留起点」的 truncated 块）。
/// 因此用「指数扩张找上界 + 二分找边界」即可，约 `2·log2(环字节数)` 次宿主调用、
/// 每次 1 字节（10 MiB 环约 13 次），不必为拿一个偏移把整个环拉一遍。
///
/// 返回 `None` = 探测失败（宿主错误 / 溢出），调用方放弃裁剪、按原样从游标回放。
///
/// 任务终态的输出快照归档（`task::snapshot`）也用它定位环尾：两处共用同一套
/// 「fetch 边界二分」，避免各自实现一套容易漂移的探测逻辑。
#[cfg(target_arch = "wasm32")]
pub(crate) fn probe_producer(pty_id: &str, cursor: u64) -> Option<u64> {
    let has_data = |offset: u64| -> Option<bool> {
        WasmHost
            .pty_ring_fetch(pty_id, offset, 1)
            .ok()
            .map(|fetched| fetched.is_some())
    };

    // 已追平：生产端就是游标（空环 / 无新输出）
    if !has_data(cursor)? {
        return Some(cursor);
    }

    let mut lo = cursor;
    let mut hi = cursor.saturating_add(REPLAY_ALIGN_SCAN_BYTES as u64);
    loop {
        if !has_data(hi)? {
            break;
        }
        lo = hi;
        hi = hi.checked_mul(2)?;
    }
    while hi.saturating_sub(lo) > 1 {
        let mid = lo + (hi - lo) / 2;
        if has_data(mid)? {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    Some(hi)
}

/// 全新订阅的首拉准备（issue #1 F3/F6）：把重放窗口裁到环尾部，并让起点落在
/// 行首 / ESC / UTF-8 字符边界上。
///
/// 必须在 `CONNECTIONS` 锁外执行（含两次宿主 fetch），状态回写再取一次锁。
/// 只在订阅后的第一轮 drain 前调用一次（`replay_pending` 门控）；失败也清标记
/// ——重放对齐是体验优化，不能因为它让订阅永久停在未拉取状态。
///
/// 两类会话的起点口径（P0-2）：
/// - agent/TUI（[`TerminalConnection::replay_from_start`]）：**从环起点 0 回放**，
///   不做尾部裁剪也不做对齐（对齐会吞掉开头那几条建立帧）；
/// - 其余（行式 shell）：保留 1 MiB 尾窗 + 行首/ESC 对齐（issue #1 F3/F6）。
#[cfg(target_arch = "wasm32")]
fn prepare_replay(client_id: &str) {
    let state = with_conn(client_id, |c| {
        (
            c.replay_pending,
            c.pty_id.clone(),
            c.cursor,
            c.replay_from_start,
        )
    })
    .and_then(|(pending, pty, cursor, from_start)| {
        if pending {
            pty.map(|p| (p, cursor, from_start))
        } else {
            None
        }
    });
    let Some((pty_id, cursor, from_start)) = state else {
        return;
    };

    let (aligned, producer) = if from_start {
        // 差分 TUI：从 0 整段回放（`?1049h` / `?7l` / `2J` 都在头部）
        (0, None)
    } else {
        // 生产端累计偏移（宿主无水位查询，用 fetch 边界二分探测）
        let Some(producer) = probe_producer(&pty_id, cursor) else {
            let _ = with_conn(client_id, |c| c.replay_pending = false);
            return;
        };

        let desired = replay_tail_start(producer).max(cursor);
        let aligned = match WasmHost.pty_ring_fetch(&pty_id, desired, REPLAY_ALIGN_SCAN_BYTES) {
            Ok(Some(f)) if !f.data.is_empty() => {
                let block_start = f.next_offset.saturating_sub(f.data.len() as u64);
                if block_start == 0 {
                    // 会话起点（环未被裁过、也未做尾部裁剪）：本身就从第一行开始，
                    // 对齐反而会吞掉首行（提示符 / 首条输出）
                    0
                } else {
                    block_start.saturating_add(replay_align_skip(&f.data) as u64)
                }
            }
            _ => desired,
        };
        (aligned, Some(producer))
    };

    let changed = aligned > cursor;
    let _ = with_conn(client_id, |c| {
        c.replay_pending = false;
        if aligned > c.cursor {
            c.cursor = aligned;
            // 客户端收到的第一个字节就在 aligned：本地 ack 零点 = 该偏移
            // （与 subscribe 归零 / ring_resync 重锚同一套换算，见 Watermark 头注）
            c.watermark.reanchor(aligned);
        }
    });
    if changed || from_start {
        WasmHost.log_debug(&format!(
            "ws terminal: 重放窗口对齐（client_id={client_id}, producer={}, start={aligned}, from_start={from_start}, tail_cap={REPLAY_TAIL_BYTES}）",
            producer.map_or_else(|| "-".to_string(), |p| p.to_string())
        ));
    }
}

/// 单轮 drain 依赖的宿主面（wasm = `WasmHost`，native 单测 = 假实现）
///
/// 抽这一层的唯一目的是让「一轮推进到哪」可**行为**测：M2 那类「早退跳过轮末
/// 回写 → 已送达字节重发」的缺陷用源码文本断言测不出来（旧测试反而把错误行为
/// 钉成了契约）。native 构建里只有测试会实现它。
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
trait DrainPort {
    fn fetch(&self, pty_id: &str, from: u64, max: u32) -> Result<Option<PtyRingFetch>, String>;
    fn send_binary(&self, endpoint_id: &str, client_id: &str, data: &[u8]) -> Result<(), String>;
    fn send_text(&self, endpoint_id: &str, client_id: &str, text: &str) -> Result<(), String>;
    fn log_debug(&self, msg: &str);
    fn log_warn(&self, msg: &str);
}

/// 一轮 drain 的局部推进态（不跨宿主调用持连接表锁）
///
/// **只在成功下发后推进**：调用方拿到它以后必须**无条件**回写连接表——早退也
/// 不豁免。不回写 = 下一轮从旧游标重发已送达字节（客户端重复输出，M2）。
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[derive(Debug, Clone, Copy)]
struct DrainState {
    cursor: u64,
    watermark: Watermark,
    /// 本轮先发带内清屏前缀（订阅首拉置位；下发成功才清）
    clear_pending: bool,
}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
impl DrainState {
    /// 本块（及其重锚帧）已送达 → 推进游标与推送水位
    ///
    /// 截断块的重锚基准 = **块起点**（`next_offset - data.len()`）而不是
    /// `next_offset`：多算一整块会让客户端把从未收到的字节当成已确认。
    fn commit_block(&mut self, block_start: u64, next_offset: u64, truncated: bool) {
        // 带内清屏不推进游标/水位：它是合成字节，不属于环。客户端 ack 里会把这
        // 十几个字节计入本地累计（`acked` 轻微偏大 = 少抑制），方向安全。
        if truncated {
            self.watermark.reanchor(block_start);
        }
        self.cursor = next_offset;
        self.watermark.note_pushed(next_offset);
    }
}

/// 有界 drain 一轮：背压裁决 → 逐次 ring-fetch 直到追平 / 预算用尽 / 环淘汰
/// （truncated → 先发 `ring_resync` 再照发本块驻留数据）
///
/// **只推进 `state`，不碰连接表**：宿主调用全部发生在这一层，调用方在锁内取
/// 快照、锁外驱动、结束后回写（不跨宿主调用持锁，也保证早退不丢进度）。
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
fn drain_round<P: DrainPort>(
    port: &P,
    endpoint_id: &str,
    client_id: &str,
    session_id: &str,
    pty_id: &str,
    state: &mut DrainState,
) -> Result<(), String> {
    let mut fetches = 0;
    loop {
        if fetches >= MAX_FETCHES_PER_CYCLE {
            // 本周期预算用尽：下一帧/tick/通知续拉（不无限占用宿主调用链）
            break;
        }
        // 背压：未确认积压达上沿 → 本轮不拉不推（数据留在宿主环内等 ack 回落）。
        // 每轮重裁而不是只在轮首裁一次：轮内多次 fetch 会推高 `pushed`。
        // 驻留 / 解除只在**状态翻转**那一轮打日志（驻留期每轮都打会刷屏）。
        let was_parked = state.watermark.parked;
        match state.watermark.gate(state.cursor) {
            Gate::Allow => {
                if was_parked {
                    port.log_debug(&format!(
                        "ws terminal: 输出背压解除驻留（client_id={client_id}, session_id={session_id}, unacked={}, low={LOW_WATER_BYTES}）",
                        state.watermark.unacked()
                    ));
                }
            }
            Gate::AllowForced => {
                // 抗死锁强放行：正常背压下不可能发生（ack 会逐格推进），
                // 发生即意味着 base 换算 / 客户端基准归零与插件重锚失配。
                // **必须 warn**（不是 debug）：这是「背压机制本身出错」的唯一信号。
                port.log_warn(&format!(
                    "ws terminal: 背压逃生强制放行（client_id={client_id}, session_id={session_id}, 连续 {PARK_MAX_CYCLES} 轮抑制仍无 ack 回落，base={}——基准换算错位?）",
                    state.watermark.base
                ));
            }
            Gate::Throttle { unacked } => {
                if !was_parked {
                    port.log_debug(&format!(
                        "ws terminal: 输出背压驻留（client_id={client_id}, session_id={session_id}, unacked={unacked}, high={HIGH_WATER_BYTES}）"
                    ));
                }
                break;
            }
        }
        // 带内清屏（P0-3）：与重放字节同序，必须先于首块数据。发送失败就停在
        // 本轮不拉数据（否则旧内容继续叠在新流上），下一轮重发。
        if state.clear_pending {
            if let Err(e) = port.send_binary(endpoint_id, client_id, REPLAY_CLEAR_SEQUENCE) {
                port.log_debug(&format!(
                    "ws terminal: 重放清屏发送失败，本轮不拉数据待重试（client_id={client_id}）: {e}"
                ));
                return Ok(());
            }
            state.clear_pending = false;
        }
        fetches += 1;
        match port.fetch(pty_id, state.cursor, MAX_FETCH_BYTES) {
            Ok(Some(fetched)) => {
                // 本块起点（环绝对偏移）= 客户端即将收到的第一个字节：未截断时
                // 就是请求游标，截断时是环驻留起点（`next_offset - data.len()`）。
                // 重锚基准必须取后者（#10）。
                let block_start = if fetched.truncated {
                    fetched
                        .next_offset
                        .saturating_sub(fetched.data.len() as u64)
                } else {
                    state.cursor
                };
                if fetched.truncated {
                    // 环已淘汰游标之前的字节：显式重锚协议（客户端清屏续拉）。
                    //
                    // **必须先把重锚帧发出去**：客户端的本地计数基准只在重锚时
                    // 归零，发不出去就等于双方基准失配（后续 ack 全是错值）。
                    // 发不出去（邮箱满）时直接结束本轮且不推进任何状态：截断只
                    // 可能发生在本轮第一次 fetch（`min_offset` 单调，游标一旦
                    // ≥ min_offset 就不再截断），所以此刻没有「已成功下发的前缀」
                    // 需要保留，游标停在旧值 → 下轮重新截断 → 重锚帧重发。
                    // 宁可多拉一轮，不可丢了重锚信号。
                    if let Err(e) = port.send_text(
                        endpoint_id,
                        client_id,
                        &ring_resync_payload(state.cursor, block_start).to_string(),
                    ) {
                        port.log_warn(&format!(
                            "ws terminal: ring_resync 发送失败，游标不前进待下轮重试（client_id={client_id}）: {e}"
                        ));
                        return Ok(());
                    }
                    // 环淘汰后的续拉起点同样是任意字节位置：带内清屏与重锚帧
                    // 同序下发，客户端不再靠带外事件清屏（P0-3）。清屏发不出去
                    // 同样不推进（与重锚帧一致：宁可多拉一轮，不可留脏屏）。
                    if !fetched.data.is_empty() {
                        if let Err(e) =
                            port.send_binary(endpoint_id, client_id, REPLAY_CLEAR_SEQUENCE)
                        {
                            port.log_debug(&format!(
                                "ws terminal: 重锚清屏发送失败，游标不前进待下轮重试（client_id={client_id}）: {e}"
                            ));
                            return Ok(());
                        }
                    }
                }
                // 本块取到的 [block_start, next_offset) 是**有效连续字节**：
                // 截断只说明「请求游标之前」有缺口。早前实现此处直接 break
                // 把本块丢掉而游标已跳过 → 每次重锚都留一个客户端无从知晓
                // 的 ≤16 KiB 洞（且落点常在转义序列中段 → 脏屏）。
                //
                // 游标 / 水位**一律在数据下发成功后**才推进（#11）：重锚帧已发、
                // 本块却没发出去时若照旧推进，客户端被告知从 block_start 续拉，
                // 而这段字节永远不会再发 = 转义序列中段的静默洞。
                if !fetched.data.is_empty() {
                    if let Err(e) = port.send_binary(endpoint_id, client_id, &fetched.data) {
                        // 慢客户端/队列满：只停本人（fail-visible debug 留痕），
                        // 不阻塞 PTY 产出与其他连接。本块不 commit → 游标停在块
                        // 起点，下轮重发本块；本轮此前已送达的块照旧回写（否则
                        // 重发 = 重复输出，M2）。
                        port.log_debug(&format!(
                            "ws terminal: send to slow client failed (client_id={client_id}): {e}"
                        ));
                        return Ok(());
                    }
                }
                state.commit_block(block_start, fetched.next_offset, fetched.truncated);
                // 无新数据（fetch 返回空块但未追平）→ 停止本轮，防空转
                if fetched.data.is_empty() {
                    break;
                }
            }
            Ok(None) => break, // 追平（游标 == 产出端）
            Err(e) => {
                let msg = e.to_string();
                // 退出竞态窗口：会话/PTY 已摘除（宿主 `not_found` 固定文案
                // `pty handle not found:` 或属主校验 `not owner:`）。按稳定前缀
                // 分类（不匹配泛化 `not found` 子串——宿主措辞若改，预期中的
                // 退出后竞态会静默重分类为硬 Err 并上抛调用方，session_stopped
                // 尾帧路径整体降级）。宿主错误面是裸串（无 kind/code 可借），
                // 匹配这里锁死的前缀是当前边界下最稳的分类。
                if msg.contains("pty handle not found:") || msg.contains("not owner:") {
                    // 会话/PTY 已摘除（exit 竞态窗口）：drain 到此为止
                    return Ok(());
                }
                return Err(format!("pty ring fetch failed: {msg}"));
            }
        }
    }
    Ok(())
}

/// 对指定连接做一轮有界 drain（wasm 路径：锁内快照 → 锁外一轮 → 无条件回写）
#[cfg(target_arch = "wasm32")]
fn drain_for(endpoint_id: &str, client_id: &str) -> Result<(), String> {
    // 水位在局部副本上推进，轮末整体回写（不跨宿主调用持连接表锁）
    let snapshot = with_conn(client_id, |c| {
        Some((
            c.session_id.clone()?,
            c.pty_id.clone()?,
            c.cursor,
            c.watermark,
            c.replay_clear_pending,
        ))
    })
    .flatten();
    let Some((session_id, pty_id, cursor, watermark, clear_pending)) = snapshot else {
        return Ok(()); // 未订阅 / 无句柄：无事可拉
    };
    let mut state = DrainState {
        cursor,
        watermark,
        clear_pending,
    };
    let result = drain_round(
        &HostDrain,
        endpoint_id,
        client_id,
        &session_id,
        &pty_id,
        &mut state,
    );
    // **无条件回写**（进度、早退、硬错误都不豁免）：已成功下发的块必须落地。
    // 漏写的后果是下一轮从旧游标重发已送达字节 —— 客户端重复输出（M2）。
    with_conn(client_id, |c| {
        c.cursor = state.cursor;
        c.watermark = state.watermark;
        c.replay_clear_pending = state.clear_pending;
    });
    result
}

/// `DrainPort` 的 wasm 生产实现
///
/// 刻意用零宽 newtype 而不是直接 `impl DrainPort for WasmHost`：后者的
/// `log_debug` / `log_warn` 会与 `HostLog` 的同名方法形成 E0034 多候选歧义
/// （本文件其余地方全部用 `WasmHost.log_*` 的方法调用写法）。
#[cfg(target_arch = "wasm32")]
struct HostDrain;

#[cfg(target_arch = "wasm32")]
impl DrainPort for HostDrain {
    fn fetch(&self, pty_id: &str, from: u64, max: u32) -> Result<Option<PtyRingFetch>, String> {
        WasmHost
            .pty_ring_fetch(pty_id, from, max)
            .map_err(|e| e.message)
    }

    fn send_binary(&self, endpoint_id: &str, client_id: &str, data: &[u8]) -> Result<(), String> {
        WasmHost
            .ws_send_binary_to_client(endpoint_id, client_id, data)
            .map_err(|e| format!("ws terminal: send-binary-to-client failed: {}", e.message))
    }

    fn send_text(&self, endpoint_id: &str, client_id: &str, text: &str) -> Result<(), String> {
        send_text(endpoint_id, client_id, text)
    }

    fn log_debug(&self, msg: &str) {
        WasmHost.log_debug(msg);
    }

    fn log_warn(&self, msg: &str) {
        WasmHost.log_warn(msg);
    }
}

/// 宿主限频唤醒驱动：某会话的环有新字节 → 该会话全部 live 订阅连接各拉一轮
///
/// 触发源是宿主 `<owner>::pty:output`（同句柄 ≥50 ms 一条，`host_api/pty_output.rs`）。
/// 此前该通知只唤醒插件**自己的前端**（`output::on_pty_output` → 前端事件），
/// 移动端 WS 路径拿不到 → 空闲期首个字节只能等 1 s 调度 tick。接上之后
/// 「无输入触发的输出」（`sleep 3; echo`、后台构建日志、`tail -f`）的感知延迟
/// 从最坏 1 s 降到 ~50 ms。
#[cfg(target_arch = "wasm32")]
pub fn drain_session(session_id: &str) {
    let targets: Vec<(String, String)> = {
        let table = lock_or_recover(&CONNECTIONS);
        table
            .iter()
            .filter(|c| c.session_id.as_deref() == Some(session_id) && c.mode == TerminalMode::Live)
            .map(|c| (c.endpoint_id.clone(), c.client_id.clone()))
            .collect()
    };
    run_drains(targets, "output notify");
}

/// 调度 tick 兜底 drain：所有 live 模式订阅连接拉一轮新输出
/// （挂既有 1s scheduler tick，输出延迟 ≤ tick 档位）
#[cfg(target_arch = "wasm32")]
pub fn drain_all_on_tick() {
    let targets: Vec<(String, String)> = {
        let table = lock_or_recover(&CONNECTIONS);
        table
            .iter()
            .filter(|c| c.session_id.is_some() && c.mode == TerminalMode::Live)
            .map(|c| (c.endpoint_id.clone(), c.client_id.clone()))
            .collect()
    };
    run_drains(targets, "tick");
}

/// 逐连接跑一轮 drain（单连接失败不中断其他连接）
#[cfg(target_arch = "wasm32")]
fn run_drains(targets: Vec<(String, String)>, trigger: &str) {
    for (endpoint_id, client_id) in targets {
        if let Err(e) = drain_for(&endpoint_id, &client_id) {
            WasmHost.log_warn(&format!(
                "ws terminal {trigger} drain failed (client_id={client_id}): {e}"
            ));
        }
    }
}

/// 水位诊断行快照（`session.output.watermarks` 的 `ws` 段）
///
/// **只列已订阅连接**：未订阅连接没有交付语义，列出来只会让诊断噪声压过真实行。
/// 纯读：不建条目、不改状态。
#[cfg(target_arch = "wasm32")]
pub fn watermark_rows() -> Vec<WsWatermarkRow> {
    let table = lock_or_recover(&CONNECTIONS);
    table
        .iter()
        .filter_map(|c| {
            let session_id = c.session_id.clone()?;
            Some(WsWatermarkRow {
                endpoint_id: c.endpoint_id.clone(),
                client_id: c.client_id.clone(),
                session_id,
                base: c.watermark.base,
                pushed: c.watermark.pushed,
                acked: c.watermark.acked,
                unacked: c.watermark.unacked(),
                parked: c.watermark.parked,
                park_count: c.watermark.park_count,
                unpark_count: c.watermark.unpark_count,
                throttled_cycles: c.watermark.throttled_cycles,
                forced_drains: c.watermark.forced_drains,
            })
        })
        .collect()
}

// ==================== PTY 退出 → 尾帧 + 停止帧 ====================

/// 会话终止（`<owner>::pty:exit` 驱动，lib.rs 在 session::on_pty_exit 前调用，
/// #12B 数据面先行）：尾帧有界循环取净（lib 只读窗口内环仍可读）→ 向该会话
/// 全部订阅连接下发 `session_stopped` 停止帧（tail 在前、停止帧在后）；
/// 订阅置空、游标归零（客户端可重订阅）
#[cfg(target_arch = "wasm32")]
pub fn on_session_terminated(session_id: &str, reason: &str, exit_code: Option<i32>) {
    // 锁内只拷贝状态、锁外做宿主调用（drain_for 同款规矩）：
    // pty_ring_fetch / ws_send_* 是宿主调用，持 CONNECTIONS 锁执行会在
    // 单线程运行时下被宿主重入（send 触发 client-disconnect）卡死整张表
    let mut snapshots: Vec<(String, String, String, String, u64)> = {
        let mut table = lock_or_recover(&CONNECTIONS);
        table
            .iter_mut()
            .filter(|c| c.session_id.as_deref() == Some(session_id))
            .map(|c| {
                let snapshot = (
                    c.endpoint_id.clone(),
                    c.client_id.clone(),
                    c.pty_id.clone().unwrap_or_default(),
                    session_id.to_string(),
                    c.cursor,
                );
                c.session_id = None;
                c.pty_id = None;
                c.cursor = 0;
                c.watermark.reset();
                snapshot
            })
            .collect()
    };
    // 锁外：尾帧**有界循环取净**（#12：lib 侧退出事件先发布后释放环，退出时点
    // 环仍可读；此前的单次 fetch 在 10 MiB 环下必然取不净）。发送失败停本人
    //（break，防同段空转重发）；追平 / 预算用尽 / 句柄不在册（只读窗口外的
    // 回收竞态）退出循环
    for (endpoint_id, client_id, pty_id, sid, cursor) in &mut snapshots {
        if pty_id.is_empty() {
            continue;
        }
        let mut fetches = 0u32;
        loop {
            if fetches >= EXIT_TAIL_MAX_FETCHES {
                WasmHost.log_warn(&format!(
                    "ws terminal: 退出尾帧预算用尽（client_id={client_id}, fetches={fetches}，预算 {EXIT_TAIL_MAX_FETCHES}×{MAX_FETCH_BYTES}B），环内可能仍有未取净输出"
                ));
                break;
            }
            fetches += 1;
            match WasmHost.pty_ring_fetch(pty_id, *cursor, MAX_FETCH_BYTES) {
                Ok(Some(fetched)) => {
                    // 退出路径的**截断必须上报**：慢客户端在退出时点已被
                    // 淘汰过，尾帧就是从环中段开始的；不补 `ring_resync`
                    // 客户端就会把「半截屏 + session_stopped」当成完整
                    // 终态（这是尾帧路径独有的静默缺口——drain 路径有
                    // 截断必重锚，退出路径早前漏了）。
                    let block_start = if fetched.truncated {
                        fetched
                            .next_offset
                            .saturating_sub(fetched.data.len() as u64)
                    } else {
                        *cursor
                    };
                    if fetched.truncated {
                        if let Err(e) = send_text(
                            endpoint_id,
                            client_id,
                            &ring_resync_payload(*cursor, block_start).to_string(),
                        ) {
                            // 重锚帧没发出去：客户端基准未切换，此时裸发尾帧会让后续
                            // ack 全按旧基准解释——放弃本连接尾帧（warn 已留痕）
                            WasmHost.log_warn(&format!(
                                "ws terminal: 退出尾帧 ring_resync 发送失败，跳过尾帧（client_id={client_id}）: {e}"
                            ));
                            break;
                        }
                    }
                    if !fetched.data.is_empty() {
                        if let Err(e) =
                            WasmHost.ws_send_binary_to_client(endpoint_id, client_id, &fetched.data)
                        {
                            // 慢客户端：停本人（已重锚的先告警留痕），不空转重发同段
                            WasmHost.log_warn(&format!(
                                "ws terminal: 退出尾帧下发失败（已重锚但尾帧丢失，客户端终屏为空；client_id={client_id}, bytes={}）: {}",
                                fetched.data.len(),
                                e.message
                            ));
                            break;
                        }
                    }
                    // 游标推进不依赖本块非空：truncated + 空块时游标也必须前进
                    //（否则同段重截断 → 死循环）；送达失败已 break 不会到这里
                    *cursor = fetched.next_offset;
                    if fetched.data.is_empty() {
                        break; // 追平（fetch 返回空块但未报截断）
                    }
                }
                Ok(None) => break, // 追平（游标 == 产出端）
                Err(e) => {
                    // 句柄已摘除（只读窗口外的回收竞态）／会话已清理：
                    // 已取到的部分照发，剩余放弃（debug 留痕）
                    WasmHost.log_debug(&format!(
                        "ws terminal: 退出尾帧 fetch 失败（跳过，client_id={client_id}）: {}",
                        e.message
                    ));
                    break;
                }
            }
        }
    }
    // 锁外：停止帧（tail 在前、停止帧在后）
    for (endpoint_id, client_id, _, sid, _) in snapshots {
        let mut payload = serde_json::json!({
            "type": "session_stopped",
            "sessionId": sid,
            "reason": reason,
        });
        if let Some(code) = exit_code {
            payload["exitCode"] = serde_json::json!(code);
        }
        // 停止帧发不出去 = 客户端永远等不到终态（会一直转圈）——必须留痕
        if let Err(e) = send_text(&endpoint_id, &client_id, &payload.to_string()) {
            WasmHost.log_warn(&format!(
                "ws terminal: session_stopped 帧发送失败（session_id={sid}, client_id={client_id}）: {e}"
            ));
            continue;
        }
        WasmHost.log_info(&format!(
            "ws terminal: session stopped frame sent (session_id={sid}, client_id={client_id}, reason={reason})"
        ));
    }
}

// ==================== 发送工具 ====================

#[cfg(target_arch = "wasm32")]
fn send_text(endpoint_id: &str, client_id: &str, text: &str) -> Result<(), String> {
    WasmHost
        .ws_send_text_to_client(endpoint_id, client_id, text)
        .map_err(|e| format!("ws terminal: send-text-to-client failed: {}", e.message))
}

// ==================== native：wasm 专属路径为空实现 ====================

#[cfg(not(target_arch = "wasm32"))]
pub fn on_client_message(
    _endpoint_id: &str,
    _client_id: &str,
    _kind: &str,
    _payload: &[u8],
) -> anyhow::Result<()> {
    anyhow::bail!("ws terminal unavailable outside wasm runtime")
}

#[cfg(not(target_arch = "wasm32"))]
pub fn on_client_connect(_client_id: &str, _endpoint_id: &str) {}

#[cfg(not(target_arch = "wasm32"))]
pub fn on_client_disconnect(_client_id: &str) {}

#[cfg(not(target_arch = "wasm32"))]
pub fn purge_all() {}

#[cfg(not(target_arch = "wasm32"))]
pub fn drain_all_on_tick() {}

#[cfg(not(target_arch = "wasm32"))]
pub fn drain_session(_session_id: &str) {}

#[cfg(not(target_arch = "wasm32"))]
pub fn watermark_rows() -> Vec<WsWatermarkRow> {
    Vec::new()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn on_session_terminated(_session_id: &str, _reason: &str, _exit_code: Option<i32>) {}

// ==================== Tests ====================

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    // ---------- 测试工具：按花括号配平提取函数体（结构锁用） ----------

    /// 从 `signature` 起按花括号配平提取函数体文本
    ///
    /// 为什么不用「取到下一个 `#[cfg]`」这类切片：函数顺序一变就假红。
    /// 配平提取只认签名与花括号，函数搬家不影响断言。
    fn fn_body(src: &str, signature: &str) -> String {
        let start = src
            .find(signature)
            .unwrap_or_else(|| panic!("source must contain {signature}"));
        let bytes = src.as_bytes();
        let mut depth = 0usize;
        let mut in_str = false;
        let mut i = start;
        while i < bytes.len() {
            match bytes[i] {
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        return src[start..=i].to_string();
                    }
                }
                // 跳过字符串字面量里的花括号（错误文案里带 `{client_id}`）
                b'"' if !in_str => in_str = true,
                b'"' if in_str => in_str = false,
                _ => {}
            }
            i += 1;
        }
        panic!("unbalanced braces after {signature}");
    }

    fn source() -> String {
        std::fs::read_to_string(format!("{}/src/ws_terminal.rs", env!("CARGO_MANIFEST_DIR")))
            .expect("read ws_terminal.rs")
    }

    // ==================== 交付水位（背压状态机） ====================

    /// W1 ack 换算：客户端回发的是**本地累计字节**，`acked = base + ack_local`
    #[test]
    fn ack_local_offset_is_translated_through_base() {
        let mut wm = Watermark::default();
        wm.note_pushed(10_000);
        wm.note_acked_local(4_000);
        assert_eq!(wm.acked, 4_000, "base=0 时换算是恒等映射");
        assert_eq!(wm.unacked(), 6_000);
    }

    /// W2 水位单调：乱序 / 重放的旧 ack 不让已确认水位回退
    #[test]
    fn acked_watermark_is_monotonic() {
        let mut wm = Watermark::default();
        wm.note_pushed(1_000);
        wm.note_acked_local(800);
        wm.note_acked_local(200); // 重放的旧 ack：忽略
        wm.note_pushed(500); // 推送水位同样单调
        assert_eq!((wm.pushed, wm.acked, wm.unacked()), (1_000, 800, 200));
    }

    /// W3 重锚换基准：`ring_resync` 后客户端本地计数归零，ack 必须按新 base 解释
    ///
    /// 反例（不换算的后果）：重锚到 100_000 后客户端回发 4_000，若直接当绝对
    /// 偏移读，已确认水位会比真实进度小 96_000 → 永久误判为「未确认巨大」。
    #[test]
    fn reanchor_moves_ack_base_and_clears_parked() {
        let mut wm = Watermark::default();
        wm.note_pushed(200_000);
        wm.note_acked_local(4_000);
        wm.gate(200_000); // 未确认远超上沿 → 驻留
        assert!(wm.parked, "前置条件：已驻留");

        wm.reanchor(100_000);
        assert_eq!(wm.base, 100_000);
        assert!(!wm.parked, "重锚是客户端唯一的自愈动作，必须同时解除驻留");
        // 客户端从新基准起算：本地 4_000 = 绝对 104_000
        wm.note_acked_local(4_000);
        assert_eq!(wm.acked, 104_000);
        assert_eq!(wm.unacked(), 96_000, "已推送 200_000 - 已确认 104_000");
    }

    /// W11 重锚基准 = 块起点：重锚后必须立即 Allow，且不得累积 forced_drains
    ///
    /// 反例（#10 实测缺陷）：只换 `base` 不抬 `acked` → 重锚后 `pushed - acked`
    /// 仍在高水位，下一轮立刻再次驻留；数据只能靠每 `PARK_MAX_CYCLES` 轮一次的
    /// 逃生阀推进，且每次截断都打一条误导性的「基准换算错位」告警。
    #[test]
    fn reanchor_at_block_start_keeps_gate_open_and_forced_drains_clean() {
        let mut wm = Watermark::default();
        // 截断前：已推到 1 MiB，客户端只确认了 4 KiB（高水位驻留）
        wm.note_pushed(1_048_576);
        wm.note_acked_local(4 * 1024);
        assert!(matches!(wm.gate(900_000), Gate::Throttle { .. }));
        assert!(wm.parked, "前置条件：已驻留");

        // 环淘汰：重锚到本块起点（1 MiB），客户端本地计数归零
        wm.reanchor(1_048_576);
        assert_eq!(wm.base, 1_048_576);
        assert_eq!(
            wm.acked, 1_048_576,
            "块起点之前的字节已被淘汰、永远不可恢复，视同已确认"
        );
        assert_eq!(wm.unacked(), 0);

        // 重锚后每一轮都必须正常放行（不得依赖逃生阀）
        for _ in 0..=(PARK_MAX_CYCLES + 1) {
            assert_eq!(wm.gate(1_048_576), Gate::Allow);
        }
        assert!(!wm.parked);
        assert_eq!(wm.forced_drains, 0, "重锚后不得产生假驻留 / 误报告警");
    }

    /// W4 全新订阅归零：旧订阅的驻留态不得遗留给新订阅（否则新环永久静默）
    #[test]
    fn reset_clears_all_state_for_a_fresh_subscription() {
        let mut wm = Watermark::default();
        wm.note_pushed(500_000);
        wm.note_acked_local(0);
        wm.gate(500_000);
        assert!(wm.parked, "前置条件：旧订阅已驻留");

        wm.reset();
        assert_eq!(wm, Watermark::default());
        assert_eq!(
            wm.gate(0),
            Gate::Allow,
            "会话重启后环偏移从 0 起，旧水位会把新环误判为「已推送远超已确认」"
        );
    }

    /// W4 背压生效：未确认积压达上沿 → 抑制本轮 drain
    #[test]
    fn gate_throttles_when_unacked_reaches_high_water() {
        let mut wm = Watermark::default();
        wm.note_pushed(HIGH_WATER_BYTES);
        assert_eq!(
            wm.gate(HIGH_WATER_BYTES),
            Gate::Throttle {
                unacked: HIGH_WATER_BYTES
            }
        );
        assert!(wm.parked);
        assert_eq!(wm.park_count, 1);
        assert_eq!(wm.throttled_cycles, 1);
    }

    /// W6 驻留计数只在翻转时累计：驻留期 N 轮抑制 → parkCount 仍为 1
    #[test]
    fn park_count_only_counts_state_flips() {
        let mut wm = Watermark::default();
        wm.note_pushed(HIGH_WATER_BYTES);
        for _ in 0..3 {
            assert!(matches!(wm.gate(HIGH_WATER_BYTES), Gate::Throttle { .. }));
        }
        assert_eq!(wm.park_count, 1, "一次驻留不得被数成 3 次震荡");
        assert_eq!(wm.throttled_cycles, 3, "抑制轮数照实累计");
    }

    /// W7 迟滞 + ack 推进 → 解除驻留（消费驱动的恢复）
    #[test]
    fn ack_advance_unparks() {
        let mut wm = Watermark::default();
        wm.note_pushed(HIGH_WATER_BYTES);
        wm.gate(HIGH_WATER_BYTES);
        assert!(wm.parked);

        // 客户端确认到下沿以下（未确认 = 32 KiB < LOW）
        wm.note_acked_local(HIGH_WATER_BYTES - 32 * 1024);
        assert_eq!(wm.unacked(), 32 * 1024);
        assert_eq!(wm.gate(HIGH_WATER_BYTES), Gate::Allow);
        assert!(!wm.parked);
        assert_eq!(wm.unpark_count, 1);
    }

    /// W8 迟滞带内不解除：驻留中未确认落在 [LOW, HIGH) 仍抑制（防震荡）
    ///
    /// 游标取客户端真实位置（= 已推送端）：若传 0 就会命中「游标落后于 acked
    /// 一律放行」那条规则，测不到迟滞带。
    #[test]
    fn hysteresis_band_keeps_parked() {
        let mut wm = Watermark::default();
        wm.note_pushed(HIGH_WATER_BYTES);
        wm.gate(HIGH_WATER_BYTES);
        wm.note_acked_local(HIGH_WATER_BYTES - LOW_WATER_BYTES); // 未确认 = LOW
        assert_eq!(wm.unacked(), LOW_WATER_BYTES);
        assert!(
            matches!(wm.gate(HIGH_WATER_BYTES), Gate::Throttle { .. }),
            "未确认恰在下沿 = 仍在带内，不得反复进出驻留"
        );
        assert!(wm.parked, "带内保持驻留");
    }

    /// W9 重锚 / 游标回退不可抑制（死锁保险）：`from_offset < acked` 一律放行
    ///
    /// 反例：若游标落后于已确认水位也被抑制，客户端永远拿不到数据 → 永远不
    /// ack → 永远解不开驻留（自锁）。
    #[test]
    fn cursor_behind_acked_is_always_allowed() {
        let mut wm = Watermark::default();
        wm.note_pushed(HIGH_WATER_BYTES * 4);
        wm.note_acked_local(4_000);
        wm.gate(HIGH_WATER_BYTES * 4);
        assert!(wm.parked, "前置条件：已驻留");
        assert_eq!(wm.gate(0), Gate::Allow, "游标落后于已确认水位时必须放行");
        assert!(!wm.parked);
    }

    /// W10 抗死锁逃生：连续抑制超上限 → 强制放行；且**周期性**重复（前进性）
    ///
    /// 背压机制的失败模式必须是「多发」而不是「不发」：基准换算错位 / 客户端
    /// ack 停滞都不允许把链路锁成永久静默。
    #[test]
    fn forced_drain_escape_hatch_preserves_forward_progress() {
        let mut wm = Watermark::default();
        wm.note_pushed(HIGH_WATER_BYTES * 4);
        // 客户端永不 ack（ack 停滞）：连续抑制
        for _ in 0..PARK_MAX_CYCLES {
            assert!(matches!(wm.gate(0), Gate::Throttle { .. }));
        }
        assert_eq!(wm.forced_drains, 0, "上限内不得提前逃生");
        assert_eq!(
            wm.gate(0),
            Gate::AllowForced,
            "连续 {PARK_MAX_CYCLES} 轮抑制后必须强制放行一轮（三态独立可观测）"
        );
        assert_eq!(wm.forced_drains, 1);
        // 逃生**不解除驻留**：抑制要延续到 ack 真的回落为止（否则会把「一次
        // 驻留」数成多次，且掩盖「这是强放行不是 ack 驱动的恢复」）
        assert!(wm.parked, "强放行只破例一轮，驻留态延续");
        assert_eq!(wm.park_count, 1, "一次驻留不得因逃生被数成多次");
        assert_eq!(wm.unpark_count, 0, "强放行不是 ack 驱动的解除驻留");
        // 前进性：再抑制满一轮又强制放行（不是「只救一次」）
        for _ in 0..PARK_MAX_CYCLES {
            assert!(matches!(wm.gate(0), Gate::Throttle { .. }));
        }
        assert_eq!(wm.gate(0), Gate::AllowForced);
        assert_eq!(wm.forced_drains, 2);
        assert_eq!(wm.park_count, 1);
    }

    /// W10b 逃生之后 ack 真的推进 → 回到正常放行（强放行不是永久态）
    #[test]
    fn ack_after_forced_drain_resumes_normal_release() {
        let mut wm = Watermark::default();
        wm.note_pushed(HIGH_WATER_BYTES * 4);
        for _ in 0..=PARK_MAX_CYCLES {
            let _ = wm.gate(0);
        }
        assert!(
            wm.parked && wm.forced_drains >= 1,
            "前置条件：已强放行且仍驻留"
        );

        // 客户端终于追上来（未确认降到下沿以下）
        wm.note_acked_local(HIGH_WATER_BYTES * 4 - LOW_WATER_BYTES / 2);
        assert_eq!(wm.gate(HIGH_WATER_BYTES * 4), Gate::Allow);
        assert!(!wm.parked, "ack 推进后应真正解除驻留");
        assert_eq!(wm.unpark_count, 1);
    }

    // ==================== 重锚控制帧 ====================

    /// P1 重锚帧形状：`type` / `offset` 与移动端解析器逐字一致（老端忽略新增字段）
    #[test]
    fn ring_resync_payload_shape_is_client_compatible() {
        let payload = ring_resync_payload(1_000, 20_000);
        assert_eq!(payload["type"], "ring_resync");
        assert_eq!(payload["offset"], 20_000, "新基准 = 客户端重锚点");
        assert_eq!(
            payload["gapFrom"], 1_000,
            "缺口起点：重锚后 offset 与本地计数不同源，缺口范围靠它才可查"
        );
    }

    // ==================== drain 一轮（行为级：脚本化宿主面） ====================

    /// 脚本化宿主：一个内存环 + 可注入的发送 / 拉取失败
    ///
    /// 用真环而不是「块队列」：跨轮重复投递是 M2 的缺陷形态（第二轮从旧游标
    /// 重拉），只有按 `from_offset` 读同一份字节才能观察到「重复输出」。
    struct ScriptedDrain {
        ring: Vec<u8>,
        /// 环淘汰起点（`from_offset < min_offset` → truncated）
        min_offset: u64,
        fetch_offsets: RefCell<Vec<u64>>,
        binary: RefCell<Vec<Vec<u8>>>,
        text: RefCell<Vec<String>>,
        /// 交付事件序（`text:...` / `binary:<len>`），用于断言帧序
        events: RefCell<Vec<String>>,
        sends: std::cell::Cell<usize>,
        fetches: std::cell::Cell<usize>,
        /// 第 N 次二进制发送（1-based）失败
        fail_send_at: std::cell::Cell<Option<usize>>,
        /// 第 N 次 fetch（1-based）硬失败
        fail_fetch_at: std::cell::Cell<Option<usize>>,
        fail_text: std::cell::Cell<bool>,
        logs: RefCell<Vec<String>>,
    }

    impl Default for ScriptedDrain {
        fn default() -> Self {
            Self {
                ring: Vec::new(),
                min_offset: 0,
                fetch_offsets: RefCell::new(Vec::new()),
                binary: RefCell::new(Vec::new()),
                text: RefCell::new(Vec::new()),
                events: RefCell::new(Vec::new()),
                sends: std::cell::Cell::new(0),
                fetches: std::cell::Cell::new(0),
                fail_send_at: std::cell::Cell::new(None),
                fail_fetch_at: std::cell::Cell::new(None),
                fail_text: std::cell::Cell::new(false),
                logs: RefCell::new(Vec::new()),
            }
        }
    }

    impl ScriptedDrain {
        fn with_ring(len: usize) -> Self {
            Self {
                ring: (0..len).map(|i| (i % 251) as u8).collect(),
                ..Default::default()
            }
        }

        /// 客户端实际收到的字节（跨轮拼接）
        fn delivered(&self) -> Vec<u8> {
            self.binary.borrow().concat()
        }
    }

    impl DrainPort for ScriptedDrain {
        fn fetch(&self, _pty: &str, from: u64, max: u32) -> Result<Option<PtyRingFetch>, String> {
            let n = self.fetches.get() + 1;
            self.fetches.set(n);
            self.fetch_offsets.borrow_mut().push(from);
            if self.fail_fetch_at.get() == Some(n) {
                return Err("pty ring fetch exploded".to_string());
            }
            let producer = self.ring.len() as u64;
            if from >= producer {
                return Ok(None);
            }
            let start = from.max(self.min_offset);
            let end = (start + u64::from(max)).min(producer);
            Ok(Some(PtyRingFetch {
                data: self.ring[start as usize..end as usize].to_vec(),
                next_offset: end,
                truncated: from < start,
            }))
        }

        fn send_binary(&self, _endpoint: &str, _client: &str, data: &[u8]) -> Result<(), String> {
            let n = self.sends.get() + 1;
            self.sends.set(n);
            if self.fail_send_at.get() == Some(n) {
                return Err("mailbox full".to_string());
            }
            self.binary.borrow_mut().push(data.to_vec());
            self.events
                .borrow_mut()
                .push(format!("binary:{}", data.len()));
            Ok(())
        }

        fn send_text(&self, _endpoint: &str, _client: &str, text: &str) -> Result<(), String> {
            if self.fail_text.get() {
                return Err("mailbox full".to_string());
            }
            self.text.borrow_mut().push(text.to_string());
            self.events.borrow_mut().push(format!("text:{text}"));
            Ok(())
        }

        fn log_debug(&self, msg: &str) {
            self.logs.borrow_mut().push(format!("debug: {msg}"));
        }

        fn log_warn(&self, msg: &str) {
            self.logs.borrow_mut().push(format!("warn: {msg}"));
        }
    }

    fn fresh_state() -> DrainState {
        DrainState {
            cursor: 0,
            watermark: Watermark::default(),
            // 重放路径才打开；drain_round 单测默认不发清屏前缀（保持帧序断言简单）
            clear_pending: false,
        }
    }

    /// 带内清屏（P0-3）：开启后第一帧必须是清屏前缀，且只发一次
    ///
    /// 清屏与重放字节同一条 WS 流，顺序由帧序保证——这是替代「带外事件 +
    /// terminal.clear()」的唯一可靠顺序。
    #[test]
    fn replay_clear_prefix_is_sent_once_before_data() {
        let port = ScriptedDrain::with_ring(1024);
        let mut state = fresh_state();
        state.clear_pending = true;

        run_round(&port, &mut state).expect("首轮成功");
        assert_eq!(
            port.binary.borrow()[0],
            REPLAY_CLEAR_SEQUENCE,
            "首帧必须是清屏前缀（旧内容 → 清屏 → 重放）"
        );
        assert_eq!(
            port.binary.borrow().len(),
            2,
            "清屏 + 一块数据；清屏不得重复"
        );
        assert!(!state.clear_pending, "发送成功后必须落地（已在轮末回写）");
        assert_eq!(
            port.delivered(),
            [REPLAY_CLEAR_SEQUENCE, &port.ring[..]].concat(),
            "清屏是合成字节，不得扰动环字节拼接"
        );
        assert_eq!(state.cursor, 1024, "游标只按环字节推进");

        // 第二轮不再重发清屏
        let mut state = state;
        run_round(&port, &mut state).expect("追平轮");
        assert_eq!(port.binary.borrow().len(), 2);
    }

    /// 重放清屏发送失败：本轮不拉数据、保持 pending 待重试（不可丢清屏）
    #[test]
    fn replay_clear_send_failure_keeps_pending_and_sends_no_data() {
        let port = ScriptedDrain::with_ring(1024);
        port.fail_send_at.set(Some(1));
        let mut state = fresh_state();
        state.clear_pending = true;

        run_round(&port, &mut state).expect("慢客户端不是硬错误");
        assert_eq!(state.cursor, 0, "没有数据下发时游标不得推进");
        assert!(state.clear_pending, "清屏未送达 → 下轮重发");
        assert_eq!(port.fetch_offsets.borrow().len(), 0, "清屏失败就不该拉数据");

        port.fail_send_at.set(None);
        run_round(&port, &mut state).expect("重试成功");
        assert_eq!(port.binary.borrow()[0], REPLAY_CLEAR_SEQUENCE);
        assert_eq!(state.cursor, 1024);
    }

    fn run_round(port: &ScriptedDrain, state: &mut DrainState) -> Result<(), String> {
        drain_round(port, "ep-1", "client-1", "session-1", "pty-1", state)
    }

    /// M2 回归（**行为级**）：第 1 块送达、第 2 块发送失败 → 本轮推进态必须停在
    /// 第 1 块末尾；下一轮只补发第 2 块。
    ///
    /// 缺陷形态（旧实现）：慢客户端分支 `return Ok(())` 跳过轮末回写 → 连接表
    /// 游标仍是 0 → 下一轮把第 1 块重发一遍，客户端看到重复输出（单轮上限
    /// 7 × 16 KiB，反复失败持续累积）。旧测试只断言源码里有 `return`，反而把
    /// 这个错误行为钉成了契约。
    #[test]
    fn delivered_prefix_is_kept_when_later_block_send_fails() {
        let port = ScriptedDrain::with_ring(32_768);
        port.fail_send_at.set(Some(2)); // 第 2 次二进制发送失败
        let mut state = fresh_state();

        run_round(&port, &mut state).expect("慢客户端不是硬错误");
        assert_eq!(
            state.cursor, 16_384,
            "已成功下发的第 1 块必须留在推进态里（否则下一轮重发 = 重复输出）"
        );
        assert_eq!(port.binary.borrow().len(), 1);

        run_round(&port, &mut state).expect("续拉成功");
        assert_eq!(
            port.fetch_offsets.borrow()[..3],
            [0, 16_384, 16_384],
            "第二轮必须从第 1 块末尾续拉（第三拉 = 16 384，不是 0）"
        );
        assert_eq!(state.cursor, 32_768);
        assert_eq!(
            port.delivered(),
            port.ring,
            "跨轮投递必须是环字节的原样拼接：重复 = 缺陷，缺失 = 字节洞"
        );
    }

    /// M2 同族（硬错误）：fetch 中途硬失败不豁免回写——已下发的前缀照样落地
    #[test]
    fn hard_fetch_error_still_keeps_delivered_prefix() {
        let port = ScriptedDrain::with_ring(32_768);
        port.fail_fetch_at.set(Some(2));
        let mut state = fresh_state();

        let err = run_round(&port, &mut state).expect_err("fetch 硬失败必须上抛");
        assert!(err.contains("pty ring fetch failed"), "{err}");
        assert_eq!(state.cursor, 16_384, "错误上抛不等于丢弃已送达进度");
        assert_eq!(port.delivered().len(), 16_384);
    }

    /// 环淘汰：先发重锚帧（offset = **块起点**）再发本块数据；推进基准 = 块起点
    ///
    /// 旧实现把游标跳到 `next_offset` 后直接 break，本块驻留字节从未下发 →
    /// 每次重锚留一个客户端无从知晓的 ≤16 KiB 洞。
    #[test]
    fn truncated_block_sends_reanchor_frame_first_then_its_bytes() {
        let mut port = ScriptedDrain::with_ring(5_000);
        port.min_offset = 4_900;
        let mut state = fresh_state();

        run_round(&port, &mut state).expect("重锚轮成功");

        assert_eq!(
            port.events.borrow().len(),
            3,
            "一轮 = 重锚帧 + 带内清屏 + 一块数据：{:?}",
            port.events.borrow()
        );
        assert_eq!(
            port.binary.borrow()[0],
            REPLAY_CLEAR_SEQUENCE,
            "重锚后的续拉起点是任意字节位置：必须先清屏再续画"
        );
        let resync: serde_json::Value =
            serde_json::from_str(&port.text.borrow()[0]).expect("重锚帧是 JSON");
        assert_eq!(resync["type"], "ring_resync");
        assert_eq!(
            resync["offset"], 4_900,
            "重锚基准必须是块起点（next_offset 会把整块多算进已确认窗口）"
        );
        assert_eq!(resync["gapFrom"], 0, "缺口起点 = 被淘汰前的请求游标");
        assert_eq!(
            port.delivered(),
            [REPLAY_CLEAR_SEQUENCE, &port.ring[4_900..]].concat(),
            "盒内驻留字节是有效连续字节，必须随重锚帧之后下发（不得跳过）"
        );
        assert_eq!(state.cursor, 5_000);
        assert_eq!(state.watermark.base, 4_900, "基准 = 客户端收到的第一个字节");
    }

    /// 重锚帧发不出去：本轮不推进任何状态（游标停在旧值 → 下轮重新截断 →
    /// 重锚帧重发）。宁可多拉一轮，不可丢了重锚信号。
    #[test]
    fn reanchor_frame_failure_does_not_advance_or_deliver() {
        let mut port = ScriptedDrain::with_ring(5_000);
        port.min_offset = 4_900;
        port.fail_text.set(true);
        let mut state = fresh_state();

        run_round(&port, &mut state).expect("邮箱满不是硬错误");
        assert_eq!(state.cursor, 0);
        assert_eq!(state.watermark, Watermark::default());
        assert!(port.delivered().is_empty(), "重锚帧没送达时不得下发数据");
        assert!(
            port.logs
                .borrow()
                .iter()
                .any(|l| l.contains("ring_resync 发送失败")),
            "失败必须留痕（fail-visible）"
        );
    }

    /// #11 回归（**行为级**）：截断块的重锚帧与清屏已送达、块数据却发不出去 →
    /// 基准与游标都不得推进。
    ///
    /// 反例：重锚帧已让客户端清屏并把基准切到新位置，若照旧推进游标，
    /// `[旧游标, next_offset)` 永远不会再发送——转义序列中段的静默洞 + 脏屏。
    #[test]
    fn truncated_block_send_failure_rolls_back_reanchor() {
        let mut port = ScriptedDrain::with_ring(5_000);
        port.min_offset = 4_900;
        // 第 1 次二进制 = 重锚清屏，第 2 次 = 块数据（让块数据失败）
        port.fail_send_at.set(Some(2));
        let mut state = fresh_state();

        run_round(&port, &mut state).expect("慢客户端不是硬错误");
        assert_eq!(state.cursor, 0, "块数据没送达时游标不得推进");
        assert_eq!(state.watermark.base, 0, "基准不得先于块数据切换");
        assert_eq!(state.watermark.acked, 0);
        assert_eq!(port.delivered(), REPLAY_CLEAR_SEQUENCE, "只送达了清屏前缀");

        // 下一轮恢复：重锚帧重发 + 驻留字节补发（与客户端基准一致）
        port.fail_send_at.set(None);
        run_round(&port, &mut state).expect("重试成功");
        assert_eq!(state.cursor, 5_000);
        assert_eq!(
            port.delivered(),
            [
                REPLAY_CLEAR_SEQUENCE,
                REPLAY_CLEAR_SEQUENCE,
                &port.ring[4_900..]
            ]
            .concat(),
            "重锚帧重试会再清一次（多清安全，不可漏清）"
        );
        assert_eq!(port.text.borrow().len(), 2, "重锚帧按重试语义重发");
    }

    /// S4 背压接线：ack 真参与记账 + 三个 drain 触发源齐备
    #[test]
    fn ack_advances_watermark_instead_of_being_discarded() {
        let body = fn_body(&source(), "fn handle_text_frame(");
        assert!(
            body.contains("conn.watermark.note_acked_local(offset)"),
            "ack offset 必须推进已确认水位（背压记账），不得再丢弃"
        );
        assert!(
            !body.contains("let _offset ="),
            "旧的「解析后丢弃 ack offset」写法不得复活"
        );
        // 三个重锚/触发点
        assert!(
            body.contains("conn.watermark.reset()"),
            "subscribe 必须归零水位"
        );
        assert!(
            body.contains("conn.watermark.reanchor(offset)"),
            "resync 帧必须换基准"
        );
    }

    /// S5 宿主限频唤醒必须驱动 WS drain（否则移动端空闲期只能等 1s tick）
    #[test]
    fn lib_routes_output_notify_to_ws_drain() {
        let src = std::fs::read_to_string(format!("{}/src/lib.rs", env!("CARGO_MANIFEST_DIR")))
            .expect("read lib.rs");
        let route = fn_body(&src, "fn on_message(");
        assert!(
            route.contains("output::on_pty_output(&msg.payload)"),
            "限频唤醒必须仍转成前端事件"
        );
        assert!(
            route.contains("ws_terminal::drain_session("),
            "同一份限频唤醒必须驱动 WS 连接 drain（实测延迟档：空闲后首个字节最坏 1s）"
        );
    }

    /// S6 会话 PTY 必须声明环容量（省略 → 退回宿主默认 256 KiB）
    #[test]
    fn spawn_declares_session_ring_bytes() {
        let src = std::fs::read_to_string(format!("{}/src/launch.rs", env!("CARGO_MANIFEST_DIR")))
            .expect("read launch.rs");
        let body = fn_body(&src, "pub fn spawn_session(");
        assert!(
            body.contains(".ring_bytes(SESSION_PTY_RING_BYTES)"),
            "spawn 必须声明环容量（环是拉取模型下唯一有界缓冲，省略 = 256 KiB 浅环）"
        );
        // 声明值不得小于背压窗口的两倍（否则抑制无意义）——运行时复核编译期断言
        assert!(
            crate::launch::SESSION_PTY_RING_BYTES >= HIGH_WATER_BYTES * 2,
            "背压窗口必须 ≤ 环容量 / 2"
        );
    }

    // ==================== 既有契约（保持） ====================

    fn frame(r#type: &str) -> serde_json::Value {
        serde_json::json!({ "type": r#type })
    }

    /// 文本帧解析：subscribe 缺 sessionId / 未知类型 / 非法 JSON → 显性错误
    #[test]
    fn text_frame_parsing_rejects_bad_shapes() {
        // handle_text_frame 是 wasm 专用（走 WasmHost）；native 侧解析器
        // TerminalFrame 与词表分支由 serde 形状锁覆盖：
        let parsed: Result<TerminalFrame, _> = serde_json::from_value(frame("subscribe"));
        assert!(parsed.is_ok(), "subscribe 帧形状可解析");
        let parsed: Result<TerminalFrame, _> =
            serde_json::from_value(serde_json::json!({"type": "ack"}));
        assert!(parsed.is_ok());
        let parsed: Result<TerminalFrame, _> = serde_json::from_value(serde_json::json!({}));
        assert!(parsed.is_err(), "缺 type 字段拒绝");
    }

    /// 模式缺省 live / 显式 poll（帧解析形状锁）
    #[test]
    fn mode_defaults_to_live() {
        let parsed: TerminalFrame = serde_json::from_value(serde_json::json!({
            "type": "subscribe", "sessionId": "s1"
        }))
        .unwrap();
        assert!(parsed.mode.is_none(), "缺省无 mode 字段");
        let parsed: TerminalFrame = serde_json::from_value(serde_json::json!({
            "type": "subscribe", "sessionId": "s1", "mode": "poll"
        }))
        .unwrap();
        assert_eq!(parsed.mode.as_deref(), Some("poll"));
    }

    /// 错误帧必须带机器可读 `code`（跨端行为不得绑在中文文案上）
    ///
    /// 反例（S5）：移动端靠 `message.contains("会话不存在")` 分类——桌面一改
    /// 文案就静默退化成 `Other`，strikes 永远到不了上限，终端永久「重连中」。
    #[test]
    fn error_frame_carries_machine_readable_code() {
        let session_missing =
            TerminalError::new(ERR_CODE_SESSION_MISSING, "会话不存在：s-1".to_string());
        let frame: serde_json::Value =
            serde_json::from_str(&error_frame_json(&session_missing)).expect("error 帧是 JSON");
        assert_eq!(frame["type"], "error");
        assert_eq!(frame["code"], "session_missing");
        assert_eq!(frame["message"], "会话不存在：s-1");

        // `?` 传播的裸 String（宿主 / 发送失败）一律归到 other，不得误报会话缺失
        let other: TerminalError = "host pty write failed: boom".to_string().into();
        let frame: serde_json::Value =
            serde_json::from_str(&error_frame_json(&other)).expect("error 帧是 JSON");
        assert_eq!(frame["code"], ERR_CODE_OTHER);
    }

    /// 结构锁一：终端协议生产路径**不经宿主会话/终端业务类型**——本文件实现段
    /// 不得出现 `Message::` / `SyncEvent::` / `SessionControlAction` / `hostBroadcastSessionId`
    #[test]
    fn ws_terminal_has_no_host_business_types() {
        let root = env!("CARGO_MANIFEST_DIR");
        let src = std::fs::read_to_string(format!("{root}/src/ws_terminal.rs"))
            .expect("read ws_terminal.rs");
        let implementation = src.split("#[cfg(test)]").next().unwrap_or(&src);
        let mut violations: Vec<String> = Vec::new();
        for (idx, raw) in implementation.lines().enumerate() {
            let line = raw.trim_start();
            if line.starts_with("//") || line.starts_with("///") || line.starts_with("//!") {
                continue;
            }
            for marker in [
                "Message::",
                "SyncEvent::",
                "SessionControlAction",
                "hostBroadcastSessionId",
                "WatchMode",
                "SessionStopped",
            ] {
                if line.contains(marker) {
                    violations.push(format!("{}:{}: {}", "ws_terminal.rs", idx + 1, line.trim()));
                }
            }
        }
        assert!(
            violations.is_empty(),
            "ws_terminal 实现段不得出现宿主业务类型（票 04）：\n{}",
            violations.join("\n")
        );
    }

    // ==================== 重放窗口（issue #1 F3/F6） ====================

    /// F6：重放窗口裁到环尾部 1 MiB；不足上限时从头回放
    #[test]
    fn replay_tail_start_caps_window_and_keeps_short_history() {
        assert_eq!(replay_tail_start(10 * 1024 * 1024), 9 * 1024 * 1024);
        assert_eq!(replay_tail_start(REPLAY_TAIL_BYTES), 0);
        assert_eq!(replay_tail_start(1234), 0, "短历史必须从头回放，不得裁空");
        assert_eq!(replay_tail_start(0), 0);
    }

    /// F3：起点优先对齐行首（顶部不留半行）
    #[test]
    fn replay_align_skip_prefers_line_start() {
        // 从行中段开始：跳过到下一个换行之后
        assert_eq!(replay_align_skip(b"alf-line\r\nnext"), 10);
        // 块尾刚好是换行：整块跳过（下一块本就从行首起）
        assert_eq!(replay_align_skip(b"tail\n"), 5);
        // 空块：不动
        assert_eq!(replay_align_skip(b""), 0);
    }

    /// F3：无换行时退到 ESC 边界（进度条 / alt-screen 重绘常见）
    #[test]
    fn replay_align_skip_falls_back_to_escape_boundary() {
        assert_eq!(
            replay_align_skip(b"35mred\x1b[0m"),
            6,
            "首个 ESC 之前的前缀应当丢弃"
        );
        assert_eq!(replay_align_skip(b"abc\x1b[2J"), 3);
    }

    /// F3：纯文本退到 UTF-8 字符边界（不从中文字节中段开始）
    #[test]
    fn replay_align_skip_falls_back_to_utf8_boundary() {
        // "中" = E4 B8 AD；从第二个续字节起 → 跳过 1 个续字节
        assert_eq!(replay_align_skip(&[0xB8, 0xAD, b'a']), 2);
        // 完整字符开头：不动
        assert_eq!(replay_align_skip("中文".as_bytes()), 0);
    }

    /// 结构锁：订阅后首轮 drain 前必须做窗口准备，且宿主 fetch 不在连接锁内
    #[test]
    fn subscribe_prepares_replay_window_before_first_drain() {
        let src = source();
        assert!(
            src.contains("conn.replay_pending = true"),
            "全新订阅必须标记待准备（否则重放仍从环起点整段灌入）"
        );

        let on_message = fn_body(&src, "pub fn on_client_message(");
        let prepare = on_message
            .find("prepare_replay(client_id)")
            .expect("首拉准备调用");
        let drain = on_message.find("drain_for(").expect("drain 调用");
        assert!(prepare < drain, "窗口准备必须先于首轮 drain");

        let body = fn_body(&src, "fn prepare_replay(");
        let fetch = body.find("pty_ring_fetch(").expect("生产端水位探测");
        let reanchor = body
            .find("watermark.reanchor(aligned)")
            .expect("对齐后重锚");
        assert!(fetch < reanchor, "必须先取到块起点再重锚");
        assert!(
            body.contains("replay_tail_start(producer)"),
            "裁剪窗口必须取尾部窗口起点"
        );
        assert!(
            body.contains("replay_align_skip(&f.data)"),
            "起点必须做边界对齐"
        );
        assert!(
            body.contains("if from_start"),
            "agent/TUI 会话必须走「从环起点整段回放」分支（P0-2）"
        );
        assert!(
            src.contains("conn.replay_from_start = record.agent_id.is_some()"),
            "订阅时必须按 agent 归属判定是否差分 TUI"
        );
        assert!(
            src.contains("conn.replay_clear_pending = true"),
            "订阅首拉必须带内清屏（P0-3）"
        );
    }
}
