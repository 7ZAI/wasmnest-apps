//! 任务命令编排层与前端入口共享的辅助函数。

use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::CommandArgs;

use crate::task;

/// 从命令参数组装任务历史查询筛选条件（CommandArgs 统一字段提取）
pub(crate) fn task_history_filter_from_args(args: &CommandArgs) -> task::state::TaskHistoryFilter {
    let opt = |key: &str| -> Option<String> {
        let v = args.str_or(key, "");
        if v.is_empty() {
            None
        } else {
            Some(v)
        }
    };
    task::state::TaskHistoryFilter {
        session_id: opt("session_id"),
        status: opt("status"),
        agent: opt("agent"),
        source: opt("source"),
        since: opt("since"),
        until: opt("until"),
        limit: args.value("limit").and_then(|v| v.as_i64()).unwrap_or(100),
        offset: args.value("offset").and_then(|v| v.as_i64()).unwrap_or(0),
    }
}

/// 入队后在「自动执行开启 + 会话空闲 + 队列无在途项」时才立即调度
///
/// 与手动入队同语义（对照组：旧 auto-task 插件的 add-task / add-preset-to-queue）：
/// `has_active_task` 拦截「会话已有运行中任务」，`has_inflight_task` 拦截「队列仍有
/// 在途项」——此刻调度会把在途 executing 项误归档为 done 并广播。
pub(crate) fn dispatch_if_eligible_and_broadcast(
    session_id: &str,
    action: &str,
    task_id: Option<&str>,
    status: Option<&str>,
) {
    let host = WasmHost;
    if task::state::auto_execute_on(&host, session_id)
        && !task::state::has_active_task(&host, session_id)
        && !task::queue::has_inflight_task(&host, session_id)
    {
        task::queue::try_dispatch_next(&host, session_id);
    }
    broadcast_queue_after(session_id, action, task_id, status);
}

/// 队列变更后按当前待执行数广播（数量恒读取自 `pending_count`，不复用入参估计值）
pub(crate) fn broadcast_queue_after(
    session_id: &str,
    action: &str,
    task_id: Option<&str>,
    status: Option<&str>,
) {
    let host = WasmHost;
    let count = task::queue::pending_count(&host, session_id);
    task::queue::broadcast_queue_changed(&host, session_id, count, action, task_id, status);
}
