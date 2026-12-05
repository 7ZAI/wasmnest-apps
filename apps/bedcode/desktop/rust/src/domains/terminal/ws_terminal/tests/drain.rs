//! `ws_terminal` 的 drain 单测。

use super::super::*;
use super::{fn_body, source};
use std::cell::RefCell;
use wasmnest_plugin_api::host::PtyRingFetch;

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
