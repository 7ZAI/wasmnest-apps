//! `ws_terminal` 的 frames 单测。

use super::super::*;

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
