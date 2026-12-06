//! 执行监控子域
//!
//! 把执行记录、证据、观察器、收敛、适配声明与交互询问从队列/状态模块中拆出。
//! 依赖方向单向：`state` / `queue` / `scheduled` 可以使用本子域；本子域不得反向
//! 依赖它们的调度函数，派生动作由调用方经 [`finalize::FinalizeHooks`] 注入。

pub mod adapters;
pub mod evidence;
pub mod finalize;
pub mod gate;
pub mod interaction;
pub mod model;
pub mod observer;
pub mod screen;
pub mod store;

#[cfg(test)]
mod tests;

use crate::task::run::model::HookAuthority;

/// 未知 agent 的缺省适配档：只做身份识别，不采信其完成汇报。
pub const DEFAULT_AUTHORITY: HookAuthority = HookAuthority::IdentityOnly;

/// 生成 `run-<16 hex>` 形式的执行记录 ID。
pub fn new_run_id() -> Result<String, String> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|error| format!("entropy unavailable: {error}"))?;
    Ok(format!("run-{}", hex::encode(bytes)))
}

/// 生成 `aud-<16 hex>` 形式的审计 ID。
pub fn new_audit_id() -> Result<String, String> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|error| format!("entropy unavailable: {error}"))?;
    Ok(format!("aud-{}", hex::encode(bytes)))
}

// 结构锁：子域不得反向依赖调度模块，也不得与既有的 agent run 桥接域混指。
#[cfg(test)]
mod structure_tests {
    const DOMAIN_SOURCES: &[(&str, &str)] = &[
        ("mod.rs", include_str!("mod.rs")),
        ("model.rs", include_str!("model.rs")),
        ("store.rs", include_str!("store.rs")),
        ("finalize.rs", include_str!("finalize.rs")),
        ("gate.rs", include_str!("gate.rs")),
        ("evidence.rs", include_str!("evidence.rs")),
        ("screen.rs", include_str!("screen.rs")),
        ("observer.rs", include_str!("observer.rs")),
        ("adapters.rs", include_str!("adapters.rs")),
        ("interaction.rs", include_str!("interaction.rs")),
    ];

    #[test]
    fn run_subdomain_does_not_depend_on_scheduler_modules() {
        for (file, source) in DOMAIN_SOURCES {
            if *file == "mod.rs" {
                continue;
            }
            let implementation = source.split("#[cfg(test)]").next().unwrap_or(source);
            for forbidden in [
                "crate::task::queue::",
                "crate::task::scheduled::",
                "crate::task::state::",
                "crate::run::",
                "super::super::queue",
                "super::super::scheduled",
                "super::super::state",
            ] {
                assert!(
                    !implementation.contains(forbidden),
                    "{file} must not reference {forbidden}"
                );
            }
        }
    }

    #[test]
    fn module_names_avoid_management_suffixes() {
        for (file, source) in DOMAIN_SOURCES {
            let implementation = source.split("#[cfg(test)]").next().unwrap_or(source);
            for forbidden in [
                "pub struct Manager",
                "pub struct Service",
                "pub struct Helper",
            ] {
                assert!(
                    !implementation.contains(forbidden),
                    "{file} uses forbidden name {forbidden}"
                );
            }
        }
    }
}
