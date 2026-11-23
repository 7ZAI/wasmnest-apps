//! 任务域命令编排层：按动作前缀路由到命令簇文件。

mod history;
mod preset;
mod queue;
mod scheduled;
mod settings;

/// 任务域命令入口：接收历史形态 `session.task.*`，剥离前缀后按动作路由。
pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let action = name.strip_prefix("session.task.").unwrap_or(name);
    if action.starts_with("queue-")
        || action.starts_with("config-queue-")
        || action == "create-and-enqueue"
        || action == "running-sessions"
    {
        queue::dispatch(action, args)
    } else if action.starts_with("preset-") {
        preset::dispatch(action, args)
    } else if action.starts_with("scheduled-") || action == "scheduler-tick" {
        scheduled::dispatch(action, args)
    } else if action.starts_with("history-") || action == "log-session" || action == "get-status" {
        history::dispatch(action, args)
    } else {
        settings::dispatch(action, args)
    }
}
