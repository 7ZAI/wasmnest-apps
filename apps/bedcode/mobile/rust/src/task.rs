//! 任务域移动消费面（队列 / 历史 / 定时任务 / 预设任务）
//!
//! 队列、历史、定时任务与桌面 AutoTask HTTP 面同源：移动端只做端点字面量、
//! 查询串与请求体构造，信封与失败语义复用 [`crate::session::http_call`]
//! （JWT 由宿主代注）。
//!
//! 预设任务是端本地数据：桌面把预设存插件 KV，移动端没有共享 KV，因此同样
//! 存本端插件 KV（键 `preset-tasks`），入队时经桌面队列端点下发——预设列表
//! 本身不跨端同步，执行动作仍在桌面端同一队列。

use serde_json::Value;
use wasmnest_plugin_api_mobile::host::HostStorage;
use wasmnest_plugin_api_mobile::wasm_host::WasmHost;

use crate::project::encode_query_component;
use crate::session::http_call;

const AUTO_TASK_BASE: &str = "/api/plugin/com.wasmnest.bedcode";
const PRESET_STORAGE_KEY: &str = "preset-tasks";

/// 队列列表（`GET task-queue/list?session_id=`）
pub(crate) fn queue_list(args: &Value) -> anyhow::Result<Value> {
    let session_id = require_str(args, "session_id")?;
    http_call(
        "task",
        "GET",
        &format!(
            "{}/task-queue/list?session_id={}",
            AUTO_TASK_BASE,
            encode_query_component(&session_id)
        ),
        None,
    )
}

/// 添加任务（`POST task-queue/add`）
pub(crate) fn queue_add(args: &Value) -> anyhow::Result<Value> {
    post_json(
        "task-queue/add",
        serde_json::json!({
            "session_id": require_str(args, "session_id")?,
            "prompt": require_str(args, "prompt")?,
        }),
    )
}

/// 删除队列任务（`POST task-queue/remove`）
pub(crate) fn queue_remove(args: &Value) -> anyhow::Result<Value> {
    post_json(
        "task-queue/remove",
        serde_json::json!({
            "session_id": require_str(args, "session_id")?,
            "task_id": require_str(args, "task_id")?,
        }),
    )
}

/// 取消队列任务（`POST task-queue/cancel`）
pub(crate) fn queue_cancel(args: &Value) -> anyhow::Result<Value> {
    post_json(
        "task-queue/cancel",
        serde_json::json!({
            "session_id": require_str(args, "session_id")?,
            "task_id": require_str(args, "task_id")?,
        }),
    )
}

/// 清空队列（`POST task-queue/clear`）
pub(crate) fn queue_clear(args: &Value) -> anyhow::Result<Value> {
    post_json(
        "task-queue/clear",
        serde_json::json!({ "session_id": require_str(args, "session_id")? }),
    )
}

/// 更新队列任务（`POST task-queue/update`）
pub(crate) fn queue_update(args: &Value) -> anyhow::Result<Value> {
    post_json(
        "task-queue/update",
        serde_json::json!({
            "session_id": require_str(args, "session_id")?,
            "task_id": require_str(args, "task_id")?,
            "prompt": require_str(args, "prompt")?,
        }),
    )
}

/// 重排队列（`POST task-queue/reorder`）
pub(crate) fn queue_reorder(args: &Value) -> anyhow::Result<Value> {
    let session_id = require_str(args, "session_id")?;
    let task_ids = args
        .get("task_ids")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .ok_or_else(|| anyhow::anyhow!("task_ids required"))?;
    post_json(
        "task-queue/reorder",
        serde_json::json!({ "session_id": session_id, "task_ids": task_ids }),
    )
}

/// 会话自动模式设置（`GET/POST session-settings` / `POST session-mode`）
pub(crate) fn session_settings(args: &Value) -> anyhow::Result<Value> {
    let session_id = require_str(args, "session_id")?;
    http_call(
        "task",
        "GET",
        &format!(
            "{}/session-settings?session_id={}",
            AUTO_TASK_BASE,
            encode_query_component(&session_id)
        ),
        None,
    )
}

/// 设置自动执行 / 自动回答（`POST session-mode`）
pub(crate) fn set_auto_mode(args: &Value) -> anyhow::Result<Value> {
    let session_id = require_str(args, "session_id")?;
    let mut body = serde_json::Map::new();
    body.insert("session_id".to_string(), Value::String(session_id));
    if let Some(value) = args.get("auto_execute").and_then(Value::as_bool) {
        body.insert("auto_execute".to_string(), Value::Bool(value));
    }
    if let Some(value) = args.get("auto_answer").and_then(Value::as_bool) {
        body.insert("auto_answer".to_string(), Value::Bool(value));
    }
    http_call(
        "task",
        "POST",
        &format!("{AUTO_TASK_BASE}/session-mode"),
        Some(Value::Object(body)),
    )
}

