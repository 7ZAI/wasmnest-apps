//! 顶层命令分派：别名 → 内部命令 → 域路由。

mod agent;
mod code;
mod internal;
mod legacy;
mod project;
mod run;
mod session;

use crate::command_surface::{self, Domain};
use crate::{orchestration, task, tick};

/// 命令入口：先处理改名别名与内部命令，再按一级前缀路由到域。
pub(crate) fn dispatch_command(
    name: &str,
    args: serde_json::Value,
) -> anyhow::Result<serde_json::Value> {
    if let Some(alias) = command_surface::legacy_alias(name) {
        legacy::warn_once(alias.old, alias.new);
        return dispatch_command(alias.new, args);
    }
    if name == tick::TICK_COMMAND
        || name == "_http_endpoint"
        || name == command_surface::session::SESSION_STATUS
    {
        return internal::dispatch(name, args);
    }
    match command_surface::domain_of(name) {
        Some(Domain::Session) => session::dispatch(name, args),
        Some(Domain::Task) => task::command::dispatch(name, args),
        Some(Domain::Agent) => agent::dispatch(name, args),
        Some(Domain::Project) => project::dispatch(name, args),
        Some(Domain::Code) => code::dispatch(name, args),
        Some(Domain::Run) => run::dispatch(name, args),
        Some(Domain::Orchestration) => {
            orchestration::invoke_command(name, args).map_err(anyhow::Error::msg)
        }
        None => Err(anyhow::anyhow!("Unknown command: {name}")),
    }
}
