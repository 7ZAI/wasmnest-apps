//! `ws_terminal` 的 structure 单测。

use super::super::*;
use super::{fn_body, ws_terminal_sources};

/// S5 输出通知只唤醒插件前端；WS 字节由宿主搬运流自主推送
///
/// 搬运下沉后，「移动端空闲期首个字节要等 1s tick」的结构性问题由宿主任务解决，
/// 通知链路不得再驱动插件拉取（否则等于把搬运又搬回 guest）。
#[test]
fn output_notify_only_wakes_frontend() {
    let src = std::fs::read_to_string(format!(
        "{}/src/entry/plugin/runtime.rs",
        env!("CARGO_MANIFEST_DIR")
    ))
    .expect("read runtime.rs");
    let route = fn_body(&src, "fn on_message(");
    assert!(
        route.contains("output::on_pty_output(&msg.payload)"),
        "限频唤醒必须仍转成前端事件"
    );
    assert!(
        !route.contains("drain_session"),
        "WS 字节搬运已下沉宿主：输出通知不得再驱动插件侧 drain"
    );

    let pump = std::fs::read_to_string(format!(
        "{}/src/domains/terminal/ws_terminal/pump.rs",
        env!("CARGO_MANIFEST_DIR")
    ))
    .expect("read pump.rs");
    assert!(
        pump.contains("pty_stream_attach") && pump.contains("pty_stream_detach"),
        "live 模式必须经宿主搬运原语建流 / 停流（否则字节又走回插件循环）"
    );
}

/// S6 会话 PTY 必须声明环容量（省略 → 退回宿主默认 256 KiB）
#[test]
#[allow(clippy::assertions_on_constants)]
fn spawn_declares_session_ring_bytes() {
    let src = std::fs::read_to_string(format!(
        "{}/src/domains/terminal/launch.rs",
        env!("CARGO_MANIFEST_DIR")
    ))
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

/// 结构锁一：终端协议生产路径**不经宿主会话/终端业务类型**——本文件实现段
/// 不得出现 `Message::` / `SyncEvent::` / `SessionControlAction` / `hostBroadcastSessionId`
#[test]
fn ws_terminal_has_no_host_business_types() {
    let mut violations: Vec<String> = Vec::new();
    for (name, implementation) in ws_terminal_sources() {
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
                    violations.push(format!("{name}:{}: {}", idx + 1, line.trim()));
                }
            }
        }
    }
    assert!(
        violations.is_empty(),
        "ws_terminal 实现段不得出现宿主业务类型（票 04）：\n{}",
        violations.join("\n")
    );
}
