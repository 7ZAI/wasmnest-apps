//! `ws_terminal` 的推进职责：poll 模式的有界拉取 + live 模式的策略推进。
//!
//! live 模式的字节由宿主搬运流发送，本模块只负责建流 / 读缺口 / 重锚；
//! poll 模式保留插件自己的 `ring-fetch` 循环（客户端驱动的拉取节奏）。
//!
//! 子模块只经 `super`（mod.rs 汇总面）取同目录实现，不直接引用兄弟文件。

#[cfg(target_arch = "wasm32")]
use super::{pump, send_text, with_conn, TerminalMode, WsWatermarkRow, CONNECTIONS};
use super::{
    ring_resync_payload, Gate, Watermark, MAX_FETCHES_PER_CYCLE, MAX_FETCH_BYTES, PARK_MAX_CYCLES,
    REPLAY_CLEAR_SEQUENCE,
};
#[cfg(target_arch = "wasm32")]
use crate::lock::lock_or_recover;
use crate::output::{HIGH_WATER_BYTES, LOW_WATER_BYTES};
use wasmnest_plugin_api::host::PtyRingFetch;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostLog, HostPty, HostWebsocket};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

#[cfg(target_arch = "wasm32")]
const EXIT_TAIL_MAX_FETCHES: u32 = 16;

pub(crate) trait DrainPort {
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
pub(crate) struct DrainState {
    pub(crate) cursor: u64,
    pub(crate) watermark: Watermark,
    /// 本轮先发带内清屏前缀（订阅首拉置位；下发成功才清）
    pub(crate) clear_pending: bool,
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
pub(crate) fn drain_round<P: DrainPort>(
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

/// 对指定连接推进一步（wasm 路径：锁内快照 → 锁外一轮 → 无条件回写）
///
/// live 模式只做策略推进：首轮建宿主搬运流，后续轮读状态并在环淘汰时重锚；
/// poll 模式仍走插件自己的有界拉取（`drain_round`）。
#[cfg(target_arch = "wasm32")]
pub(crate) fn drain_for(endpoint_id: &str, client_id: &str) -> Result<(), String> {
    let snapshot = with_conn(client_id, |c| {
        Some((
            c.session_id.clone()?,
            c.pty_id.clone()?,
            c.cursor,
            c.watermark,
            c.replay_clear_pending,
            c.mode,
            c.stream_id.clone(),
        ))
    })
    .flatten();
    let Some((session_id, pty_id, cursor, watermark, clear_pending, mode, stream_id)) = snapshot
    else {
        return Ok(()); // 未订阅 / 无句柄：无事可做
    };

    if mode == TerminalMode::Poll {
        // 水位在局部副本上推进，轮末整体回写（不跨宿主调用持连接表锁）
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
        with_conn(client_id, |c| {
            c.cursor = state.cursor;
            c.watermark = state.watermark;
            c.replay_clear_pending = state.clear_pending;
        });
        return result;
    }

    let state = pump::LiveSync {
        stream_id,
        cursor,
        watermark,
        clear_pending,
    };
    let result = pump::sync_live(&pump::HostStream, endpoint_id, client_id, &pty_id, state);
    with_conn(client_id, |c| match &result {
        // 成功轮次把宿主已推送游标与本地位移一起回写：退出尾帧 / 流重建都从
        // 最新位置续拉，而不是订阅时的对齐起点。
        Ok(sync) | Err((_, sync)) => {
            c.stream_id = sync.stream_id.clone();
            c.cursor = sync.cursor;
            c.watermark = sync.watermark;
            c.replay_clear_pending = sync.clear_pending;
        }
    });
    result.map(|_| ()).map_err(|(error, _)| error)
}

/// `DrainPort` 的 wasm 生产实现
///
/// 刻意用零宽 newtype 而不是直接 `impl DrainPort for WasmHost`：后者的
/// `log_debug` / `log_warn` 会与 `HostLog` 的同名方法形成 E0034 多候选歧义
/// （本文件其余地方全部用 `WasmHost.log_*` 的方法调用写法）。
#[cfg(target_arch = "wasm32")]
pub(crate) struct HostDrain;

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

/// 调度 tick 兜底推进：live 连接查缺口（宿主搬运流自主发货），poll 连接拉一轮
/// 调度 tick 兜底推进（挂既有 1s scheduler tick）
///
/// live 模式的字节由宿主搬运流自主推送，tick 只负责**缺口恢复**（环淘汰后重锚）；
/// poll 模式仍按 tick 拉一轮。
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
pub(crate) fn run_drains(targets: Vec<(String, String)>, trigger: &str) {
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
/// live 模式下 pushed/acked/驻留计数以**宿主搬运流状态**为准（宿主才是交付方）；
/// 查不到（poll 模式 / 流已回收）回退到本地水位。
#[cfg(target_arch = "wasm32")]
pub fn watermark_rows() -> Vec<WsWatermarkRow> {
    // 锁内只快照，宿主调用在锁外（status 失败不能卡住连接表）
    let snapshot: Vec<(String, String, String, super::Watermark, Option<String>)> = {
        let table = lock_or_recover(&CONNECTIONS);
        table
            .iter()
            .filter_map(|c| {
                let session_id = c.session_id.clone()?;
                Some((
                    c.endpoint_id.clone(),
                    c.client_id.clone(),
                    session_id,
                    c.watermark,
                    c.stream_id.clone(),
                ))
            })
            .collect()
    };
    snapshot
        .into_iter()
        .map(|(endpoint_id, client_id, session_id, local, stream_id)| {
            let host = stream_id.as_deref().and_then(pump::query_status);
            match host {
                Some(status) => {
                    let pushed = status.pushed.max(local.pushed);
                    let acked = status.acked.max(local.acked);
                    WsWatermarkRow {
                        endpoint_id,
                        client_id,
                        session_id,
                        base: local.base,
                        pushed,
                        acked,
                        unacked: pushed.saturating_sub(acked),
                        parked: status.parked,
                        park_count: status.park_count,
                        unpark_count: status.unpark_count,
                        throttled_cycles: status.throttled_cycles,
                        forced_drains: status.forced_drains,
                    }
                }
                None => WsWatermarkRow {
                    endpoint_id,
                    client_id,
                    session_id,
                    base: local.base,
                    pushed: local.pushed,
                    acked: local.acked,
                    unacked: local.unacked(),
                    parked: local.parked,
                    park_count: local.park_count,
                    unpark_count: local.unpark_count,
                    throttled_cycles: local.throttled_cycles,
                    forced_drains: local.forced_drains,
                },
            }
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
    let mut snapshots: Vec<(String, String, String, String, u64, Option<String>)> = {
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
                    c.stream_id.take(),
                );
                c.session_id = None;
                c.pty_id = None;
                c.cursor = 0;
                c.watermark.reset();
                snapshot
            })
            .collect()
    };
    // 锁外：先停宿主搬运流（保证随后尾帧路径是唯一发送者），再做有界取净
    for (_, _, _, _, _, stream_id) in &snapshots {
        if let Some(stream_id) = stream_id {
            pump::detach_stream(stream_id);
        }
    }
    // 锁外：尾帧**有界循环取净**（#12：lib 侧退出事件先发布后释放环，退出时点
    // 环仍可读；此前的单次 fetch 在 10 MiB 环下必然取不净）。发送失败停本人
    //（break，防同段空转重发）；追平 / 预算用尽 / 句柄不在册（只读窗口外的
    // 回收竞态）退出循环
    for (endpoint_id, client_id, pty_id, sid, cursor, _) in &mut snapshots {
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
    for (endpoint_id, client_id, _, sid, _, _) in snapshots {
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
