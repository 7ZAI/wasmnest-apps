//! Agent 编排（v1）：计划 / 执行 / 证据三平面。
//!
//! 本模块是编排域**唯一对外面**：命令路由、宿主端口适配与定时器注册；
//! 纯逻辑在 `plan` / `sched` / `evidence` / `service`，持久化在 `store`。

pub(crate) mod actions;
pub(crate) mod capability;
pub(crate) mod clock;
pub(crate) mod dispatch;
pub(crate) mod evidence;
pub(crate) mod gate;
pub(crate) mod handoff;
pub(crate) mod model;
pub(crate) mod plan;
pub(crate) mod recover;
pub(crate) mod sched;
pub(crate) mod service;
pub(crate) mod store;
pub(crate) mod wake;
pub(crate) mod worktree;

/// 宿主定时器回调命令名（需在 `plugin.json` contributes.commands 声明）
pub(crate) const TICK_COMMAND: &str = "orchestration.tick";

/// 任务状态变化后立即唤醒编排；仅 wasm 宿主内可查库。
#[cfg(target_arch = "wasm32")]
pub(crate) fn wake_for_run(
    host: &wasmnest_plugin_api::wasm_host::WasmHost,
    run_id: &str,
    at_ms: i64,
) {
    use store::OrchStore as _;
    let Ok(Some((orchestration_id, node_key, _))) = host.find_node_by_run(run_id) else {
        return;
    };
    let _ = wake::enqueue(wake::WakeSignal {
        orchestration_id: Some(orchestration_id),
        node_key: Some(node_key),
        source: wake::WakeSource::Hook,
        dedup_key: format!("hook:{run_id}"),
        at_ms,
    });
}

/// native 构建无宿主数据库，唤醒为空操作。
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn wake_for_run(
    _host: &wasmnest_plugin_api::wasm_host::WasmHost,
    _run_id: &str,
    _at_ms: i64,
) {
}

/// 与 `plugin.json` 的 `ptyQuota` 保持一致
const PTY_QUOTA: u8 = 8;
/// 给用户手动运行保留的 PTY 余量
const RESERVED_PTY_SLOTS: u8 = 2;

/// 业务错误信封串：宿主桥对带信封标记的字符串原样透传，前端按 i18n 完整 key
/// 解析友好文案。code 必须是已注册的完整 key；技术详情只进日志，不进信封。
/// 形状与 SDK `user_facing_string` 一致（动态 code 无法走 `PluginError` 的
/// `&'static str` 签名，故按同一形状拼装）。
pub(crate) fn business_error_string(code: &str) -> String {
    format!(
        "{{\"{}\":true,\"code\":{},\"params\":null}}",
        wasmnest_plugin_api::ENVELOPE_MARKER,
        serde_json::to_string(code).expect("error code serializes"),
    )
}

