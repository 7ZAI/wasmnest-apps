//! 任务域 `queue` 命令的编排层。
//!
//! 臂体只调用既有业务模块，不承载业务实现；按「队列动作」与「配置队列 / 运行中
//! 任务」两组分开，保证单个分派函数不超过行数红线。

use crate::plugin::aux::{broadcast_queue_after, dispatch_if_eligible_and_broadcast};
use crate::task;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::CommandArgs;

pub(crate) fn dispatch(action: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    if action.starts_with("queue-") {
        dispatch_queue(action, args)
    } else {
        dispatch_extra(action, args)
    }
}

/// `queue-*` 动作：入队 / 取消 / 移除 / 清空 / 更新 / 重排。
fn dispatch_queue(action: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match action {
        "queue-list" => {
            let session_id = CommandArgs::new(args).str_or("session_id", "");
            let tasks = task::queue::list_queue(&WasmHost, &session_id);
            let active_task = task::queue::list_active_task(&WasmHost, &session_id);
            Ok(serde_json::json!({
                "tasks": tasks,
                "active_task": active_task,
                "session_id": session_id,
            }))
        }
        "queue-add" => {
            let a = CommandArgs::new(args);
            let session_id = a.str_or("session_id", "");
            let project_id = a.str_or("project_id", "");
            let agent_id = a.str_or("agent_id", "");
            let prompt = a.str_or("prompt", "");
            if prompt.is_empty() {
                return Err(anyhow::anyhow!("add-task: missing prompt"));
            }
            if session_id.is_empty() && (project_id.is_empty() || agent_id.is_empty()) {
                return Err(anyhow::anyhow!(
                    "add-task: missing session_id or project_id + agent_id"
                ));
            }
            let (task_id, position, bound_session) = if session_id.is_empty() {
                task::queue::add_task_for_target(
                    &WasmHost,
                    &project_id,
                    &agent_id,
                    &prompt,
                    "queue",
                )
                .map_err(|e| {
                    anyhow::anyhow!(
                        "add-task enqueue failed (project_id={}, agent_id={}): {}",
                        project_id,
                        agent_id,
                        e
                    )
                })?
            } else {
                let (task_id, position) = task::queue::add_task(&WasmHost, &session_id, &prompt)
                    .map_err(|e| {
                        anyhow::anyhow!(
                            "add-task enqueue failed (session_id={}): {}",
                            session_id,
                            e
                        )
                    })?;
                (task_id, position, session_id.clone())
            };
            if !task::queue::is_pending_key(&bound_session) {
                dispatch_if_eligible_and_broadcast(&bound_session, "add", None, None);
            }
            Ok(serde_json::json!({
                "task_id": task_id,
                "position": position,
                "session_id": bound_session,
                "pending": task::queue::is_pending_key(&bound_session),
            }))
        }
        "queue-cancel" => {
            let a = CommandArgs::new(args);
            let session_id = a.str_or("session_id", "");
            let task_id = a.str_or("task_id", "");
            if session_id.is_empty() {
                return Err(anyhow::anyhow!("cancel-task: missing session_id"));
            }
            if task_id.is_empty() {
                return Err(anyhow::anyhow!("cancel-task: missing task_id"));
            }
            if !task::queue::cancel_task(&WasmHost, &session_id, &task_id) {
                return Err(anyhow::anyhow!(
                    "cancel-task: task not found or not cancellable (only waiting/executing)"
                ));
            }
            Ok(serde_json::json!({ "cancelled": true }))
        }
        "queue-remove" => {
            let a = CommandArgs::new(args);
            let session_id = a.str_or("session_id", "");
            let task_id = a.str_or("task_id", "");
            if session_id.is_empty() {
                return Err(anyhow::anyhow!("remove-task: missing session_id"));
            }
            if task_id.is_empty() {
                return Err(anyhow::anyhow!("remove-task: missing task_id"));
            }
            if !task::queue::remove_task(&WasmHost, &session_id, &task_id) {
                return Err(anyhow::anyhow!("remove-task: task not found: {}", task_id));
            }
            broadcast_queue_after(&session_id, "remove", None, None);
            Ok(serde_json::json!({ "removed": true }))
        }
        "queue-clear" => {
            let session_id = CommandArgs::new(args).str_or("session_id", "");
            if session_id.is_empty() {
                return Err(anyhow::anyhow!("clear-queue: missing session_id"));
            }
            let cleared = task::queue::clear_queue(&WasmHost, &session_id);
            broadcast_queue_after(&session_id, "clear", None, None);
            Ok(serde_json::json!({ "cleared": cleared }))
        }
        "queue-update" => {
            let a = CommandArgs::new(args);
            let session_id = a.str_or("session_id", "");
            let task_id = a.str_or("task_id", "");
            let prompt = a.str_or("prompt", "");
            if session_id.is_empty() {
                return Err(anyhow::anyhow!("update-task: missing session_id"));
            }
            if task_id.is_empty() {
                return Err(anyhow::anyhow!("update-task: missing task_id"));
            }
            if prompt.is_empty() {
                return Err(anyhow::anyhow!("update-task: missing prompt"));
            }
            if !task::queue::update_task(&WasmHost, &session_id, &task_id, &prompt) {
                return Err(anyhow::anyhow!(
                    "update-task: task not found or not pending: {}",
                    task_id
                ));
            }
            broadcast_queue_after(&session_id, "update", None, None);
            Ok(serde_json::json!({ "updated": true }))
        }
        "queue-reorder" => {
            let a = CommandArgs::new(args);
            let session_id = a.str_or("session_id", "");
            let task_ids: Vec<String> = a
                .value("task_ids")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            if session_id.is_empty() {
                return Err(anyhow::anyhow!("reorder-queue: missing session_id"));
            }
            if task_ids.is_empty() {
                return Err(anyhow::anyhow!("reorder-queue: missing task_ids"));
            }
            if !task::queue::reorder_queue(&WasmHost, &session_id, &task_ids) {
                return Err(anyhow::anyhow!(
                    "reorder-queue: id set mismatch for session {}",
                    session_id
                ));
            }
            broadcast_queue_after(&session_id, "reorder", None, None);
            Ok(serde_json::json!({ "reordered": true }))
        }
        other => Err(anyhow::anyhow!("Unknown command: session.task.{other}")),
    }
}

