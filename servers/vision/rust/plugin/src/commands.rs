//! 页面命令面（`invoke_command` 分派）
//!
//! 与互调 API 共用内部函数；命令名进 `plugin.json.contributes.commands`。

use anyhow::anyhow;
use serde_json::Value;

use crate::api;

/// 分派页面命令
pub fn dispatch(name: &str, args: Value) -> anyhow::Result<Value> {
    match name {
        "vision.settings-get" => api::settings_get().map_err(anyhow::Error::msg),
        "vision.settings-set" => api::settings_set(args).map_err(anyhow::Error::msg),
        "vision.channels-probe" => api::channels_probe().map_err(anyhow::Error::msg),
        "vision.records-list" => {
            let limit = args.get("limit").cloned();
            Ok(Value::Array(api::records_list(limit)))
        }
        "vision.recognize-submit" => api::submit(args).map_err(anyhow::Error::msg),
        "vision.recognize-result" => {
            let job_id = arg_str(&args, "jobId")?;
            api::result(job_id).map_err(anyhow::Error::msg)
        }
        "vision.recognize-cancel" => {
            let job_id = arg_str(&args, "jobId")?;
            api::cancel(job_id).map_err(anyhow::Error::msg)
        }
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
}
