//! ACP sidecar 载荷 → 归一事件
//!
//! sidecar 只上报协议层的语义（会话、文本快照、工具状态、计划、权限裁决、
//! 轮次、错误），本模块负责把它们映射到既有的 12 类事件。事件身份沿用
//! `dedupe_key`：流式文本按块身份原地更新，工具按 callId 更新，状态按时间
//! 版本区分同一秒内的多次变化。

use super::super::model::DraftEvent;
use super::{display_json, event_time, rev_of, status_key, text, tokens_json, Outcome};
use serde_json::Value;

pub fn normalize(raw: &Value, now: &str) -> Outcome {
    let ty = text(raw, "type").unwrap_or("");
    let rev = rev_of(raw.get("time").or_else(|| raw.get("timestamp")));
    let at = event_time(raw.get("time").or_else(|| raw.get("timestamp")), now);
    match ty {
        "acp.session" => session_meta(raw, rev, at),
        "acp.meta" => model_meta(raw, rev, at),
        "acp.usage" => usage_meta(raw, rev, at),
        "acp.text" => block_event("assistant.text", raw, rev, at, "text"),
        "acp.thinking" => block_event("assistant.thinking", raw, rev, at, "thinking"),
        "acp.tool_call" => tool_call(raw, rev, at),
        "acp.tool_result" => tool_result(raw, rev, at),
        "acp.plan" => plan_event(raw, rev, at),
        "acp.permission" => permission_events(raw, rev, at.clone()),
        "acp.status" => status(raw, rev, at),
        "acp.turn" => turn_status(raw, rev, at),
        "acp.error" => error_event(raw, rev, at),
        "acp.unknown" => Outcome::unknown(format!("acp:{}", text(raw, "method").unwrap_or("?"))),
        "" => Outcome::unknown("acp:missing-type"),
        other => Outcome::unknown(format!("acp:{other}")),
    }
}

fn session_meta(raw: &Value, rev: i64, at: String) -> Outcome {
    let id = text(raw, "sessionId").unwrap_or("");
    if id.is_empty() {
        return Outcome::ignored();
    }
    Outcome::events(vec![DraftEvent {
        kind: "session.meta",
        payload: serde_json::json!({
            "agentSessionId": id,
            "title": text(raw, "title"),
            "model": text(raw, "model"),
            "tokens": Value::Null,
        }),
        dedupe_key: "meta:session".to_string(),
        rev,
        at,
    }])
}

fn model_meta(raw: &Value, rev: i64, at: String) -> Outcome {
    let model = text(raw, "model").unwrap_or("");
    if model.is_empty() {
        return Outcome::ignored();
    }
    Outcome::events(vec![DraftEvent {
        kind: "session.meta",
        payload: serde_json::json!({ "model": model, "tokens": Value::Null }),
        dedupe_key: "meta:model".to_string(),
        rev,
        at,
    }])
}

fn usage_meta(raw: &Value, rev: i64, at: String) -> Outcome {
    let usage = raw.get("tokens").unwrap_or(&Value::Null);
    let number = |keys: &[&str]| -> Option<i64> {
        keys.iter()
            .find_map(|key| usage.get(*key).and_then(Value::as_i64))
    };
    let input = number(&["inputTokens", "input", "promptTokens"]);
    let output = number(&["outputTokens", "output", "completionTokens"]);
    let total = number(&["totalTokens", "total"]);
    if input.is_none() && output.is_none() && total.is_none() {
        return Outcome::ignored();
    }
    Outcome::events(vec![DraftEvent {
        kind: "session.meta",
        payload: serde_json::json!({
            "model": Value::Null,
            "tokens": tokens_json(input, output, None, None, None, total),
        }),
        dedupe_key: "meta:usage".to_string(),
        rev,
        at,
    }])
}

fn block_event(kind: &'static str, raw: &Value, rev: i64, at: String, prefix: &str) -> Outcome {
    let id = text(raw, "id").unwrap_or("");
    let body = text(raw, "text").unwrap_or("");
    if id.is_empty() || body.is_empty() {
        return Outcome::ignored();
    }
    let payload = if kind == "assistant.thinking" {
        serde_json::json!({ "text": body, "redacted": false })
    } else {
        serde_json::json!({
            "text": body,
            "streaming": true,
            "messageId": id,
        })
    };
    Outcome::events(vec![DraftEvent {
        kind,
        payload,
        dedupe_key: format!("{prefix}:{id}"),
        rev,
        at,
    }])
}

fn tool_call(raw: &Value, rev: i64, at: String) -> Outcome {
    let call_id = text(raw, "callId").unwrap_or("");
    if call_id.is_empty() {
        return Outcome::unknown("acp:tool_call:missing-call-id");
    }
    Outcome::events(vec![DraftEvent {
        kind: "tool.call",
        payload: serde_json::json!({
            "callId": call_id,
            "name": text(raw, "name").unwrap_or("tool"),
            // P1 只上行工具名与状态；完整参数归 P2，且不得进日志。
            "args": {},
            "status": text(raw, "status").unwrap_or("running"),
        }),
        dedupe_key: format!("tool:{call_id}"),
        rev,
        at,
    }])
}

