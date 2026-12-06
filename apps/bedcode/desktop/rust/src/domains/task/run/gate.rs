//! 执行监控的构建期开关
//!
//! 新判定默认开启；回退方式是构建期能力开关，不是用户可见设置。关闭时旧路径
//! 保持行为不变，`task_run` 表仍建但不写。启用构建里出现「关闭」分支视为
//! 编程错误并显性失败。

use super::store::RunStore;

/// 开关对应的 Cargo feature 名。前端静态检索不得命中该标识。
pub const FEATURE_NAME: &str = "run-monitor";

/// 当前构建是否启用新判定。
pub fn is_enabled() -> bool {
    cfg!(feature = "run-monitor")
}

/// 调用方视角的开关分叉点：启用时携带存储，关闭时没有存储也不假装有。
pub enum MonitorGate<'a> {
    Enabled(&'a dyn RunStore),
    Disabled,
}

/// 构造当前构建对应的门。启用时总是 `Enabled`。
pub fn gate(store: &dyn RunStore) -> MonitorGate<'_> {
    #[cfg(feature = "run-monitor")]
    {
        MonitorGate::Enabled(store)
    }
    #[cfg(not(feature = "run-monitor"))]
    {
        let _ = store;
        MonitorGate::Disabled
    }
}

/// 启用构建里出现 `Disabled` 是编程错误；关闭构建里出现 `Enabled` 同样。
pub fn ensure_consistent(gate: &MonitorGate<'_>) -> Result<(), String> {
    match (is_enabled(), gate) {
        (true, MonitorGate::Disabled) => Err(
            "run monitor is enabled in this build but a disabled gate was constructed".to_string(),
        ),
        (false, MonitorGate::Enabled(_)) => Err(
            "run monitor is disabled in this build but an enabled gate was constructed".to_string(),
        ),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::task::run::store::MemoryRunStore;

    #[test]
    fn gate_matches_build_feature() {
        let store = MemoryRunStore::new();
        let gate = gate(&store);
        assert!(ensure_consistent(&gate).is_ok());
        #[cfg(feature = "run-monitor")]
        assert!(matches!(gate, MonitorGate::Enabled(_)));
        #[cfg(not(feature = "run-monitor"))]
        assert!(matches!(gate, MonitorGate::Disabled));
    }
}
