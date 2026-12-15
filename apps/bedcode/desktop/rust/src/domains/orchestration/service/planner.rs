//! 自动计划（planner run）编排。

use super::*;

// ==================== 自动计划（planner run） ====================

/// 专用编排 skill：静态契约住 `skill/orchestration-planner.md`（可单独评审 / 演进），
/// 动态 roster 与任务在调用时拼在后面。skill 是「让 AI 编排」的唯一指令真源，
/// Rust 里不再复制一份 JSON schema。
pub(crate) const PLANNER_SKILL: &str = include_str!("../skill/orchestration-planner.md");

pub(crate) fn planner_roster(profiles: &[AgentProfile]) -> Value {
    let agents: Vec<Value> = profiles
        .iter()
        .filter(|profile| {
            profile.enabled
                && crate::orchestration::capability::orchestratable(
                    crate::orchestration::capability::capabilities_for(&profile.cli),
                )
        })
        .map(|profile| {
            json!({
                "id": profile.id,
                "name": profile.name,
                "cli": profile.cli,
                "model": profile.model,
                "thinkingLevel": profile.thinking_level,
                "tags": profile.tags,
                "specialties": profile.specialties,
                "description": profile.description,
            })
        })
        .collect();
    json!({ "agents": agents })
}

pub(crate) fn planner_prompt(record: &OrchestrationRecord, profiles: &[AgentProfile]) -> String {
    let roster = serde_json::to_string_pretty(&planner_roster(profiles))
        .unwrap_or_else(|_| "{\"agents\":[]}".to_string());
    format!(
        "[BEDCODE ORCHESTRATION SKILL v1]\n\
         {PLANNER_SKILL}\n\n\
         [ROSTER]\n{roster}\n\n\
         [TASK]\n\
         title: {}\n\
         goal: {}\n",
        record.title, record.goal
    )
}

pub(crate) fn truncate_planner_output(text: &str) -> String {
    if text.len() <= PLANNER_OUTPUT_MAX_BYTES {
        return text.to_string();
    }
    let mut end = PLANNER_OUTPUT_MAX_BYTES;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…[truncated]", &text[..end])
}

/// 从模型输出提取计划 JSON：剥代码围栏 → 首个 `{` 到最后一个 `}`。
pub(crate) fn extract_plan(text: &str) -> Option<Plan> {
    let trimmed = text.trim();
    let unfenced = if trimmed.starts_with("```") {
        let body = trimmed
            .split_once('\n')
            .map(|(_, body)| body)
            .unwrap_or(trimmed);
        body.rsplit_once("```")
            .map(|(body, _)| body)
            .unwrap_or(body)
            .trim()
    } else {
        trimmed
    };
    let start = unfenced.find('{')?;
    let end = unfenced.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str(&unfenced[start..=end]).ok()
}

pub(crate) fn close_planner_run(ports: &impl RuntimePort, record: &mut OrchestrationRecord) {
    if let Some(run_id) = record.planner_run_id.clone() {
        let _ = ports.close(&run_id);
    }
    record.planner_command_id = None;
    record.planner_control_command_id = None;
    record.planner_dispatched_at = None;
}

pub(crate) fn planner_fail(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    reason: ReasonCode,
    detail: &str,
    now: &str,
) -> Result<(), String> {
    record.status = OrchestrationStatus::Draft;
    record.failure_reason = Some(reason);
    record.updated_at = now.to_string();
    close_planner_run(ports, record);
    store.put(record)?;
    append_event(
        store,
        &record.id,
        EventKind::Note,
        None,
        None,
        json!({ "status": "draft", "reason": reason.as_str(), "detail": detail }),
        now,
    )?;
    Ok(())
}