fn tool_result(raw: &Value, rev: i64, at: String) -> Outcome {
    let call_id = text(raw, "callId").unwrap_or("");
    if call_id.is_empty() {
        return Outcome::unknown("acp:tool_result:missing-call-id");
    }
    let failed = raw.get("failed").and_then(Value::as_bool).unwrap_or(false);
    Outcome::events(vec![DraftEvent {
        kind: "tool.result",
        payload: serde_json::json!({
            "callId": call_id,
            "output": "",
            "error": if failed {
                Some(text(raw, "status").unwrap_or("failed"))
            } else {
                None
            },
            "exitCode": Value::Null,
        }),
        dedupe_key: format!("tool-result:{call_id}"),
        rev,
        at,
    }])
}

fn plan_event(raw: &Value, rev: i64, at: String) -> Outcome {
    let entries = raw
        .get("entries")
        .cloned()
        .unwrap_or_else(|| serde_json::json!([]));
    Outcome::events(vec![DraftEvent {
        kind: "plan",
        payload: serde_json::json!({ "entries": entries, "source": "acp" }),
        dedupe_key: "plan".to_string(),
        rev,
        at,
    }])
}

fn permission_events(raw: &Value, rev: i64, at: String) -> Outcome {
    let request_id = text(raw, "callId").unwrap_or("acp-permission");
    let decision = text(raw, "decision").unwrap_or("deny");
    let reason = text(raw, "reason").unwrap_or("");
    Outcome::events(vec![
        DraftEvent {
            kind: "permission.request",
            payload: serde_json::json!({
                "requestId": request_id,
                "tool": text(raw, "tool").unwrap_or(""),
                "args": {},
            }),
            dedupe_key: format!("permission:{request_id}"),
            rev,
            at: at.clone(),
        },
        DraftEvent {
            kind: "permission.replied",
            payload: serde_json::json!({
                "requestId": request_id,
                "decision": decision,
                "reason": reason,
            }),
            dedupe_key: format!("permission-replied:{request_id}"),
            rev,
            at,
        },
    ])
}

fn status(raw: &Value, rev: i64, at: String) -> Outcome {
    let state = text(raw, "state").unwrap_or("idle");
    Outcome::events(vec![DraftEvent {
        kind: "status",
        payload: serde_json::json!({ "state": state }),
        dedupe_key: status_key(rev, &at),
        rev,
        at,
    }])
}

fn turn_status(raw: &Value, rev: i64, at: String) -> Outcome {
    let phase = text(raw, "phase").unwrap_or("");
    let state = if phase == "started" { "busy" } else { "idle" };
    Outcome::events(vec![DraftEvent {
        kind: "status",
        payload: serde_json::json!({ "state": state }),
        dedupe_key: status_key(rev, &at),
        rev,
        at,
    }])
}

fn error_event(raw: &Value, rev: i64, at: String) -> Outcome {
    let code = text(raw, "code").unwrap_or("acp-error");
    let message = text(raw, "message").unwrap_or("");
    let tail: String = display_json(Some(&Value::String(message.to_string())))
        .chars()
        .take(64)
        .collect();
    Outcome::events(vec![DraftEvent {
        kind: "error",
        payload: serde_json::json!({ "code": code, "message": message }),
        dedupe_key: format!("error:{at}:{code}:{tail}"),
        rev,
        at,
    }])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn now() -> &'static str {
        "2026-12-11T10:00:00Z"
    }

    #[test]
    fn text_snapshot_updates_the_same_identity() {
        let first = normalize(
            &json!({"type":"acp.text","id":"m1:0","text":"hello","time":1000}),
            now(),
        );
        let second = normalize(
            &json!({"type":"acp.text","id":"m1:0","text":"hello world","time":1100}),
            now(),
        );
        assert_eq!(first.drafts.len(), 1);
        assert_eq!(first.drafts[0].kind, "assistant.text");
        assert_eq!(first.drafts[0].dedupe_key, "text:m1:0");
        assert_eq!(second.drafts[0].dedupe_key, first.drafts[0].dedupe_key);
        assert_eq!(second.drafts[0].payload["text"], "hello world");
    }

    #[test]
    fn permission_emits_request_and_reply_from_one_sidecar_event() {
        let outcome = normalize(
            &json!({
                "type":"acp.permission",
                "callId":"c1",
                "tool":"shell",
                "decision":"deny",
                "reason":"path-denied",
                "time":2000
            }),
            now(),
        );
        assert_eq!(outcome.drafts.len(), 2);
        assert_eq!(outcome.drafts[0].kind, "permission.request");
        assert_eq!(outcome.drafts[1].kind, "permission.replied");
        assert_eq!(outcome.drafts[1].payload["decision"], "deny");
    }

    #[test]
    fn turn_phase_maps_to_status() {
        let started = normalize(
            &json!({"type":"acp.turn","phase":"started","turnId":"7","time":3000}),
            now(),
        );
        let completed = normalize(
            &json!({"type":"acp.turn","phase":"completed","turnId":"7","time":4000}),
            now(),
        );
        assert_eq!(started.drafts[0].payload["state"], "busy");
        assert_eq!(completed.drafts[0].payload["state"], "idle");
    }

    #[test]
    fn unknown_acp_event_is_counted_not_silently_dropped() {
        let outcome = normalize(
            &json!({"type":"acp.unknown","method":"session/update:whatever"}),
            now(),
        );
        assert!(outcome.unknown.is_some());
        assert!(outcome.unknown.as_deref().unwrap_or("").starts_with("acp:"));
    }
}