/// 命令面错误 → 信封：前缀是已知 ReasonCode 时映射到已注册 i18n key；
/// 其余（参数缺失 / 未知命令等）保持原文，由宿主包成通用内部错误。
pub(crate) fn command_error(error: String) -> String {
    let prefix = error.split(':').next().unwrap_or("").trim();
    match model::ReasonCode::from_wire(prefix) {
        Some(reason) => business_error_string(&format!(
            "com.wasmnest.bedcode.orchestration.reason.{}",
            reason.as_str()
        )),
        None => error,
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm_commands {
    use serde_json::{json, Value};
    use wasmnest_plugin_api::host::{HostLog, HostProcess, HostTimer};
    use wasmnest_plugin_api::wasm_host::WasmHost;

    use super::dispatch::{CommandState, DispatchPort};
    use super::evidence::{EvidencePort, FileFingerprint, GitSnapshot};
    use super::model::{self, Plan, PlanMode, ReasonCode};
    use super::service::{self, CreateInput, CreateTaskInput, ProjectInfo, RuntimePort};
    use super::store::OrchStore;
    use super::{PTY_QUOTA, RESERVED_PTY_SLOTS, TICK_COMMAND};
    use crate::orchestration::evidence::CommandResult;

    const MAX_EVIDENCE_TAIL: usize = 8192;

    pub(crate) fn ensure_schema() -> Result<(), String> {
        WasmHost.ensure_schema()
    }

    pub(crate) fn recover_on_activate() {
        let now = crate::config::model::now_rfc3339();
        match service::recover_all(&WasmHost, &WasmHost, &now) {
            Ok(report) if report.checked > 0 => WasmHost.log_warn(&format!(
                "orchestration recovery: checked={} failedNodes={} paused={} errors={}",
                report.checked,
                report.failed_nodes,
                report.paused,
                report.errors.len()
            )),
            Ok(_) => WasmHost.log_debug("orchestration recovery: no non-terminal orchestration"),
            Err(error) => WasmHost.log_warn(&format!(
                "orchestration recovery failed at activate (orchestration degraded): {error}"
            )),
        }
    }

    fn arg_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
        args.get(key)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
    }

    fn arg_i64(args: &Value, key: &str) -> Option<i64> {
        args.get(key).and_then(Value::as_i64)
    }

    fn with_receipt(
        args: &Value,
        kind: &str,
        id: &str,
        now: &str,
        run: impl FnOnce() -> Result<Value, String>,
    ) -> Result<Value, String> {
        let digest_parts = [kind, id, arg_str(args, "nodeKey").unwrap_or("")];
        with_receipt_parts(args, kind, id, &digest_parts, now, run)
    }

    /// 回执摘要与编排 id 解耦：`create` 每次重放都会生成新 id，摘要只覆盖业务参数。
    fn with_receipt_parts(
        args: &Value,
        kind: &str,
        id: &str,
        digest_parts: &[&str],
        now: &str,
        run: impl FnOnce() -> Result<Value, String>,
    ) -> Result<Value, String> {
        let command_id = arg_str(args, "commandId");
        let digest = service::request_digest(digest_parts);
        let result = service::with_receipt(&WasmHost, command_id, kind, id, &digest, now, run)?;
        let at_ms = crate::config::model::unix_from_rfc3339(now)
            .map(|seconds| seconds as i64 * 1000)
            .unwrap_or(0);
        super::wake::enqueue(super::wake::WakeSignal {
            orchestration_id: Some(id.to_string()),
            node_key: arg_str(args, "nodeKey").map(str::to_string),
            source: super::wake::WakeSource::Command,
            dedup_key: format!(
                "command:{kind}:{id}:{}",
                arg_str(args, "commandId").unwrap_or("")
            ),
            at_ms,
        });
        Ok(result)
    }

    fn new_id() -> Result<String, String> {
        crate::config::model::new_config_id()
    }

    pub(crate) fn invoke_command(name: &str, args: Value) -> Result<Value, String> {
        dispatch_command(name, args).map_err(|error| {
            // 技术详情只进日志；前端拿到的是业务码信封或宿主通用兜底。
            WasmHost.log_warn(&format!("orchestration command `{name}` failed: {error}"));
            super::command_error(error)
        })
    }

    /// 宿主统一定时回调的编排分支：按到期队列与自愈集推进，不再全量扫描。
    pub(crate) fn tick_due_via_host(now: &str) -> Result<Value, String> {
        let report = service::tick_due(&WasmHost, &WasmHost, now)?;
        for (id, error) in &report.errors {
            WasmHost.log_error(&format!("orchestration due tick failed (id={id}): {error}"));
        }
        Ok(json!({ "ticked": report.ticked, "errors": report.errors }))
    }

    fn dispatch_command(name: &str, args: Value) -> Result<Value, String> {
        let now = crate::config::model::now_rfc3339();
        match name {
            crate::command_surface::orchestration::ORCHESTRATION_META => meta(),
            crate::command_surface::orchestration::ORCHESTRATION_LIST => {
                let project_id = arg_str(&args, "projectId").map(str::to_string);
                service::list(&WasmHost, &WasmHost, project_id.as_deref())
            }
            crate::command_surface::orchestration::ORCHESTRATION_GET => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.get: id required".to_string())?;
                service::get(&WasmHost, &WasmHost, id)
            }
            crate::command_surface::orchestration::ORCHESTRATION_CREATE => {
                let project_id = arg_str(&args, "projectId")
                    .ok_or_else(|| "orchestration.create: projectId required".to_string())?;
                let title = arg_str(&args, "title").unwrap_or_default();
                let goal = arg_str(&args, "goal").unwrap_or_default();
                let mode = match arg_str(&args, "mode").unwrap_or("manual") {
                    "manual" => PlanMode::Manual,
                    "auto" => PlanMode::Auto,
                    other => {
                        return Err(format!(
                            "{}: unknown mode `{other}`",
                            ReasonCode::PlanInvalid.as_str()
                        ))
                    }
                };
                let orchestrator_agent_id =
                    arg_str(&args, "orchestratorAgentId").map(str::to_string);
                let require_approval = args
                    .get("requireApproval")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                let plan: Option<Plan> = match args.get("plan") {
                    Some(value) if !value.is_null() => Some(
                        serde_json::from_value(value.clone())
                            .map_err(|e| format!("plan-invalid: {e}"))?,
                    ),
                    _ => None,
                };
                let orchestration_id = new_id()?;
                let digest_parts = [
                    "create",
                    project_id,
                    title,
                    goal,
                    arg_str(&args, "mode").unwrap_or("manual"),
                ];
                let receipt_id = orchestration_id.clone();
                let receipt_now = now.clone();
                with_receipt_parts(
                    &args,
                    "create",
                    &orchestration_id,
                    &digest_parts,
                    &now,
                    move || {
                        service::create(
                            &WasmHost,
                            &WasmHost,
                            CreateInput {
                                id: receipt_id,
                                project_id: project_id.to_string(),
                                title: title.to_string(),
                                goal: goal.to_string(),
                                mode,
                                orchestrator_agent_id,
                                require_approval,
                                plan,
                            },
                            &receipt_now,
                        )
                    },
                )
            }
            crate::command_surface::orchestration::ORCHESTRATION_CREATE_TASK => {
                let template_id = arg_str(&args, "templateId")
                    .ok_or_else(|| "orchestration.create-task: templateId required".to_string())?;
                let title = arg_str(&args, "title").unwrap_or_default();
                let goal = arg_str(&args, "goal").unwrap_or_default();
                let task_id = new_id()?;
                let digest_parts = ["create-task", template_id, title, goal];
                let receipt_id = task_id.clone();
                let receipt_now = now.clone();
                with_receipt_parts(
                    &args,
                    "create-task",
                    &task_id,
                    &digest_parts,
                    &now,
                    move || {
                        service::create_task(
                            &WasmHost,
                            &WasmHost,
                            CreateTaskInput {
                                id: receipt_id,
                                template_id: template_id.to_string(),
                                title: title.to_string(),
                                goal: goal.to_string(),
                            },
                            &receipt_now,
                        )
                    },
                )
            }
            crate::command_surface::orchestration::ORCHESTRATION_UPDATE_PLAN => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.update-plan: id required".to_string())?;
                let plan: Plan = serde_json::from_value(
                    args.get("plan")
                        .cloned()
                        .ok_or_else(|| "orchestration.update-plan: plan required".to_string())?,
                )
                .map_err(|e| format!("plan-invalid: {e}"))?;
                with_receipt(&args, "update-plan", id, &now, || {
                    service::update_plan(&WasmHost, &WasmHost, id, &plan, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_APPROVE => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.approve: id required".to_string())?;
                with_receipt(&args, "approve", id, &now, || {
                    service::approve(&WasmHost, id, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_START => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.start: id required".to_string())?;
                with_receipt(&args, "start", id, &now, || {
                    service::start(&WasmHost, &WasmHost, id, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_PAUSE => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.pause: id required".to_string())?;
                with_receipt(&args, "pause", id, &now, || {
                    service::pause(&WasmHost, id, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_RESUME => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.resume: id required".to_string())?;
                with_receipt(&args, "resume", id, &now, || {
                    service::resume(&WasmHost, id, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_CANCEL => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.cancel: id required".to_string())?;
                with_receipt(&args, "cancel", id, &now, || {
                    service::cancel(&WasmHost, &WasmHost, id, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_DELETE => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.delete: id required".to_string())?;
                // 删除自带幂等语义（记录不存在即 `deleted:false`），不落命令回执：
                // 回执行本身随编排一起被删除，重放时缓存必然缺失。
                service::delete(&WasmHost, &WasmHost, id)
            }
            crate::command_surface::orchestration::ORCHESTRATION_RETRY_NODE => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.retry-node: id required".to_string())?;
                let node_key = arg_str(&args, "nodeKey")
                    .ok_or_else(|| "orchestration.retry-node: nodeKey required".to_string())?;
                let force = args.get("force").and_then(Value::as_bool).unwrap_or(false);
                let acknowledge = arg_str(&args, "acknowledge");
                with_receipt(&args, "retry-node", id, &now, || {
                    service::retry_node(
                        &WasmHost,
                        &WasmHost,
                        id,
                        node_key,
                        force,
                        acknowledge,
                        &now,
                    )
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_SKIP_NODE => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.skip-node: id required".to_string())?;
                let node_key = arg_str(&args, "nodeKey")
                    .ok_or_else(|| "orchestration.skip-node: nodeKey required".to_string())?;
                with_receipt(&args, "skip-node", id, &now, || {
                    service::skip_node(&WasmHost, id, node_key, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_EVENTS => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.events: id required".to_string())?;
                let after_seq = arg_i64(&args, "afterSeq").unwrap_or(0);
                let limit = arg_i64(&args, "limit").map(|value| value.max(1) as usize);
                service::events(&WasmHost, id, after_seq, limit)
            }
            crate::command_surface::orchestration::ORCHESTRATION_COMMAND_STATUS => {
                let command_id = arg_str(&args, "commandId")
                    .or_else(|| arg_str(&args, "id"))
                    .ok_or_else(|| {
                        "orchestration.command-status: commandId required".to_string()
                    })?;
                service::command_status(&WasmHost, command_id)
            }
            crate::command_surface::orchestration::ORCHESTRATION_INBOX => {
                let project_id = arg_str(&args, "projectId");
                let limit = arg_i64(&args, "limit").unwrap_or(50).max(1) as usize;
                service::inbox(&WasmHost, project_id, limit)
            }
            crate::command_surface::orchestration::ORCHESTRATION_GATE_ANSWER => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.gate-answer: id required".to_string())?;
                let gate_id = arg_str(&args, "gateId")
                    .ok_or_else(|| "orchestration.gate-answer: gateId required".to_string())?;
                let option = arg_str(&args, "option")
                    .ok_or_else(|| "orchestration.gate-answer: option required".to_string())?;
                let text = arg_str(&args, "text").unwrap_or("");
                let digest_parts = ["gate-answer", id, gate_id, option, text];
                with_receipt_parts(&args, "gate-answer", id, &digest_parts, &now, || {
                    service::answer_gate(&WasmHost, &WasmHost, id, gate_id, option, text, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_ROLLUP => {
                let project_id = arg_str(&args, "projectId");
                service::rollup(&WasmHost, project_id)
            }
            crate::command_surface::orchestration::ORCHESTRATION_EXPLAIN => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.explain: id required".to_string())?;
                let node_key = arg_str(&args, "nodeKey");
                service::explain(&WasmHost, id, node_key)
            }
            crate::command_surface::orchestration::ORCHESTRATION_SET_LIMITS => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.set-limits: id required".to_string())?;
                let limits: super::model::PlanLimits = serde_json::from_value(
                    args.get("limits")
                        .cloned()
                        .ok_or_else(|| "orchestration.set-limits: limits required".to_string())?,
                )
                .map_err(|e| format!("limits-invalid: {e}"))?;
                let digest_parts = [
                    "set-limits",
                    id,
                    &serde_json::to_string(&limits).unwrap_or_default(),
                ];
                with_receipt_parts(&args, "set-limits", id, &digest_parts, &now, || {
                    service::set_limits(&WasmHost, id, &limits, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_SET_SCHEDULING => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.set-scheduling: id required".to_string())?;
                let priority = args
                    .get("priority")
                    .and_then(Value::as_i64)
                    .map(|value| value as i32);
                let weight = args
                    .get("weight")
                    .and_then(Value::as_u64)
                    .map(|value| value as u32);
                let digest_parts = [
                    "set-scheduling",
                    id,
                    &priority.map(|value| value.to_string()).unwrap_or_default(),
                    &weight.map(|value| value.to_string()).unwrap_or_default(),
                ];
                with_receipt_parts(&args, "set-scheduling", id, &digest_parts, &now, || {
                    service::set_scheduling(&WasmHost, id, priority, weight, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_SET_GATE_POLICY => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.set-gate-policy: id required".to_string())?;
                let policy = arg_str(&args, "policy")
                    .ok_or_else(|| "orchestration.set-gate-policy: policy required".to_string())?;
                let confirm = arg_str(&args, "confirm");
                let digest_parts = ["set-gate-policy", id, policy, confirm.unwrap_or("")];
                with_receipt_parts(&args, "set-gate-policy", id, &digest_parts, &now, || {
                    service::set_gate_policy(&WasmHost, id, policy, confirm, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_WORKTREE_LIST => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.worktree-list: id required".to_string())?;
                service::worktree_list(&WasmHost, id)
            }
            crate::command_surface::orchestration::ORCHESTRATION_WORKTREE_DIFF => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.worktree-diff: id required".to_string())?;
                let node_key = arg_str(&args, "nodeKey")
                    .ok_or_else(|| "orchestration.worktree-diff: nodeKey required".to_string())?;
                service::worktree_diff(&WasmHost, &WasmHost, id, node_key)
            }
            crate::command_surface::orchestration::ORCHESTRATION_WORKTREE_CLEAN => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.worktree-clean: id required".to_string())?;
                let node_key = arg_str(&args, "nodeKey")
                    .ok_or_else(|| "orchestration.worktree-clean: nodeKey required".to_string())?;
                let force = args.get("force").and_then(Value::as_bool).unwrap_or(false);
                let digest_parts = [
                    "worktree-clean",
                    id,
                    node_key,
                    if force { "force" } else { "normal" },
                ];
                with_receipt_parts(&args, "worktree-clean", id, &digest_parts, &now, || {
                    service::worktree_clean(&WasmHost, &WasmHost, id, node_key, force, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_WORKTREE_MERGE => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.worktree-merge: id required".to_string())?;
                let node_key = arg_str(&args, "nodeKey")
                    .ok_or_else(|| "orchestration.worktree-merge: nodeKey required".to_string())?;
                let confirm = args
                    .get("confirm")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let digest_parts = [
                    "worktree-merge",
                    id,
                    node_key,
                    if confirm { "confirmed" } else { "unconfirmed" },
                ];
                with_receipt_parts(&args, "worktree-merge", id, &digest_parts, &now, || {
                    service::worktree_merge(&WasmHost, &WasmHost, id, node_key, confirm, &now)
                })
            }
            crate::command_surface::orchestration::ORCHESTRATION_CHECKPOINT_LIST => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.checkpoint-list: id required".to_string())?;
                service::checkpoint_list(&WasmHost, id)
            }
            crate::command_surface::orchestration::ORCHESTRATION_CHECKPOINT_DIFF => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.checkpoint-diff: id required".to_string())?;
                let node_key = arg_str(&args, "nodeKey")
                    .ok_or_else(|| "orchestration.checkpoint-diff: nodeKey required".to_string())?;
                let attempt = args
                    .get("attempt")
                    .and_then(Value::as_u64)
                    .map(|value| value as u8);
                service::checkpoint_diff(&WasmHost, &WasmHost, id, node_key, attempt)
            }
            crate::command_surface::orchestration::ORCHESTRATION_CHECKPOINT_ROLLBACK => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.checkpoint-rollback: id required".to_string())?;
                let node_key = arg_str(&args, "nodeKey").ok_or_else(|| {
                    "orchestration.checkpoint-rollback: nodeKey required".to_string()
                })?;
                let attempt = args
                    .get("attempt")
                    .and_then(Value::as_u64)
                    .map(|value| value as u8);
                let confirm = args
                    .get("confirm")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let digest_parts = [
                    "checkpoint-rollback",
                    id,
                    node_key,
                    &attempt.map(|value| value.to_string()).unwrap_or_default(),
                    if confirm { "confirmed" } else { "unconfirmed" },
                ];
                with_receipt_parts(
                    &args,
                    "checkpoint-rollback",
                    id,
                    &digest_parts,
                    &now,
                    || {
                        service::checkpoint_rollback(
                            &WasmHost, &WasmHost, id, node_key, attempt, confirm,
                        )
                    },
                )
            }
            crate::command_surface::orchestration::ORCHESTRATION_PLAN => {
                let id = arg_str(&args, "id")
                    .ok_or_else(|| "orchestration.plan: id required".to_string())?;
                let agent_profile_id = arg_str(&args, "agentProfileId");
                let digest_parts = ["plan", id, agent_profile_id.unwrap_or("")];
                with_receipt_parts(&args, "plan", id, &digest_parts, &now, || {
                    service::start_planning(&WasmHost, &WasmHost, id, agent_profile_id, &now)
                })
            }
            TICK_COMMAND => {
                let now = args
                    .get("now_utc")
                    .or_else(|| args.get("nowUtc"))
                    .and_then(Value::as_str)
                    .filter(|value| !value.is_empty())
                    .map(str::to_string)
                    .unwrap_or(now);
                let report = service::tick(&WasmHost, &WasmHost, &now)?;
                for (id, error) in &report.errors {
                    WasmHost.log_error(&format!("orchestration tick failed (id={id}): {error}"));
                }
                Ok(json!({ "ticked": report.ticked, "errors": report.errors }))
            }
            other => Err(format!("unknown orchestration command: {other}")),
        }
    }

    fn meta() -> Result<Value, String> {
        let described = crate::hub::invoke_command("agent.list-agents", Value::Null)
            .map_err(|e| e.to_string())?;
        let state = crate::hub::invoke_command("agent.get-state", Value::Null)
            .map_err(|e| e.to_string())?;
        // 探测事实缺失（首次打开应用、从未进过 Agent 管理页）不是错误：
        // 该机器上还没有任何探测结论，CLI 一律按未就绪展示，池区域的
        // 「刷新 CLI 状态」会触发探测并把真实就绪态带回来。这里若直接失败，
        // 整个编排页（词表 / 项目筛选 / 新建表单）都会一起不可用。
        let clis = state
            .get("state")
            .and_then(|state| state.get("clis"))
            .and_then(Value::as_object);
        let described_agents = described
            .get("agents")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("agent.list-agents returned no agents array: {described}"))?;
        let mut agents = Vec::with_capacity(described_agents.len());
        for (index, agent) in described_agents.iter().enumerate() {
            let id = agent
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("agent.list-agents entry {index} has no id: {agent}"))?;
            let display_name = agent
                .get("displayName")
                .and_then(Value::as_str)
                .ok_or_else(|| {
                    format!("agent.list-agents entry {index} has no displayName: {agent}")
                })?;
            let ready = clis
                .and_then(|clis| clis.get(id))
                .and_then(|cli| cli.get("installed"))
                == Some(&Value::Bool(true));
            agents.push(model::AgentOption {
                id: id.to_string(),
                display_name: display_name.to_string(),
                ready,
                orchestratable: super::capability::orchestratable(
                    super::capability::capabilities_for(id),
                ),
            });
        }
        let profiles = crate::agent_pool::list_views()?;
        let mut value = serde_json::to_value(model::meta(&agents, &profiles))
            .map_err(|e| format!("serialize orchestration meta failed: {e}"))?;
        let health = super::wake::health();
        if let Some(object) = value.as_object_mut() {
            object.insert(
                "wakeHealth".to_string(),
                json!({
                    "lastSignalAt": health.last_signal_at,
                    "lastDrainAt": health.last_drain_at,
                    "lastError": health.last_error,
                    "consecutiveErrors": health.consecutive_errors,
                    "saturated": health.saturated,
                }),
            );
        }
        Ok(value)
    }

    // ==================== 宿主端口 ====================

    fn run_git(cwd: &str, args: &[String], timeout_secs: u64) -> Result<String, String> {
        let request = json!({
            "command": "git",
            "args": args,
            "cwd": cwd,
            "timeout_ms": timeout_secs.saturating_mul(1000),
        });
        let result = HostProcess::process_run_sync(&WasmHost, &request.to_string())
            .map_err(|e| format!("orchestration git failed: {}", e.message))?;
        if result.timed_out {
            return Err("orchestration git timed out".to_string());
        }
        if result.exit_code != Some(0) {
            return Err(format!(
                "orchestration git exited {:?}: {}",
                result.exit_code,
                result.stderr.trim()
            ));
        }
        Ok(result.stdout)
    }

    fn content_fingerprints(
        working_dir: &str,
        paths: &[String],
        timeout_secs: u64,
    ) -> Result<std::collections::BTreeMap<String, FileFingerprint>, String> {
        let mut fingerprints = std::collections::BTreeMap::new();
        for batch in paths.chunks(200) {
            let mut args = vec!["hash-object".to_string(), "--".to_string()];
            args.extend(batch.iter().cloned());
            let stdout = run_git(working_dir, &args, timeout_secs)?;
            let hashes: Vec<&str> = stdout.lines().filter(|line| !line.is_empty()).collect();
            if hashes.len() != batch.len() {
                return Err(format!(
                    "git hash-object returned {} hashes for {} paths",
                    hashes.len(),
                    batch.len()
                ));
            }
            for (path, hash) in batch.iter().zip(hashes) {
                fingerprints.insert(
                    path.clone(),
                    FileFingerprint::Content(hash.trim().to_string()),
                );
            }
        }
        Ok(fingerprints)
    }

    fn snapshot(working_dir: &str, timeout_secs: u64) -> Result<GitSnapshot, String> {
        let stdout = run_git(
            working_dir,
            &[
                "status".to_string(),
                "--porcelain".to_string(),
                "-z".to_string(),
                "-uall".to_string(),
            ],
            timeout_secs,
        )?;
        let mut hashed: Vec<String> = Vec::new();
        let mut deleted: Vec<String> = Vec::new();
        let mut fields = stdout.split('\0');
        while let Some(field) = fields.next() {
            if field.is_empty() {
                continue;
            }
            if field.len() < 4 {
                return Err(format!("unexpected git status entry: {field:?}"));
            }
            let bytes = field.as_bytes();
            let index_status = bytes[0] as char;
            let worktree_status = bytes[1] as char;
            let path = field[3..].to_string();
            if matches!(index_status, 'R' | 'C') || matches!(worktree_status, 'R' | 'C') {
                // rename/copy：本字段是新路径，下一字段是旧路径
                hashed.push(path);
                if let Some(original) = fields.next() {
                    if !original.is_empty() {
                        deleted.push(original.to_string());
                    }
                }
                continue;
            }
            if matches!(index_status, 'D') || matches!(worktree_status, 'D') {
                deleted.push(path);
            } else {
                hashed.push(path);
            }
        }
        let mut files = content_fingerprints(working_dir, &hashed, timeout_secs)?;
        for path in deleted {
            files.insert(path, FileFingerprint::Deleted);
        }
        Ok(GitSnapshot { files })
    }

    fn tail(value: &str, max_bytes: usize) -> String {
        if value.len() <= max_bytes {
            return value.to_string();
        }
        let mut start = value.len() - max_bytes;
        while start < value.len() && !value.is_char_boundary(start) {
            start += 1;
        }
        format!("…{}", &value[start..])
    }

    fn task_status(run_id: &str) -> Result<Option<model::TaskStatus>, String> {
        let status =
            crate::task::state::get_task_status(&WasmHost, run_id).map_err(|e| e.to_string())?;
        let status = status.get("task_status").and_then(Value::as_str);
        Ok(match status {
            Some("in_progress") => Some(model::TaskStatus::InProgress),
            Some("asking") => Some(model::TaskStatus::Asking),
            Some("retrying") => Some(model::TaskStatus::Retrying),
            Some("completed") => Some(model::TaskStatus::Completed),
            Some("interrupted") => Some(model::TaskStatus::Interrupted),
            _ => None,
        })
    }

    impl DispatchPort for WasmHost {
        fn start_run(&self, project_id: &str, agent_id: &str) -> Result<String, String> {
            let launched = crate::run::start_via_host(&json!({
                "projectId": project_id,
                "agentId": agent_id,
            }))?;
            launched
                .get("runId")
                .and_then(Value::as_str)
                .map(str::to_string)
                .ok_or_else(|| "run.start returned no runId".to_string())
        }

        fn create_task_row(
            &self,
            run_id: &str,
            prompt: &str,
            agent_id: &str,
            source: &str,
        ) -> Result<(), String> {
            crate::task::state::create_task_from_dispatch(self, run_id, prompt, agent_id, source)
        }

        fn bridge_ready(&self, run_id: &str) -> Result<bool, String> {
            let record = crate::session::record_via_host(run_id)?
                .ok_or_else(|| format!("run not found: {run_id}"))?;
            Ok(record.bridge_connected(&crate::config::model::now_rfc3339()))
        }

        fn enqueue_agent_control(
            &self,
            run_id: &str,
            model: Option<&str>,
            thinking_level: Option<&str>,
        ) -> Result<i64, String> {
            let mut payload = serde_json::Map::new();
            if let Some(model) = model {
                payload.insert("model".to_string(), json!(model));
            }
            if let Some(level) = thinking_level {
                payload.insert("thinkingLevel".to_string(), json!(level));
            }
            if payload.is_empty() {
                return Err("agent-control requires model or thinkingLevel".to_string());
            }
            crate::run::bridge::commands::enqueue(
                self,
                run_id,
                crate::run::agent_control::COMMAND_AGENT_CONTROL,
                &Value::Object(payload),
                &crate::config::model::now_rfc3339(),
            )
        }

        fn command_state(
            &self,
            run_id: &str,
            command_id: i64,
        ) -> Result<Option<CommandState>, String> {
            let status =
                crate::run::bridge::commands::CommandStore::status(self, run_id, command_id)?;
            Ok(status.map(|(status, error)| match status.as_str() {
                "done" => CommandState::Done,
                "failed" => CommandState::Failed(
                    error.unwrap_or_else(|| "agent-control failed".to_string()),
                ),
                _ => CommandState::Pending,
            }))
        }

        fn send(&self, run_id: &str, text: &str) -> Result<i64, String> {
            let sent = crate::run::bridge::send_via_host(&json!({
                "runId": run_id,
                "text": text,
            }))?;
            sent.get("commandId")
                .and_then(Value::as_i64)
                .ok_or_else(|| "run.send returned no commandId".to_string())
        }

        fn converge_task(&self, run_id: &str, reason: &str) -> Result<(), String> {
            crate::task::state::interrupt_running_tasks(self, run_id, reason);
            Ok(())
        }

        fn input_pty(&self, run_id: &str, text: &str) -> Result<(), String> {
            let record = crate::session::record_via_host(run_id)?
                .ok_or_else(|| format!("run not found: {run_id}"))?;
            if record.launch_mode == crate::session::model::LaunchMode::Structured {
                // structured run 没有 PTY；PTY 写入只允许作为人工 handoff，
                // 不得被编排当作执行/完成证据，故这里显性拒绝。
                return Err("input_pty: structured run has no PTY (handoff only)".to_string());
            }
            crate::session::input_via_pty(run_id, text, None)
        }

        fn interrupt(&self, run_id: &str) -> Result<(), String> {
            let record = crate::session::record_via_host(run_id)?
                .ok_or_else(|| format!("run not found: {run_id}"))?;
            if record.launch_mode == crate::session::model::LaunchMode::Structured {
                return crate::run::acp::cancel_via_host(run_id);
            }
            crate::session::input_via_pty(run_id, "", Some("ctrl+c"))
        }

        fn close(&self, run_id: &str) -> Result<(), String> {
            let record = crate::session::record_via_host(run_id)?
                .ok_or_else(|| format!("run not found: {run_id}"))?;
            if record.launch_mode == crate::session::model::LaunchMode::Structured {
                return crate::run::acp::close_via_host(run_id);
            }
            crate::actions::close_via_host(&json!({ "sessionId": run_id })).map(|_| ())
        }
    }

    impl EvidencePort for WasmHost {
        fn git_status(&self, working_dir: &str, timeout_secs: u64) -> Result<GitSnapshot, String> {
            snapshot(working_dir, timeout_secs)
        }

        fn run_command(
            &self,
            working_dir: &str,
            cwd: Option<&str>,
            argv: &[String],
            timeout_secs: u64,
        ) -> Result<CommandResult, String> {
            let (program, rest) = argv
                .split_first()
                .ok_or_else(|| "acceptance command is empty".to_string())?;
            let cwd = match cwd {
                Some(relative) => format!(
                    "{}/{}",
                    working_dir.trim_end_matches('/'),
                    relative.trim_matches('/')
                ),
                None => working_dir.to_string(),
            };
            let request = json!({
                "command": program,
                "args": rest,
                "cwd": cwd,
                "timeout_ms": timeout_secs.saturating_mul(1000),
            });
            let result = HostProcess::process_run_sync(self, &request.to_string())
                .map_err(|e| format!("acceptance command failed: {}", e.message))?;
            let combined = format!("{}{}", result.stdout, result.stderr);
            Ok(CommandResult {
                exit_code: result.exit_code,
                timed_out: result.timed_out,
                output_tail: tail(&combined, MAX_EVIDENCE_TAIL),
            })
        }

        fn last_assistant_text(&self, run_id: &str) -> Result<Option<String>, String> {
            let view = crate::run::events::list_via_host(&json!({
                "runId": run_id,
                "limit": 20000,
            }))?;
            let events = view["events"].as_array().cloned().unwrap_or_default();
            Ok(events
                .iter()
                .rev()
                .find(|event| event["kind"] == "assistant.text")
                .and_then(|event| event["payload"]["text"].as_str())
                .map(str::to_string))
        }
    }

    impl RuntimePort for WasmHost {
        fn project(&self, project_id: &str) -> Result<Option<ProjectInfo>, String> {
            use crate::project::store::ProjectStore;
            Ok(
                ProjectStore::get(self, project_id)?.map(|project| ProjectInfo {
                    name: project.name,
                    working_dir: project.working_dir,
                }),
            )
        }

        fn is_git_repo(&self, working_dir: &str) -> Result<bool, String> {
            Ok(crate::project::git::is_git_repo(self, working_dir))
        }

        fn tracked_files(&self, working_dir: &str, path: &str) -> Result<Vec<String>, String> {
            let stdout = run_git(
                working_dir,
                &["ls-files".to_string(), "--".to_string(), path.to_string()],
                super::evidence::GIT_SNAPSHOT_TIMEOUT_SECS,
            )?;
            Ok(stdout
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(str::to_string)
                .collect())
        }

        fn task_status(&self, run_id: &str) -> Result<Option<model::TaskStatus>, String> {
            task_status(run_id)
        }

        fn task_questions(&self, run_id: &str) -> Result<Option<Value>, String> {
            crate::task::state::read_task_questions(self, run_id)
        }

        fn run_active(&self, run_id: &str) -> Result<bool, String> {
            Ok(crate::session::record_via_host(run_id)?
                .map(|record| !record.status.is_terminal())
                .unwrap_or(false))
        }

        fn run_state(&self, run_id: &str) -> Result<super::recover::RunState, String> {
            Ok(match crate::session::record_via_host(run_id)? {
                None => super::recover::RunState::NotStarted,
                Some(record) if record.status.is_terminal() => super::recover::RunState::Ended,
                Some(_) => super::recover::RunState::Running,
            })
        }

        fn agent_ready(&self, agent_id: &str) -> Result<bool, String> {
            if crate::run::acp::supports_structured(agent_id) {
                // ACP agent 的「可用」= CLI 已安装 + adapter 已安装且版本匹配；
                // 只装 CLI 不能宣称可编排。
                return Ok(crate::run::acp::orchestratable(agent_id));
            }
            let state = crate::hub::invoke_command("agent.get-state", Value::Null)
                .map_err(|e| e.to_string())?;
            Ok(state["state"]["clis"][agent_id]["installed"] == Value::Bool(true))
        }

        fn agent_profiles(&self) -> Result<Vec<crate::agent_pool::model::AgentProfile>, String> {
            crate::agent_pool::list_profiles()
        }

        fn pty_slots(&self) -> Result<u8, String> {
            // structured run 不占 PTY 槽位（Q6）：它只受 orchestrator 的
            // 进程/并发上限约束；把 ACP 运行计入 PTY 余量会让终端派发被
            // 无关的 sidecar 挤掉。
            let active = crate::session::records_snapshot_via_host()?
                .iter()
                .filter(|record| {
                    !record.status.is_terminal()
                        && record.launch_mode == crate::session::model::LaunchMode::Terminal
                })
                .count() as u8;
            Ok(PTY_QUOTA
                .saturating_sub(RESERVED_PTY_SLOTS)
                .saturating_sub(active))
        }

        fn head_commit(&self, working_dir: &str) -> Result<String, String> {
            run_git(
                working_dir,
                &["rev-parse".to_string(), "HEAD".to_string()],
                super::evidence::GIT_SNAPSHOT_TIMEOUT_SECS,
            )
            .map(|stdout| stdout.trim().to_string())
        }
    }

    impl super::worktree::WorktreePort for WasmHost {
        fn project_head_commit(&self, project_root: &str) -> Result<String, String> {
            run_git(
                project_root,
                &["rev-parse".to_string(), "HEAD".to_string()],
                super::evidence::GIT_SNAPSHOT_TIMEOUT_SECS,
            )
            .map(|stdout| stdout.trim().to_string())
        }

        fn git_version(&self, project_root: &str) -> Result<super::worktree::GitVersion, String> {
            let stdout = run_git(
                project_root,
                &["--version".to_string()],
                super::evidence::GIT_SNAPSHOT_TIMEOUT_SECS,
            )?;
            super::worktree::parse_git_version(&stdout)
                .ok_or_else(|| format!("unrecognized git version output: {}", stdout.trim()))
        }

        fn create(
            &self,
            spec: &super::worktree::WorktreeSpec<'_>,
        ) -> Result<super::worktree::WorktreeRef, String> {
            let relative = super::worktree::worktree_path(spec.orchestration_id, spec.node_key)?;
            let absolute = super::worktree::join_project(spec.project_root, &relative);
            let branch =
                super::worktree::branch_name(spec.orchestration_id, spec.node_key, spec.readonly);
            let mut args = vec!["worktree".to_string(), "add".to_string()];
            match &branch {
                Some(branch) => {
                    args.push("-b".to_string());
                    args.push(branch.clone());
                }
                None => args.push("--detach".to_string()),
            }
            args.push(absolute);
            args.push(spec.base_commit.to_string());
            run_git(
                spec.project_root,
                &args,
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )?;
            Ok(super::worktree::WorktreeRef {
                path: relative,
                branch,
                base: spec.base_commit.to_string(),
            })
        }

        fn remove(&self, worktree_path: &str, force: bool) -> Result<(), String> {
            // 调用方传绝对路径：worktree 内的 `.git` 文件指向主仓库，可在其内移除自身。
            let mut args = vec!["worktree".to_string(), "remove".to_string()];
            if force {
                args.push("--force".to_string());
            }
            args.push(worktree_path.to_string());
            run_git(
                worktree_path,
                &args,
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )?;
            Ok(())
        }

        fn list(&self, project_root: &str) -> Result<Vec<String>, String> {
            let stdout = run_git(
                project_root,
                &[
                    "worktree".to_string(),
                    "list".to_string(),
                    "--porcelain".to_string(),
                ],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )?;
            Ok(stdout
                .lines()
                .filter_map(|line| line.strip_prefix("worktree "))
                .map(str::to_string)
                .collect())
        }

        fn snapshot_commit(&self, worktree_path: &str) -> Result<Option<String>, String> {
            let stdout = run_git(
                worktree_path,
                &["stash".to_string(), "create".to_string()],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )?;
            let commit = stdout.trim();
            if commit.is_empty() {
                Ok(None)
            } else {
                Ok(Some(commit.to_string()))
            }
        }

        fn merge_snapshot(&self, project_root: &str, commits: &[String]) -> Result<String, String> {
            if commits.len() < 2 {
                return Err("merge snapshot requires at least two commits".to_string());
            }
            let mut args = vec!["merge-tree".to_string(), "--write-tree".to_string()];
            args.extend(commits.iter().cloned());
            let stdout = run_git(
                project_root,
                &args,
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )?;
            let tree = stdout
                .lines()
                .next()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .ok_or_else(|| "merge-tree returned no tree".to_string())?;
            run_git(
                project_root,
                &[
                    "commit-tree".to_string(),
                    tree.to_string(),
                    "-m".to_string(),
                    "bedcode reviewer base".to_string(),
                ],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )
            .map(|commit| commit.trim().to_string())
        }

        fn bytes_used(&self, _worktree_path: &str) -> Result<Option<u64>, String> {
            // 宿主没有跨平台 du 原语；磁盘记账降级为「不可用」，不阻止派发。
            Ok(None)
        }

        fn diff_stat(&self, worktree_path: &str) -> Result<String, String> {
            run_git(
                worktree_path,
                &["diff".to_string(), "--stat".to_string()],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )
        }

        fn commit_all(&self, worktree_path: &str, message: &str) -> Result<String, String> {
            run_git(
                worktree_path,
                &["add".to_string(), "-A".to_string()],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )?;
            run_git(
                worktree_path,
                &["commit".to_string(), "-m".to_string(), message.to_string()],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )?;
            run_git(
                worktree_path,
                &["rev-parse".to_string(), "HEAD".to_string()],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )
            .map(|commit| commit.trim().to_string())
        }

        fn merge_branch(
            &self,
            project_root: &str,
            branch: &str,
            message: &str,
        ) -> Result<String, String> {
            run_git(
                project_root,
                &[
                    "merge".to_string(),
                    "--no-ff".to_string(),
                    branch.to_string(),
                    "-m".to_string(),
                    message.to_string(),
                ],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )?;
            run_git(
                project_root,
                &["rev-parse".to_string(), "HEAD".to_string()],
                super::evidence::GIT_SNAPSHOT_TIMEOUT_SECS,
            )
            .map(|commit| commit.trim().to_string())
        }

        fn delete_branch(&self, project_root: &str, branch: &str) -> Result<(), String> {
            if !branch.starts_with("bedcode/orch/") {
                return Err(format!(
                    "refusing to delete a branch outside `bedcode/orch/`: {branch}"
                ));
            }
            run_git(
                project_root,
                &["branch".to_string(), "-D".to_string(), branch.to_string()],
                super::worktree::GIT_CALL_TIMEOUT_MS / 1000,
            )
            .map(|_| ())
        }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) use wasm_commands::{
    ensure_schema, invoke_command, recover_on_activate, tick_due_via_host,
};

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn ensure_schema() -> Result<(), String> {
    Ok(())
}

#[cfg(not(target_arch = "wasm32"))]

pub(crate) fn recover_on_activate() {}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn invoke_command(
    _name: &str,
    _args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    Err("orchestration commands are only available in the wasm host".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn tick_due_via_host(_now: &str) -> Result<serde_json::Value, String> {
    Err("orchestration due tick is only available in the wasm host".to_string())
}

#[cfg(test)]
mod tests;
