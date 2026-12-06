//! `ws_terminal` 的 watermark 单测。

use super::super::*;
use super::{fn_body, source};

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
