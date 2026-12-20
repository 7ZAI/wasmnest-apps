//! 页面命令面（`invoke_command` 分派）
//!
//! 与互调 API 共用内部函数；命令名进 `plugin.json.contributes.commands`。

use anyhow::anyhow;
use serde_json::{json, Value};

use crate::api;
use crate::pick::{pick_image, WasmPickHost};

/// 页面命令的错误回执：NSH `host.call` 信封不携带技术明细，稳定错误分类
/// 必须作为成功返回的 JSON 载回去（`{ ok: false, error: { kind, message } }`）。
/// 互调 API 不受影响（仍走 `Result<Value, String>`）。
fn error_payload(message: &str) -> Value {
    let candidate = message
        .split_once(':')
        .map(|(kind, _)| kind.trim())
        .filter(|kind| {
            !kind.is_empty()
                && kind
                    .chars()
                    .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
        });
    let kind = candidate.unwrap_or("internal");
    json!({
        "ok": false,
        "error": { "kind": kind, "message": message },
    })
}

fn wrap(result: Result<Value, String>) -> Value {
    match result {
        Ok(value) => value,
        Err(message) => error_payload(&message),
    }
}

/// 分派页面命令
pub fn dispatch(name: &str, args: Value) -> anyhow::Result<Value> {
    match name {
        "vision.settings-get" => Ok(wrap(api::settings_get())),
        "vision.settings-set" => Ok(wrap(api::settings_set(args))),
        "vision.channels-probe" => Ok(wrap(api::channels_probe())),
        "vision.records-list" => {
            let limit = args.get("limit").cloned();
            Ok(Value::Array(api::records_list(limit)))
        }
        "vision.recognize-submit" => Ok(wrap(api::submit(args))),
        "vision.recognize-result" => {
            let job_id = arg_str(&args, "jobId")?;
            Ok(wrap(api::result(job_id)))
        }
        "vision.recognize-cancel" => {
            let job_id = arg_str(&args, "jobId")?;
            Ok(wrap(api::cancel(job_id)))
        }
        "vision.pick-image" => Ok(wrap(pick_image(&WasmPickHost))),
        other => Err(anyhow!("unknown command: {other}")),
    }
}

fn arg_str<'a>(args: &'a Value, key: &str) -> anyhow::Result<&'a str> {
    args.get(key)
        .and_then(|value| value.as_str())
        .ok_or_else(|| anyhow!("missing string argument: {key}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn unknown_command_is_rejected() {
        let error = dispatch("vision.nope", json!({})).unwrap_err();
        assert!(error.to_string().contains("unknown command"));
    }

    #[test]
    fn missing_job_id_is_rejected() {
        let error = dispatch("vision.recognize-result", json!({})).unwrap_err();
        assert!(error.to_string().contains("missing string argument: jobId"));
    }

    #[test]
    fn stable_error_kind_rides_in_the_payload() {
        let payload = error_payload("auth-failed: bad key");
        assert_eq!(payload["ok"], false);
        assert_eq!(payload["error"]["kind"], "auth-failed");
        assert_eq!(payload["error"]["message"], "auth-failed: bad key");

        let generic = error_payload("something exploded");
        assert_eq!(generic["error"]["kind"], "internal");
    }

    #[test]
    fn pick_image_is_wired_to_the_host_picker() {
        let value = dispatch("vision.pick-image", json!({})).expect("command must dispatch");
        // native 宿主没有选择器：稳定错误回执（fail-visible，不伪造取消）
        assert_eq!(value["ok"], false);
        assert_eq!(value["error"]["kind"], "pick-unavailable");
    }
}
