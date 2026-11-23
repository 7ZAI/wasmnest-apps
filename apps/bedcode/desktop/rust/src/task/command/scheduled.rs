//! 任务域 `scheduled` 命令的编排层。
//!
//! 臂体只调用既有业务模块，不承载业务实现。

use crate::task;
use crate::ws_terminal;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::CommandArgs;

pub(crate) fn dispatch(action: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match action {
        "scheduled-list" => {
            let jobs = task::scheduled::list_jobs(&WasmHost);
            Ok(serde_json::json!({ "jobs": jobs }))
        }
        "scheduled-create" => {
            let a = CommandArgs::new(args);
            let name = a.str_or("name", "");
            let project_id = a.str_or("project_id", "");
            let agent_id = a.str_or("agent_id", "");
            let config_id = a.str_or("config_id", "");
            let trigger_at = a.str_or("trigger_at", "");
            let prompts: Vec<String> = a
                .value("prompts")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            if (project_id.is_empty() || agent_id.is_empty()) && config_id.is_empty() {
                return Err(anyhow::anyhow!(
                    "create-scheduled-job: missing project_id/agent_id (or legacy config_id)"
                ));
            }
            if trigger_at.is_empty() {
                return Err(anyhow::anyhow!("create-scheduled-job: missing trigger_at"));
            }
            if prompts.is_empty() {
                return Err(anyhow::anyhow!("create-scheduled-job: missing prompts"));
            }
            match task::scheduled::create_job_with_broadcast(
                &WasmHost,
                &name,
                &project_id,
                &agent_id,
                &config_id,
                &trigger_at,
                &prompts,
            ) {
                Some(job_id) => Ok(serde_json::json!({ "job_id": job_id })),
                None => Err(anyhow::anyhow!(
                    "create-scheduled-job: failed to create job for project {} / agent {}",
                    project_id,
                    agent_id
                )),
            }
        }
        "scheduled-delete" => {
            let job_id = CommandArgs::new(args).str_or("job_id", "");
            if job_id.is_empty() {
                return Err(anyhow::anyhow!("delete-scheduled-job: missing job_id"));
            }
            if task::scheduled::delete_job_with_broadcast(&WasmHost, &job_id) {
                Ok(serde_json::json!({ "deleted": true }))
            } else {
                Err(anyhow::anyhow!(
                    "delete-scheduled-job: job not found or not deletable: {}",
                    job_id
                ))
            }
        }
        "scheduled-reset" => {
            let a = CommandArgs::new(args);
            let job_id = a.str_or("job_id", "");
            if job_id.is_empty() {
                return Err(anyhow::anyhow!("reset-scheduled-job: missing job_id"));
            }
            let trigger_at = a.str_or("trigger_at", "");
            let trigger_param = if trigger_at.is_empty() {
                None
            } else {
                Some(trigger_at.as_str())
            };
            if task::scheduled::reset_job_with_broadcast(&WasmHost, &job_id, trigger_param) {
                Ok(serde_json::json!({ "reset": true, "job_id": job_id, "status": "pending" }))
            } else {
                Err(anyhow::anyhow!(
                    "reset-scheduled-job: job not found or not resettable (only missed/failed): {}",
                    job_id
                ))
            }
        }
        "scheduler-tick" => {
            let now_utc = CommandArgs::new(args).str_or("now_utc", "");
            if now_utc.is_empty() {
                return Err(anyhow::anyhow!("scheduler-tick: missing now_utc"));
            }
            let ticked = task::tick_via_host(&WasmHost, &now_utc);
            // 票 04：终端输出兜底 drain（live 模式订阅连接拉一轮新输出，
            // 延迟 ≤ tick 档位；客户端帧驱动为主、tick 为兜底）
            ws_terminal::drain_all_on_tick();
            Ok(ticked)
        }
        other => Err(anyhow::anyhow!("Unknown command: session.task.{other}")),
    }
}
