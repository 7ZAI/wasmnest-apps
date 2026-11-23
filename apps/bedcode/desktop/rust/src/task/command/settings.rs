//! 任务域 `settings` 命令的编排层。
//!
//! 臂体只调用既有业务模块，不承载业务实现。

use crate::task;
use wasmnest_plugin_api::host::HostStorage;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::CommandArgs;

pub(crate) fn dispatch(action: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match action {
        "set-auto-mode" => {
            let a = CommandArgs::new(args);
            let session_id = a.str_or("session_id", "");
            if session_id.is_empty() {
                return Err(anyhow::anyhow!("set-auto-mode: missing session_id"));
            }
            let auto_execute = a.value("auto_execute").and_then(|v| v.as_bool());
            let auto_answer = a
                .value("auto_answer")
                .and_then(|v| v.as_bool())
                .or_else(|| a.value("auto_approve").and_then(|v| v.as_bool()));
            task::state::set_auto_mode(&WasmHost, &session_id, auto_execute, auto_answer)
        }
        "set-platform" => {
            let platform = CommandArgs::new(args).str_or("platform", "");
            if platform.is_empty() {
                return Err(anyhow::anyhow!("set-platform: missing platform"));
            }
            // 白名单校验：仅接受宿主 OS 平台名，非法值直接拒绝
            if !["windows", "linux", "macos", "android", "ios"].contains(&platform.as_str()) {
                return Err(anyhow::anyhow!(
                    "set-platform: unknown platform: {}",
                    platform
                ));
            }
            WasmHost.storage_set("platform", &serde_json::json!(platform))?;
            Ok(serde_json::json!({ "platform": platform }))
        }
        "session-settings" => {
            let session_id = CommandArgs::new(args).str_or("session_id", "");
            if session_id.is_empty() {
                return Err(anyhow::anyhow!("get-session-settings: missing session_id"));
            }
            task::state::get_session_settings(&WasmHost, &session_id)
        }
        "session-configs" => {
            let configs = task::list_configs_with_support_via_host()
                .map_err(|e| anyhow::anyhow!("session-configs read failed: {e}"))?;
            Ok(serde_json::json!({ "configs": configs }))
        }
        "supported-agents" => {
            let agents = task::agent::list_supported();
            Ok(serde_json::json!({ "agents": agents }))
        }
        "targets" => {
            let targets = task::list_targets_via_host()
                .map_err(|e| anyhow::anyhow!("task targets read failed: {e}"))?;
            Ok(serde_json::json!({ "targets": targets }))
        }
        "cleanup-project-hooks" => {
            let working_dir = CommandArgs::new(args).str_or("working_dir", "");
            let result = task::hooks::cleanup_project_all_integrations(&WasmHost, &working_dir);
            Ok(serde_json::json!({
                "success": result.success,
                "message": result.message,
            }))
        }
        other => Err(anyhow::anyhow!("Unknown command: session.task.{other}")),
    }
}
