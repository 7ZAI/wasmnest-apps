//! 宿主统一定时回调。
//!
//! 宿主对同一插件只保留一个定时器：重复注册会中止旧句柄。任务域、编排域与语音
//! 域各自注册时，后注册者会静默顶掉先注册者，队列延迟清理、静默看门狗与录音到点
//! 自动停止因此失去周期驱动。本模块把一次 tick 收敛为四路独立执行：
//! 任务域、编排域、语音推进、终端输出兜底 drain；单路失败只记录本路，不中断其余路。

use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::{json, Value};

use crate::orchestration;
use crate::task;
use crate::voice;
use crate::ws_terminal;

/// 宿主定时器回调命令名。
///
/// 内部命令，不进入对外命令面；宿主按此名回调。
pub(crate) const TICK_COMMAND: &str = "bedcode.tick";

/// 统一 tick 间隔（秒）。
///
/// 与任务域延迟清理的精度要求一致：放宽间隔会让上一条任务输出多停留一个周期。
pub(crate) const TICK_INTERVAL_SECS: u64 = task::SCHEDULER_INTERVAL_SECS;

/// 定时器是否注册成功；语音开始前据此显性拒绝「无自动停止/无等待」的环境。
static TIMER_READY: AtomicBool = AtomicBool::new(cfg!(not(target_arch = "wasm32")));

pub(crate) fn set_timer_ready(ready: bool) {
    TIMER_READY.store(ready, Ordering::Relaxed);
}

pub(crate) fn timer_ready() -> bool {
    TIMER_READY.load(Ordering::Relaxed)
}

/// 编排一次统一 tick。
///
/// 各路以闭包注入，函数体不直接依赖宿主，便于 native 测试证明「各路都执行、
/// 单路失败不中断其它路」。
pub(crate) fn run_unified_tick<T, O, V, D>(
    now_utc: &str,
    now_ms: Option<u64>,
    task_tick: T,
    orchestration_tick: O,
    terminal_drain: D,
    voice_tick: V,
) -> Value
where
    T: FnOnce(&str) -> Value,
    O: FnOnce(&str) -> Result<Value, String>,
    V: FnOnce(Option<u64>) -> Value,
    D: FnOnce(),
{
    let task_report = task_tick(now_utc);
    let orchestration_report =
        orchestration_tick(now_utc).unwrap_or_else(|error| json!({ "error": error }));
    let voice_report = voice_tick(now_ms);
    terminal_drain();
    json!({
        "task": task_report,
        "orchestration": orchestration_report,
        "voice": voice_report,
        "drain": { "ok": true },
    })
}

/// 从回调参数取毫秒时钟；缺失时回退宿主配置，再缺失交由语音 tick 计数降级。
fn resolve_now_ms(args: &Value) -> Option<u64> {
    if let Some(now) = args
        .get("now_ms")
        .or_else(|| args.get("nowMs"))
        .and_then(Value::as_u64)
    {
        return Some(now);
    }
    #[cfg(target_arch = "wasm32")]
    {
        use wasmnest_plugin_api::host::{ConfigKey, HostConfig};
        wasmnest_plugin_api::wasm_host::WasmHost
            .config_get(ConfigKey::CurrentTimeMs)
            .ok()
            .flatten()
            .and_then(|value| value.parse::<u64>().ok())
    }
    #[cfg(not(target_arch = "wasm32"))]
    None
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
    let now_ms = resolve_now_ms(&args);

    let host = wasmnest_plugin_api::wasm_host::WasmHost;
    let report = run_unified_tick(
        &now_utc,
        now_ms,
        |now| task::tick_via_host(&host, now),
        |now| orchestration::tick_due_via_host(now),
        ws_terminal::drain_all_on_tick,
        voice::tick_now,
    );
    // 扫描队列的周期驱动：worker 终态事件之间也要继续推进（水位未变的文件
    // 不产生事件）；没有扫描队列时该调用立即返回。
    crate::hub::tick_usage_scan(&host);
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn noop_voice(_: Option<u64>) -> Value {
        json!({ "phase": "idle" })
    }

    #[test]
    fn unified_tick_drives_all_domains() {
        let task_calls = Cell::new(0);
        let orchestration_calls = Cell::new(0);
        let voice_calls = Cell::new(0);
        let drain_calls = Cell::new(0);

        let report = run_unified_tick(
            "2026-11-23 00:00:00",
            Some(1_000),
            |now| {
                task_calls.set(task_calls.get() + 1);
                json!({ "executed": [now], "failed": [] })
            },
            |now| {
                orchestration_calls.set(orchestration_calls.get() + 1);
                Ok(json!({ "ticked": 1, "now": now }))
            },
            || drain_calls.set(drain_calls.get() + 1),
            |now| {
                voice_calls.set(voice_calls.get() + 1);
                json!({ "phase": "idle", "nowMs": now })
            },
        );

        assert_eq!(task_calls.get(), 1, "task 域必须每轮执行一次");
        assert_eq!(
            orchestration_calls.get(),
            1,
            "orchestration 域必须每轮执行一次"
        );
        assert_eq!(voice_calls.get(), 1, "语音推进必须每轮执行一次");
        assert_eq!(drain_calls.get(), 1, "终端兜底 drain 必须每轮执行一次");
        assert!(report.get("task").is_some());
        assert!(report.get("orchestration").is_some());
        assert!(report.get("voice").is_some());
        assert!(report.get("drain").is_some());
        assert_eq!(report["voice"]["nowMs"], json!(1_000));
    }

    #[test]
    fn unified_tick_isolates_domain_failure() {
        let drain_calls = Cell::new(0);

        let report = run_unified_tick(
            "2026-11-23 00:00:00",
            None,
            |_| json!({ "executed": ["queue"], "failed": [] }),
            |_| Err("orchestration store unavailable".to_string()),
            || drain_calls.set(drain_calls.get() + 1),
            noop_voice,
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
        assert_eq!(report["voice"]["phase"], json!("idle"));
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