/// 任务历史（`GET task-history/list`，分页参数原样透传）
pub(crate) fn history_list(args: &Value) -> anyhow::Result<Value> {
    let mut query = Vec::new();
    if let Some(session_id) = args.get("session_id").and_then(Value::as_str) {
        if !session_id.trim().is_empty() {
            query.push(format!(
                "session_id={}",
                encode_query_component(session_id)
            ));
        }
    }
    for key in ["offset", "limit"] {
        if let Some(value) = args.get(key).and_then(Value::as_u64) {
            query.push(format!("{key}={value}"));
        }
    }
    let path = if query.is_empty() {
        format!("{AUTO_TASK_BASE}/task-history/list")
    } else {
        format!("{AUTO_TASK_BASE}/task-history/list?{}", query.join("&"))
    };
    http_call("task", "GET", &path, None)
}

/// 定时任务列表（`GET scheduled-jobs/list`）
pub(crate) fn scheduled_list() -> anyhow::Result<Value> {
    http_call(
        "task",
        "GET",
        &format!("{AUTO_TASK_BASE}/scheduled-jobs/list"),
        None,
    )
}

/// 创建定时任务（`POST scheduled-jobs/create`）
pub(crate) fn scheduled_create(args: &Value) -> anyhow::Result<Value> {
    let prompts = args
        .get("prompts")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .ok_or_else(|| anyhow::anyhow!("prompts required"))?;
    let mut body = serde_json::Map::new();
    if let Some(name) = args.get("name").and_then(Value::as_str) {
        body.insert("name".to_string(), Value::String(name.to_string()));
    }
    body.insert(
        "project_id".to_string(),
        Value::String(require_str(args, "project_id")?),
    );
    body.insert(
        "agent_id".to_string(),
        Value::String(require_str(args, "agent_id")?),
    );
    body.insert(
        "trigger_at".to_string(),
        Value::String(require_str(args, "trigger_at")?),
    );
    body.insert(
        "prompts".to_string(),
        serde_json::json!(prompts),
    );
    http_call(
        "task",
        "POST",
        &format!("{AUTO_TASK_BASE}/scheduled-jobs/create"),
        Some(Value::Object(body)),
    )
}

/// 删除定时任务（`POST scheduled-jobs/remove`）
pub(crate) fn scheduled_delete(args: &Value) -> anyhow::Result<Value> {
    post_json(
        "scheduled-jobs/remove",
        serde_json::json!({ "job_id": require_str(args, "job_id")? }),
    )
}

/// 重置定时任务（`POST scheduled-jobs/reset`）
pub(crate) fn scheduled_reset(args: &Value) -> anyhow::Result<Value> {
    post_json(
        "scheduled-jobs/reset",
        serde_json::json!({ "job_id": require_str(args, "job_id")? }),
    )
}

/// 预设任务列表（本端插件 KV）
pub(crate) fn preset_list() -> anyhow::Result<Value> {
    let h = WasmHost;
    let stored = h
        .storage_get(PRESET_STORAGE_KEY)
        .map_err(|e| anyhow::anyhow!("preset storage read failed: {e}"))?;
    let presets = stored
        .as_ref()
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    // 与其它移动任务命令同一 HTTP 信封形状：前端适配层统一解包 `data`。
    Ok(serde_json::json!({
        "code": 0,
        "message": "ok",
        "data": { "presets": presets },
    }))
}

/// 预设任务入队（读本端 KV 后投递到桌面队列）
pub(crate) fn preset_enqueue(args: &Value) -> anyhow::Result<Value> {
    let session_id = require_str(args, "session_id")?;
    let preset_id = require_str(args, "preset_id")?;
    let h = WasmHost;
    let stored = h
        .storage_get(PRESET_STORAGE_KEY)
        .map_err(|e| anyhow::anyhow!("preset storage read failed: {e}"))?;
    let prompt = stored
        .as_ref()
        .and_then(Value::as_array)
        .and_then(|items| {
            items
                .iter()
                .find(|item| item.get("id").and_then(Value::as_str) == Some(preset_id.as_str()))
                .and_then(|item| item.get("prompt").and_then(Value::as_str))
                .map(str::to_string)
        })
        .ok_or_else(|| anyhow::anyhow!("preset not found: {preset_id}"))?;
    post_json(
        "task-queue/add",
        serde_json::json!({ "session_id": session_id, "prompt": prompt }),
    )
}

fn post_json(path: &str, body: Value) -> anyhow::Result<Value> {
    http_call(
        "task",
        "POST",
        &format!("{AUTO_TASK_BASE}/{path}"),
        Some(body),
    )
}

fn require_str(args: &Value, key: &str) -> anyhow::Result<String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .ok_or_else(|| anyhow::anyhow!("{key} required"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_literals_stay_under_plugin_namespace() {
        assert_eq!(AUTO_TASK_BASE, "/api/plugin/com.wasmnest.bedcode");
        assert_eq!(PRESET_STORAGE_KEY, "preset-tasks");
    }

    #[test]
    fn require_str_rejects_blank() {
        assert!(require_str(&serde_json::json!({}), "session_id").is_err());
        assert!(require_str(&serde_json::json!({ "session_id": "  " }), "session_id").is_err());
        assert_eq!(
            require_str(&serde_json::json!({ "session_id": " s1 " }), "session_id").unwrap(),
            "s1"
        );
    }
}