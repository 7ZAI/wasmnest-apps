//! 宿主统一定时回调。
//!
//! 宿主对同一插件只保留一个定时器：重复注册会中止旧句柄。任务域与编排域
//! 各自注册时，后注册者会静默顶掉先注册者，队列延迟清理、静默看门狗与
//! 定时任务触发因此失去周期驱动。本模块把一次 tick 收敛为三路独立执行：
//! 任务域、编排域、终端输出兜底 drain；单路失败只记录本路，不中断其余两路。

use serde_json::{json, Value};

use crate::orchestration;
use crate::task;
use crate::ws_terminal;

/// 宿主定时器回调命令名。
///
/// 内部命令，不进入对外命令面；宿主按此名回调。
pub(crate) const TICK_COMMAND: &str = "bedcode.tick";

/// 统一 tick 间隔（秒）。
///
/// 与任务域延迟清理的精度要求一致：放宽间隔会让上一条任务输出多停留一个周期。
pub(crate) const TICK_INTERVAL_SECS: u64 = task::SCHEDULER_INTERVAL_SECS;

/// 编排一次统一 tick。
///
/// 三路以闭包注入，函数体不直接依赖宿主，便于 native 测试证明「两域都执行、
/// 单域失败不中断另一域」。
pub(crate) fn run_unified_tick<T, O, D>(
    now_utc: &str,
    task_tick: T,
    orchestration_tick: O,
    terminal_drain: D,
) -> Value
where
    T: FnOnce(&str) -> Value,
    O: FnOnce(&str) -> Result<Value, String>,
    D: FnOnce(),
{
    let task_report = task_tick(now_utc);
    let orchestration_report =
        orchestration_tick(now_utc).unwrap_or_else(|error| json!({ "error": error }));
    terminal_drain();
    json!({
        "task": task_report,
        "orchestration": orchestration_report,
        "drain": { "ok": true },
    })
}

/// 宿主 `bedcode.tick` 命令入口。
///
/// `now_utc` 缺失时显性失败：用空时间做幂等判断会把所有到期项误判为未到期。
pub(crate) fn handle_tick(args: Value) -> anyhow::Result<Value> {
    let now_utc = args
        .get("now_utc")
        .or_else(|| args.get("nowUtc"))
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| anyhow::anyhow!("bedcode.tick: missing now_utc"))?
        .to_string();

    let host = wasmnest_plugin_api::wasm_host::WasmHost;
    Ok(run_unified_tick(
        &now_utc,
        |now| task::tick_via_host(&host, now),
        |now| orchestration::invoke_command(orchestration::TICK_COMMAND, json!({ "now_utc": now })),
        ws_terminal::drain_all_on_tick,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn unified_tick_drives_both_domains() {
        let task_calls = Cell::new(0);
        let orchestration_calls = Cell::new(0);
        let drain_calls = Cell::new(0);

        let report = run_unified_tick(
            "2026-11-23 00:00:00",
            |now| {
                task_calls.set(task_calls.get() + 1);
                json!({ "executed": [now], "failed": [] })
            },
            |now| {
                orchestration_calls.set(orchestration_calls.get() + 1);
                Ok(json!({ "ticked": 1, "now": now }))
            },
            || drain_calls.set(drain_calls.get() + 1),
        );

        assert_eq!(task_calls.get(), 1, "task 域必须每轮执行一次");
        assert_eq!(
            orchestration_calls.get(),
            1,
            "orchestration 域必须每轮执行一次"
        );
        assert_eq!(drain_calls.get(), 1, "终端兜底 drain 必须每轮执行一次");
        assert!(report.get("task").is_some());
        assert!(report.get("orchestration").is_some());
        assert!(report.get("drain").is_some());
    }

    #[test]
    fn unified_tick_isolates_domain_failure() {
        let drain_calls = Cell::new(0);

        let report = run_unified_tick(
            "2026-11-23 00:00:00",
            |_| json!({ "executed": ["queue"], "failed": [] }),
            |_| Err("orchestration store unavailable".to_string()),
            || drain_calls.set(drain_calls.get() + 1),
        );

        assert_eq!(drain_calls.get(), 1, "编排失败不得跳过终端兜底 drain");
        assert_eq!(
            report["task"],
            json!({ "executed": ["queue"], "failed": [] }),
            "编排失败不得影响任务域报告"
        );
        assert_eq!(
            report["orchestration"]["error"],
            "orchestration store unavailable"
        );
        assert!(
            report["drain"]["ok"].as_bool().unwrap_or(false),
            "drain 报告必须保留"
        );
    }

    #[test]
    fn unified_tick_rejects_missing_now() {
        let error = handle_tick(json!({})).expect_err("missing now_utc must fail");
        assert!(
            error.to_string().contains("bedcode.tick: missing now_utc"),
            "unexpected error: {error}"
        );
    }
}
