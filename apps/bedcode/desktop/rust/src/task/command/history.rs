//! 任务域 `history` 命令的编排层。
//!
//! 臂体只调用既有业务模块，不承载业务实现。

use crate::plugin::aux::task_history_filter_from_args;
use crate::task;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::CommandArgs;

pub(crate) fn dispatch(action: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match action {
        "history-list" => {
            let filter = task_history_filter_from_args(&CommandArgs::new(args));
            task::state::list_task_history(&WasmHost, &filter)
        }
        "history-stats" => {
            let filter = task_history_filter_from_args(&CommandArgs::new(args));
            task::state::task_history_stats(&WasmHost, &filter)
        }
        "log-session" => {
            let task_id = CommandArgs::new(args).str_or("task_id", "");
            if task_id.is_empty() {
                return Err(anyhow::anyhow!("log-session: missing task_id"));
            }
            task::log::read_task_log(&WasmHost, &task_id)
        }
        "get-status" => {
            let session_id = CommandArgs::new(args).str_or("session_id", "");
            task::state::get_task_status(&WasmHost, &session_id)
        }
        other => Err(anyhow::anyhow!("Unknown command: session.task.{other}")),
    }
}
