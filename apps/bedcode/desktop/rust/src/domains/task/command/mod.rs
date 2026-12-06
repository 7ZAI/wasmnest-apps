//! 任务域命令编排层：按动作前缀路由到命令簇文件。

mod history;
mod preset;
mod queue;
mod scheduled;
mod settings;
mod support;

/// 任务域命令入口：接收 `task.*`，剥离前缀后按动作路由。
pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let action = name.strip_prefix("task.").unwrap_or(name);
    if is_queue_action(action) {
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

fn is_queue_action(action: &str) -> bool {
    action.starts_with("queue-")
        || action.starts_with("config-queue-")
        || action == "config-queues-list"
        || action == "create-and-enqueue"
        || action == "running-sessions"
}

#[cfg(test)]
mod tests {
    use super::is_queue_action;

    #[test]
    fn config_queue_actions_route_to_queue_dispatcher() {
        assert!(is_queue_action("config-queues-list"));
        assert!(is_queue_action("config-queue-start"));
        assert!(is_queue_action("config-queue-set-auto"));
        assert!(!is_queue_action("session-configs"));
    }
}