/// 配置队列动作与运行中任务查询。
fn dispatch_extra(action: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match action {
        "config-queues-list" => {
            let queues = task::config_queue::list(&WasmHost);
            Ok(serde_json::json!({ "queues": queues }))
        }
        "config-queue-start" => {
            let a = CommandArgs::new(args);
            let queue_id = a.str_or("queue_id", "");
            if queue_id.is_empty() {
                return Err(anyhow::anyhow!("config-queue-start: missing queue_id"));
            }
            let session_id =
                task::config_queue::start(&WasmHost, &queue_id).map_err(anyhow::Error::msg)?;
            Ok(serde_json::json!({ "session_id": session_id }))
        }
        "config-queue-set-auto" => {
            let a = CommandArgs::new(args);
            let queue_id = a.str_or("queue_id", "");
            if queue_id.is_empty() {
                return Err(anyhow::anyhow!("config-queue-set-auto: missing queue_id"));
            }
            let auto_mode = a.value("auto_mode").and_then(|v| v.as_bool());
            let auto_mode = auto_mode
                .ok_or_else(|| anyhow::anyhow!("config-queue-set-auto: missing auto_mode"))?;
            task::config_queue::set_auto_mode(&WasmHost, &queue_id, auto_mode)
                .map_err(anyhow::Error::msg)
        }
        "create-and-enqueue" => {
            let a = CommandArgs::new(args);
            let config_id = a.str_or("config_id", "");
            let prompt = a.str_or("prompt", "");
            if config_id.is_empty() {
                return Err(anyhow::anyhow!("create-and-enqueue: missing config_id"));
            }
            if prompt.is_empty() {
                return Err(anyhow::anyhow!("create-and-enqueue: missing prompt"));
            }
            let (queue_id, task_id, position) =
                task::config_queue::create_or_enqueue(&WasmHost, &config_id, &prompt)
                    .map_err(anyhow::Error::msg)?;
            Ok(serde_json::json!({
                "queue_id": queue_id,
                "task_id": task_id,
                "position": position,
            }))
        }
        "running-sessions" => {
            let sessions = task::state::list_running_sessions(&WasmHost);
            Ok(serde_json::json!({ "sessions": sessions }))
        }
        other => Err(anyhow::anyhow!("Unknown command: session.task.{other}")),
    }
}
