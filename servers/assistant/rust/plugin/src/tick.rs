//! 宿主统一定时回调。
//!
//! 助手当前只有语音域依赖周期驱动（录音兜底拉取、识别任务轮询与超时收敛）；
//! 宿主对同一插件只保留一个定时器，后续新增周期域应并入本模块而不是再注册。
//! 定时器是内部命令，不进入对外命令面。

use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::{json, Value};

use crate::voice;

/// 宿主定时器回调命令名。
///
/// 内部命令，不进入对外命令面；宿主按此名回调。
pub(crate) const TICK_COMMAND: &str = "assistant.tick";

/// 统一 tick 间隔（秒）：语音识别轮询与超时判定的精度要求。
pub(crate) const TICK_INTERVAL_SECS: u64 = 1;

/// 定时器是否注册成功；语音开始前据此显性拒绝「无自动收尾/无等待」的环境。
static TIMER_READY: AtomicBool = AtomicBool::new(cfg!(not(target_arch = "wasm32")));

pub(crate) fn set_timer_ready(ready: bool) {
    TIMER_READY.store(ready, Ordering::Relaxed);
}

pub(crate) fn timer_ready() -> bool {
    TIMER_READY.load(Ordering::Relaxed)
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

/// 宿主 `assistant.tick` 命令入口：推进语音域并回传视图报告。
pub(crate) fn handle_tick(args: Value) -> anyhow::Result<Value> {
    let now_ms = resolve_now_ms(&args);
    // 文本服务的活动生成槽按宿主总超时释放；时钟不可用时跳过，不伪造 0
    if let Some(now) = now_ms {
        crate::ai_service::cleanup_generations(now);
    }
    Ok(json!({ "voice": voice::tick_now(now_ms) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tick_report_carries_voice_view() {
        let report = handle_tick(json!({ "now_ms": 1_000 })).expect("tick must succeed");
        assert_eq!(report["voice"]["phase"], json!("idle"));
        assert_eq!(report["voice"]["elapsedMs"], json!(0));
    }

    #[test]
    fn native_builds_report_timer_ready() {
        // native 下 TIMER_READY 恒真（cfg! 编译期取反）；wasm 侧由激活注册回填
        assert!(timer_ready());
    }
}
