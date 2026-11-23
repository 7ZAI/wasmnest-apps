//! 运行域命令分派。
//!
//! 臂体只做路由与编排，业务实现在各自域模块。

use crate::{run, session};

pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match name {
        "run.list" => {
            let project_id = args.get("projectId").and_then(|v| v.as_str());
            session::list_runs_via_host(project_id).map_err(anyhow::Error::msg)
        }
        "run.start" => run::start_via_host(&args).map_err(anyhow::Error::msg),
        "run.events" => run::events::list_via_host(&args).map_err(anyhow::Error::msg),
        "run.send" => run::bridge::send_via_host(&args).map_err(anyhow::Error::msg),
        "run.agent.options" => {
            run::agent_control::options_via_host(&args).map_err(anyhow::Error::msg)
        }
        "run.agent.set" => run::agent_control::set_via_host(&args).map_err(anyhow::Error::msg),
        other => Err(anyhow::anyhow!("Unknown command: {other}")),
    }
}
