//! 任务域 `preset` 命令的编排层。
//!
//! 臂体只调用既有业务模块，不承载业务实现。

use crate::plugin::aux::dispatch_if_eligible_and_broadcast;
use crate::task;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::CommandArgs;

pub(crate) fn dispatch(action: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match action {
        "preset-list" => {
            let presets = task::preset::list_presets(&WasmHost);
            Ok(serde_json::json!({ "presets": presets }))
        }
        "preset-create" => {
            let a = CommandArgs::new(args);
            let prompt = a.str_or("prompt", "");
            let project_id = a.str_or("project_id", "");
            let agent_id = a.str_or("agent_id", "");
            if prompt.is_empty() {
                return Err(anyhow::anyhow!("create-preset-task: missing prompt"));
            }
            let preset_id = task::preset::create_preset(&WasmHost, &prompt, &project_id, &agent_id);
            task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "create");
            Ok(serde_json::json!({ "preset_id": preset_id }))
        }
        "preset-delete" => {
            let preset_id = CommandArgs::new(args).str_or("preset_id", "");
            if preset_id.is_empty() {
                return Err(anyhow::anyhow!("delete-preset-task: missing preset_id"));
            }
            if !task::preset::delete_preset(&WasmHost, &preset_id) {
                return Err(anyhow::anyhow!(
                    "delete-preset-task: preset not found: {}",
                    preset_id
                ));
            }
            task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "delete");
            Ok(serde_json::json!({ "deleted": true }))
        }
        "preset-update" => {
            let a = CommandArgs::new(args);
            let preset_id = a.str_or("preset_id", "");
            let prompt = a.str_or("prompt", "").trim().to_string();
            if preset_id.is_empty() || prompt.is_empty() {
                return Err(anyhow::anyhow!(
                    "update-preset-task: missing preset_id or prompt"
                ));
            }
            let project_id = a.str_or("project_id", "");
            let agent_id = a.str_or("agent_id", "");
            if !task::preset::update_preset(&WasmHost, &preset_id, &prompt, &project_id, &agent_id)
            {
                return Err(anyhow::anyhow!(
                    "update-preset-task: preset not found: {}",
                    preset_id
                ));
            }
            task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "update");
            Ok(serde_json::json!({ "updated": true }))
        }
        "preset-enqueue" => {
            let a = CommandArgs::new(args);
            let session_id = a.str_or("session_id", "");
            let preset_id = a.str_or("preset_id", "");
            let project_id = a.str_or("project_id", "");
            let agent_id = a.str_or("agent_id", "");
            if preset_id.is_empty() {
                return Err(anyhow::anyhow!("add-preset-to-queue: missing preset_id"));
            }
            let session_param = (!session_id.is_empty()).then_some(session_id.as_str());
            let (task_id, position, bound_session) = task::preset::add_preset_to_queue(
                &WasmHost,
                &preset_id,
                &project_id,
                &agent_id,
                session_param,
            )
            .map_err(anyhow::Error::msg)?;
            if !task::queue::is_pending_key(&bound_session) {
                dispatch_if_eligible_and_broadcast(&bound_session, "add", None, None);
            }
            task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "enqueue");
            Ok(serde_json::json!({
                "task_id": task_id,
                "position": position,
                "session_id": bound_session,
                "pending": task::queue::is_pending_key(&bound_session),
            }))
        }
        "preset-enqueue-queue" => {
            let a = CommandArgs::new(args);
            let queue_id = a.str_or("queue_id", "");
            let preset_id = a.str_or("preset_id", "");
            if queue_id.is_empty() {
                return Err(anyhow::anyhow!("preset-enqueue-queue: missing queue_id"));
            }
            if preset_id.is_empty() {
                return Err(anyhow::anyhow!("preset-enqueue-queue: missing preset_id"));
            }
            let (task_id, position) =
                task::config_queue::preset_enqueue(&WasmHost, &queue_id, &preset_id)
                    .map_err(anyhow::Error::msg)?;
            task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "enqueue");
            Ok(serde_json::json!({ "task_id": task_id, "position": position }))
        }
        other => Err(anyhow::anyhow!("Unknown command: session.task.{other}")),
    }
}