pub(crate) fn finish_planner_output(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    text: &str,
    now: &str,
) -> Result<(), String> {
    let Some(mut plan) = extract_plan(text) else {
        // 非法输出只记错误退回 Draft：上一版可用计划与节点投影保留，
        // 用户仍可从旧计划批准执行或手动编辑。
        record.plan_error = Some(vec![PlanError {
            code: PlanErrorCode::PlannerInvalidJson.as_str().to_string(),
            node_key: None,
            message: "planner output is not a valid plan JSON object".to_string(),
        }]);
        record.planner_output = Some(truncate_planner_output(text));
        return planner_fail(
            store,
            ports,
            record,
            ReasonCode::PlannerInvalidJson,
            "planner output is not a valid plan JSON object",
            now,
        );
    };

    let profiles = ports.agent_profiles()?;
    let bind_errors = plan::bind_agents(&mut plan, &profiles);
    let validation = if bind_errors.is_empty() {
        plan::validate(&plan, PlanMode::Auto)
    } else {
        Err(bind_errors)
    };
    match validation {
        Ok(()) => {
            record.plan = Some(plan.clone());
            // 重规划可能复用节点键：旧 attempt 的证据与派发占位必须清除。
            store.reset_execution_plane(&record.id)?;
            store.replace_nodes(&record.id, &nodes_from_plan(&record.id, &plan))?;
            record.status = OrchestrationStatus::AwaitingApproval;
            record.plan_error = None;
            record.planner_output = None;
            record.failure_reason = None;
            record.max_parallel = plan.max_parallel;
            record.budget.max_dispatches = max_dispatches(&plan);
            record.updated_at = now.to_string();
            close_planner_run(ports, record);
            store.put(record)?;
            append_event(
                store,
                &record.id,
                EventKind::PlanSaved,
                None,
                None,
                json!({ "planRev": record.plan_rev, "source": "planner" }),
                now,
            )?;
            if record.require_approval {
                return Ok(());
            }
            // 参数化的人工确认：关闭时校验通过即自动批准并尝试开始；开始检查
            //（工作树脏 / CLI 未装）失败则退回 awaiting-approval，计划不丢。
            record.approved_at = Some(now.to_string());
            record.approved_plan_rev = Some(record.plan_rev);
            record.updated_at = now.to_string();
            store.put(record)?;
            append_event(
                store,
                &record.id,
                EventKind::Approved,
                None,
                None,
                json!({ "planRev": record.plan_rev, "source": "auto" }),
                now,
            )?;
            match begin_execution(store, ports, record, &plan, now) {
                Ok(()) => Ok(()),
                Err(error) => {
                    let reason = error
                        .split(':')
                        .next()
                        .and_then(ReasonCode::from_wire)
                        .unwrap_or(ReasonCode::AutoStartFailed);
                    record.status = OrchestrationStatus::AwaitingApproval;
                    record.failure_reason = Some(reason);
                    record.updated_at = now.to_string();
                    store.put(record)?;
                    append_event(
                        store,
                        &record.id,
                        EventKind::Note,
                        None,
                        None,
                        json!({
                            "status": "awaiting-approval",
                            "reason": reason.as_str(),
                            "detail": error,
                            "source": "auto-start",
                        }),
                        now,
                    )?;
                    Ok(())
                }
            }
        }
        Err(errors) => {
            record.plan = Some(plan);
            store.reset_execution_plane(&record.id)?;
            store.replace_nodes(&record.id, &[])?;
            record.status = OrchestrationStatus::Draft;
            record.plan_error = Some(errors);
            record.planner_output = Some(truncate_planner_output(text));
            record.updated_at = now.to_string();
            close_planner_run(ports, record);
            store.put(record)?;
            append_event(
                store,
                &record.id,
                EventKind::PlanInvalid,
                None,
                None,
                json!({ "planRev": record.plan_rev, "source": "planner" }),
                now,
            )?;
            Ok(())
        }
    }
}

pub(crate) fn tick_planner(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    now: &str,
) -> Result<(), String> {
    let Some(run_id) = record.planner_run_id.clone() else {
        return planner_fail(
            store,
            ports,
            record,
            ReasonCode::PlannerFailed,
            "planner run id is missing",
            now,
        );
    };

    if record.planner_command_id.is_none() {
        let profiles = ports.agent_profiles()?;
        let work_order = planner_prompt(record, &profiles);
        let agent = record
            .planner_agent_id
            .as_deref()
            .ok_or_else(|| fail(ReasonCode::PlannerFailed, "planner CLI is missing"))?;
        let request = DispatchRequest {
            project_id: &record.project_id,
            agent_id: agent,
            profile: record.planner_agent.as_ref(),
            control_command_id: record.planner_control_command_id,
            work_order: &work_order,
            run_id: Some(&run_id),
            task_row_created: record.planner_task_row_created,
            command_id: None,
            dispatched_at_ms: ms(record.planner_dispatched_at.as_deref()),
            now_ms: now_ms(now)?,
            bridge_timeout_ms: BRIDGE_TIMEOUT_MS,
        };
        return match dispatch::dispatch(ports, &request) {
            Ok(DispatchOutcome::WaitingForBridge { .. }) => Ok(()),
            Ok(DispatchOutcome::WaitingForProfile { command_id, .. }) => {
                record.planner_control_command_id = Some(command_id);
                record.updated_at = now.to_string();
                store.put(record)?;
                Ok(())
            }
            Ok(DispatchOutcome::Sent { command_id, .. })
            | Ok(DispatchOutcome::AlreadySent { command_id, .. }) => {
                record.planner_command_id = Some(command_id);
                record.updated_at = now.to_string();
                store.put(record)?;
                Ok(())
            }
            Err(error) => planner_fail(
                store,
                ports,
                record,
                dispatch_error_reason(&error),
                &dispatch_error_detail(&error),
                now,
            ),
        };
    }

    match ports.task_status(&run_id)? {
        Some(TaskStatus::Completed) => {
            let text = ports.last_assistant_text(&run_id)?.unwrap_or_default();
            finish_planner_output(store, ports, record, &text, now)
        }
        Some(TaskStatus::Interrupted) => planner_fail(
            store,
            ports,
            record,
            ReasonCode::AgentInterrupted,
            "planner run was interrupted",
            now,
        ),
        _ => {
            let current = now_ms(now)?;
            if let Some(dispatched) = ms(record.planner_dispatched_at.as_deref()) {
                if current - dispatched > (PLANNER_TIMEOUT_SECS as i64) * 1000 {
                    return planner_fail(
                        store,
                        ports,
                        record,
                        ReasonCode::TaskTimeout,
                        "planner run exceeded its wall clock",
                        now,
                    );
                }
            }
            Ok(())
        }
    }
}
