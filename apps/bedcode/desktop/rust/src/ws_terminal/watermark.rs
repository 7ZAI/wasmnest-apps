//! `ws_terminal` 的 watermark 职责。
//!
//! 子模块只经 `super`（mod.rs 汇总面）取同目录实现，不直接引用兄弟文件。

#[cfg(target_arch = "wasm32")]
use super::{send_text, with_conn};
use crate::output::{decide_pull_gate, PullGate, HIGH_WATER_BYTES, LOW_WATER_BYTES};
#[cfg(target_arch = "wasm32")]
use crate::lock::lock_or_recover;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostEvents, HostLog, HostPty, HostWebsocket};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 单次 ring-fetch 上限（对齐宿主 `PLUGIN_PTY_RING_FETCH_MAX_BYTES` = 16 KiB；
/// 宿主侧仍会钳位）
pub(crate) const MAX_FETCH_BYTES: u32 = 16 * 1024;

/// 重放开始前的**带内清屏**（P0-3）：与重放字节同一条流、同一顺序下发。
///
/// 为什么不能用带外事件让前端 `terminal.clear()`：xterm 的 `write()` 是异步
/// 解析，`clear()` 只重置 buffer，**取消不了已入 WriteBuffer 的在飞分块**；
/// 而前端「收到字节」与「重锚事件」走两条投递通道，谁先到不确定。结果就是
/// 重放头被清掉（丢头）或旧字节在清屏后回刷（两代叠加）。把清屏编进字节流，
/// 顺序由 WS 帧序保证：旧内容 → 清屏 → 重放，最终屏必为最后一代。
/// `3J` 一并清 scrollback（否则普通缓冲区的历史行仍留在上面）。
pub(crate) const REPLAY_CLEAR_SEQUENCE: &[u8] = b"\x1b[2J\x1b[H\x1b[3J";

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
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) const REPLAY_TAIL_BYTES: u64 = 1024 * 1024;

/// 重放起点对齐的扫描窗口（issue #1 F3）：在这段字节里找行首 / ESC 边界。
///
/// 起始游标可能落在转义序列或 UTF-8 多字节字符中段（环淘汰点、尾部窗口起点
/// 都是任意字节位置），直接从那里重放会在顶部留半行脏字 / 半个控制序列。
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) const REPLAY_ALIGN_SCAN_BYTES: u32 = 4 * 1024;

/// 重放尾部窗口起点（F6）：环累计产出往前推 `REPLAY_TAIL_BYTES`
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) fn replay_tail_start(producer: u64) -> u64 {
    producer.saturating_sub(REPLAY_TAIL_BYTES)
}

/// 重放起点对齐（F3）：返回应从 `bytes` 起跳过的字节数。
///
/// 优先级：**行首**（相对下一个 `\n`）> **ESC 边界**（避免半条转义序列）>
/// **UTF-8 字符边界**（跳过续字节，避免半个字符）。都找不到就原地起步——
/// 对齐是显示优化，宁可顶部脏半行，也不能把整块重放吞掉。
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) fn replay_align_skip(bytes: &[u8]) -> usize {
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
pub(crate) const MAX_FETCHES_PER_CYCLE: u32 = 8;

/// 连续抑制轮数上限（抗记账错位死锁）：达上限仍等不到 ack 回落 → 强制放行一轮
///
/// 正常背压下每轮抑制都会被下一次 ack 推进（未确认跌破下沿即恢复），所以
/// 「连续 N 轮抑制且水位不动」只可能是记账错位（`base` 换算错 / 客户端 ack
/// 停滞 / 客户端基准归零与插件重锚失配）。此时宁可过量下发
/// ≤128 KiB（邮箱有 64 槽兜底）也不能变成**永久静默**——背压机制的失败模式
/// 必须是「多发」而不是「不发」。
pub(crate) const PARK_MAX_CYCLES: u32 = 4;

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

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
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
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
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
#[cfg(target_arch = "wasm32")]
pub(crate) fn prepare_replay(client_id: &str) {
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
