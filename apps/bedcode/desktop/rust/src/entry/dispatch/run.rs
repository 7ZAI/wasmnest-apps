//! 运行域命令分派。
//!
//! 臂体只做路由与编排，业务实现在各自域模块。

use crate::{run, session};

pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match name {
        crate::command_surface::run::RUN_LIST => {
            let project_id = args.get("projectId").and_then(|v| v.as_str());
            session::list_runs_via_host(project_id).map_err(anyhow::Error::msg)
        }
        crate::command_surface::run::RUN_START => {
            run::start_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::run::RUN_EVENTS => {
            run::events::list_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::run::RUN_DIAGNOSTICS => {
            run::acp::diagnostics_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::run::RUN_SEND => {
            run::bridge::send_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::run::RUN_AGENT_OPTIONS => {
            run::agent_control::options_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::run::RUN_AGENT_SET => {
            run::agent_control::set_via_host(&args).map_err(anyhow::Error::msg)
        }
        other => Err(anyhow::anyhow!("Unknown command: {other}")),
    }
}
