//! 编排命令面：创建 / 规划 / 审批 / 启动 / 暂停 / 取消 / 重试 / 跳过。

use super::*;

// ==================== 命令 ====================

/// 解析编排 Agent：必须是池里启用的、声明可编排的、桥接可用的成员。
/// 自动模式缺省不可用（不再回退 pi）；手动模式可以不指定。
pub(crate) fn resolve_orchestrator(
    ports: &impl RuntimePort,
    id: Option<&str>,
    required: bool,
) -> Result<Option<AgentProfile>, String> {
    let id = id.map(str::trim).filter(|value| !value.is_empty());
    let Some(id) = id else {
        if required {
            return Err(fail(
                ReasonCode::AgentNotReady,
                PLANNER_ORCHESTRATOR_REQUIRED,
            ));
        }
        return Ok(None);
    };
    let profile = ports
        .agent_profiles()?
        .into_iter()
        .find(|profile| profile.id == id)
        .ok_or_else(|| {
            fail(
                ReasonCode::AgentUnsupported,
                format!("orchestrator `{id}` is not in the agent pool"),
            )
        })?;
    if !profile.enabled {
        return Err(fail(
            ReasonCode::AgentNotReady,
            format!("orchestrator `{}` is disabled", profile.name),
        ));
    }
    let capabilities = crate::orchestration::capability::capabilities_for(&profile.cli);
    if !crate::orchestration::capability::orchestratable(capabilities) {
        let hint = if crate::run::acp::supports_structured(&profile.cli) {
            crate::run::acp::repair_hint(&profile.cli)
        } else {
            "bridge requires a platform bridge asset".to_string()
        };
        return Err(fail(
            ReasonCode::AgentUnsupported,
            format!(
                "orchestrator `{}` uses `{}`, which is not orchestratable: {hint}",
                profile.name, profile.cli
            ),
        ));
    }
    if !ports.agent_ready(&profile.cli)? {
        return Err(fail(
            ReasonCode::AgentNotReady,
            format!("agent CLI `{}` is not installed", profile.cli),
        ));
    }
    Ok(Some(profile))
}

pub(crate) fn create(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    input: CreateInput,
    now: &str,
) -> Result<Value, String> {
    let title = input.title.trim();
    let goal = input.goal.trim();
    if title.is_empty() {
        return Err(fail(ReasonCode::PlanInvalid, "title must not be empty"));
    }
    if goal.is_empty() {
        return Err(fail(ReasonCode::PlanInvalid, "goal must not be empty"));
    }
    if ports.project(&input.project_id)?.is_none() {
        return Err(fail(
            ReasonCode::RunStartFailed,
            format!("project `{}` does not exist", input.project_id),
        ));
    }
    let orchestrator = resolve_orchestrator(
        ports,
        input.orchestrator_agent_id.as_deref(),
        input.mode == PlanMode::Auto,
    )?;

    let mut record = OrchestrationRecord {
        id: input.id,
        project_id: input.project_id,
        title: title.to_string(),
        goal: goal.to_string(),
        mode: input.mode,
        template_id: None,
        require_approval: input.require_approval,
        orchestrator_agent_id: orchestrator.as_ref().map(|profile| profile.id.clone()),
        status: OrchestrationStatus::Draft,
        plan: None,
        plan_rev: 1,
        plan_error: None,
        planner_output: None,
        max_parallel: 2,
        budget: Budget {
            max_wall_seconds: DEFAULT_MAX_WALL_SECS,
            max_dispatches: 0,
        },
        planner_run_id: None,
        planner_agent_id: None,
        planner_agent: None,
        planner_command_id: None,
        planner_control_command_id: None,
        planner_dispatched_at: None,
        planner_task_row_created: false,
        approved_at: None,
        approved_plan_rev: None,
        failure_reason: None,
        created_at: now.to_string(),
        updated_at: now.to_string(),
        started_at: None,
        ended_at: None,
        base_commit: None,
        worktree_max_count: 20,
        worktree_max_bytes: 2 * 1024 * 1024 * 1024,
        gate_policy: GatePolicy::Off,
        gate_policy_confirmed_at: None,
        limits: None,
        context_mode: ContextMode::Fresh,
        fork_sessions_limit: 1,
        fork_sessions_used: 0,
        priority: 0,
        weight: 1,
        dispatches_used: 0,
        realtime_degraded: true,
    };
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Created,
        None,
        None,
        json!({}),
        now,
    )?;

    if let Some(plan) = input.plan {
        let mode = record.mode;
        let profiles = ports.agent_profiles()?;
        let validation = apply_plan(store, &mut record, plan, mode, &profiles, now)?;
        record.updated_at = now.to_string();
        store.put(&record)?;
        match validation {
            Ok(()) => append_event(
                store,
                &record.id,
                EventKind::PlanSaved,
                None,
                None,
                json!({ "planRev": record.plan_rev }),
                now,
            )?,
            Err(errors) => append_event(
                store,
                &record.id,
                EventKind::PlanInvalid,
                None,
                None,
                json!({ "planRev": record.plan_rev, "errors": errors }),
                now,
            )?,
        };
    }
    Ok(receipt(&record))
}

/// 由已有编排创建任务：复制模板计划，注入任务输入，自动批准并尝试开始。
///
/// 模板只提供工作流形状（节点 / 依赖 / 写集 / 验收）；项目沿用模板项目。
/// 计划校验失败时任务保留在详情页（可编辑计划）；启动检查失败时退回
/// `awaiting-approval` 并把原因写进 `startError`，由前端显性提示。
pub(crate) fn create_task(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    input: CreateTaskInput,
    now: &str,
) -> Result<Value, String> {
    let title = input.title.trim();
    let goal = input.goal.trim();
    if title.is_empty() {
        return Err(fail(ReasonCode::PlanInvalid, "title must not be empty"));
    }
    if goal.is_empty() {
        return Err(fail(ReasonCode::PlanInvalid, "goal must not be empty"));
    }

    let template = load(store, &input.template_id)?;
    if template.template_id.is_some() {
        return Err(fail(
            ReasonCode::PlanInvalid,
            "template must be an orchestration, not a task",
        ));
    }
    if !plan_error_is_empty(&template) {
        return Err(fail(
            ReasonCode::PlanInvalid,
            "template plan has validation errors",
        ));
    }
    let Some(mut plan) = template.plan.clone() else {
        return Err(fail(
            ReasonCode::PlanInvalid,
            "template has no plan; generate or edit the orchestration plan first",
        ));
    };
    if ports.project(&template.project_id)?.is_none() {
        return Err(fail(
            ReasonCode::RunStartFailed,
            format!("project `{}` does not exist", template.project_id),
        ));
    }
    let template_id = template.id.clone();

    plan.title = title.to_string();
    plan.goal = goal.to_string();
    // 节点 prompt 是模板计划里内嵌的工作单：模板目标出现在 prompt 里时替换成
    // 任务目标，否则把任务目标补在最前面。否则节点仍按模板的旧目标执行。
    let template_goal = template.goal.trim();
    if !template_goal.is_empty() {
        for node in &mut plan.nodes {
            if node.prompt.contains(template_goal) {
                node.prompt = node.prompt.replace(template_goal, goal);
            } else {
                node.prompt = format!("[任务目标] {goal}\n\n{}", node.prompt);
            }
        }
    }

    let mut record = OrchestrationRecord {
        id: input.id,
        project_id: template.project_id.clone(),
        title: title.to_string(),
        goal: goal.to_string(),
        mode: template.mode,
        template_id: Some(template_id.clone()),
        require_approval: false,
        orchestrator_agent_id: template.orchestrator_agent_id.clone(),
        status: OrchestrationStatus::Draft,
        plan: None,
        plan_rev: 1,
        plan_error: None,
        planner_output: None,
        max_parallel: template.max_parallel,
        budget: Budget {
            max_wall_seconds: template.budget.max_wall_seconds,
            max_dispatches: 0,
        },
        planner_run_id: None,
        planner_agent_id: None,
        planner_agent: None,
        planner_command_id: None,
        planner_control_command_id: None,
        planner_dispatched_at: None,
        planner_task_row_created: false,
        approved_at: None,
        approved_plan_rev: None,
        failure_reason: None,
        created_at: now.to_string(),
        updated_at: now.to_string(),
        started_at: None,
        ended_at: None,
        base_commit: None,
        worktree_max_count: template.worktree_max_count,
        worktree_max_bytes: template.worktree_max_bytes,
        gate_policy: template.gate_policy,
        gate_policy_confirmed_at: template.gate_policy_confirmed_at.clone(),
        limits: template.limits.clone(),
        context_mode: template.context_mode,
        fork_sessions_limit: template.fork_sessions_limit,
        fork_sessions_used: 0,
        priority: template.priority,
        weight: template.weight,
        dispatches_used: 0,
        realtime_degraded: true,
    };
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Created,
        None,
        None,
        json!({ "templateId": template_id }),
        now,
    )?;

    let profiles = ports.agent_profiles()?;
    let mode = record.mode;
    let validation = apply_plan(store, &mut record, plan, mode, &profiles, now)?;
    record.updated_at = now.to_string();
    store.put(&record)?;
    match validation {
        Ok(()) => {
            append_event(
                store,
                &record.id,
                EventKind::PlanSaved,
                None,
                None,
                json!({
                    "planRev": record.plan_rev,
                    "source": "template",
                    "templateId": template_id,
                }),
                now,
            )?;
        }
        Err(errors) => {
            append_event(
                store,
                &record.id,
                EventKind::PlanInvalid,
                None,
                None,
                json!({ "planRev": record.plan_rev, "errors": errors }),
                now,
            )?;
            return Ok(json!({
                "id": record.id,
                "status": record.status.as_str(),
                "planError": record.plan_error,
                "startError": Value::Null,
            }));
        }
    }

    // 模板计划是已经定稿的工作流，任务不需要再走人工批准：记录批准后直接开始。
    record.approved_at = Some(now.to_string());
    record.approved_plan_rev = Some(record.plan_rev);
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Approved,
        None,
        None,
        json!({ "planRev": record.plan_rev, "source": "template" }),
        now,
    )?;

    let plan = record
        .plan
        .clone()
        .ok_or_else(|| fail(ReasonCode::PlanInvalid, "plan is missing"))?;
    match begin_execution(store, ports, &mut record, &plan, now) {
        Ok(()) => Ok(json!({
            "id": record.id,
            "status": record.status.as_str(),
            "planError": record.plan_error,
            "startError": Value::Null,
        })),
        Err(error) => {
            let reason = error
                .split(':')
                .next()
                .and_then(ReasonCode::from_wire)
                .unwrap_or(ReasonCode::AutoStartFailed);
            record.failure_reason = Some(reason);
            record.updated_at = now.to_string();
            store.put(&record)?;
            append_event(
                store,
                &record.id,
                EventKind::Note,
                None,
                None,
                json!({
                    "status": record.status.as_str(),
                    "reason": reason.as_str(),
                    "detail": error,
                    "source": "task-start",
                }),
                now,
            )?;
            Ok(json!({
                "id": record.id,
                "status": record.status.as_str(),
                "planError": record.plan_error,
                "startError": error,
            }))
        }
    }
}

/// 自动计划：启动 planner run（Draft / AwaitingApproval → Planning）。
///
/// 计划产出由 tick 消费：task status completed → 取最后一条 assistant.text →
/// 解析 + 校验 → `awaiting_approval`（合法）或 `draft + plan_error`（不合法）。
/// 本命令只负责起 run / 建任务行 / 记录 planner 状态，不等待模型输出。
pub(crate) fn start_planning(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    agent_profile_id: Option<&str>,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if record.mode != PlanMode::Auto {
        return Err(fail(
            ReasonCode::PlanInvalid,
            "orchestration is manual; auto planning is not available",
        ));
    }
    if !matches!(
        record.status,
        OrchestrationStatus::Draft
            | OrchestrationStatus::AwaitingApproval
            | OrchestrationStatus::Paused
    ) {
        return Err(fail(
            ReasonCode::PlanInvalid,
            format!("orchestration is {}", record.status.as_str()),
        ));
    }
    if let Some(profile_id) = agent_profile_id
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        record.orchestrator_agent_id = Some(profile_id.to_string());
    }
    let orchestrator = resolve_orchestrator(ports, record.orchestrator_agent_id.as_deref(), true)?
        .ok_or_else(|| fail(ReasonCode::AgentNotReady, PLANNER_ORCHESTRATOR_REQUIRED))?;
    let agent = orchestrator.cli.clone();
    if ports.project(&record.project_id)?.is_none() {
        return Err(fail(ReasonCode::RunStartFailed, "project does not exist"));
    }
    let profiles = ports.agent_profiles()?;

    let run_id = ports
        .start_run(&record.project_id, &agent)
        .map_err(|error| fail(ReasonCode::RunStartFailed, error))?;
    let prompt = planner_prompt(&record, &profiles);
    if let Err(error) = ports.create_task_row(&run_id, &prompt, &agent, "orchestration-planner") {
        let _ = ports.close(&run_id);
        return Err(fail(ReasonCode::StatusUnknown, error));
    }

    record.status = OrchestrationStatus::Planning;
    record.plan_rev += 1;
    record.approved_at = None;
    record.approved_plan_rev = None;
    record.plan_error = None;
    record.planner_output = None;
    record.failure_reason = None;
    record.planner_run_id = Some(run_id.clone());
    record.planner_agent_id = Some(agent.clone());
    record.planner_agent = Some(orchestrator.snapshot());
    record.planner_command_id = None;
    record.planner_control_command_id = None;
    record.planner_dispatched_at = Some(now.to_string());
    record.planner_task_row_created = true;
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Note,
        None,
        None,
        json!({
            "status": "planning",
            "agentId": agent,
            "agentRef": record.orchestrator_agent_id,
            "runId": run_id,
        }),
        now,
    )?;
    Ok(receipt(&record))
}

pub(crate) fn update_plan(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    plan: &Plan,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if !matches!(
        record.status,
        OrchestrationStatus::Draft | OrchestrationStatus::AwaitingApproval
    ) {
        return Err(fail(
            ReasonCode::PlanInvalid,
            "plan can only be edited in draft / awaiting-approval",
        ));
    }
    record.plan_rev += 1;
    record.approved_at = None;
    record.approved_plan_rev = None;
    let mode = record.mode;
    let profiles = ports.agent_profiles()?;
    let validation = apply_plan(store, &mut record, plan.clone(), mode, &profiles, now)?;
    record.updated_at = now.to_string();
    store.put(&record)?;
    match validation {
        Ok(()) => append_event(
            store,
            &record.id,
            EventKind::PlanSaved,
            None,
            None,
            json!({ "planRev": record.plan_rev }),
            now,
        )?,
        Err(errors) => append_event(
            store,
            &record.id,
            EventKind::PlanInvalid,
            None,
            None,
            json!({ "planRev": record.plan_rev, "errors": errors }),
            now,
        )?,
    };
    Ok(receipt(&record))
}

pub(crate) fn approve(store: &impl OrchStore, id: &str, now: &str) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if record.status != OrchestrationStatus::AwaitingApproval {
        return Err(fail(
            ReasonCode::ApprovalRequired,
            format!(
                "orchestration is {}; plan must be awaiting approval",
                record.status.as_str()
            ),
        ));
    }
    let plan = record
        .plan
        .clone()
        .ok_or_else(|| fail(ReasonCode::PlanInvalid, "plan is missing"))?;
    if !plan_error_is_empty(&record) {
        return Err(fail(ReasonCode::PlanInvalid, "plan has validation errors"));
    }
    plan::validate(&plan, record.mode).map_err(|errors| {
        fail(
            ReasonCode::PlanInvalid,
            format!("plan validation failed: {} error(s)", errors.len()),
        )
    })?;
    if record.approved() {
        return Ok(receipt(&record));
    }
    record.approved_at = Some(now.to_string());
    record.approved_plan_rev = Some(record.plan_rev);
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Approved,
        None,
        None,
        json!({ "planRev": record.plan_rev }),
        now,
    )?;
    Ok(receipt(&record))
}

pub(crate) fn start(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if record.status != OrchestrationStatus::AwaitingApproval {
        return Err(fail(
            ReasonCode::PlanInvalid,
            format!("orchestration is {}", record.status.as_str()),
        ));
    }
    let plan = record
        .plan
        .clone()
        .ok_or_else(|| fail(ReasonCode::PlanInvalid, "plan is missing"))?;
    if !record.approved() {
        return Err(fail(
            ReasonCode::ApprovalRequired,
            "plan revision is not approved",
        ));
    }
    plan::validate(&plan, record.mode).map_err(|errors| {
        fail(
            ReasonCode::PlanInvalid,
            format!("plan validation failed: {} error(s)", errors.len()),
        )
    })?;
    begin_execution(store, ports, &mut record, &plan, now)?;
    Ok(receipt(&record))
}

/// 把已批准计划推进到 Running（工程 / git / CLI 就绪检查 + Started 事件）。
///
/// 自动批准路径也复用这里：检查失败时调用方可以退回 AwaitingApproval，
/// 让用户修好工作树后手动开始，而不是把计划丢掉。
pub(crate) fn begin_execution(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    plan: &Plan,
    now: &str,
) -> Result<(), String> {
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    if !ports.is_git_repo(&project.working_dir)? {
        return Err(fail(
            ReasonCode::ProjectNotGit,
            format!("`{}` is not a git repository", project.working_dir),
        ));
    }
    // `.bedcode/` 是编排产物目录：被 git 跟踪会把 worktree / 证据污染进用户仓库。
    let tracked = ports.tracked_files(&project.working_dir, ".bedcode")?;
    if !tracked.is_empty() {
        return Err(fail(
            ReasonCode::WorktreeProjectDirty,
            format!(
                "`.bedcode` is tracked by git ({} file(s)); ignore it before starting",
                tracked.len()
            ),
        ));
    }
    let snapshot = ports
        .git_status(&project.working_dir, GIT_SNAPSHOT_TIMEOUT_SECS)
        .map_err(|error| fail(ReasonCode::WorkingTreeDirty, error))?;
    let dirty: Vec<String> = snapshot
        .files
        .keys()
        .filter(|path| !is_integration_path(path))
        .cloned()
        .collect();
    if !dirty.is_empty() {
        return Err(fail(
            ReasonCode::WorkingTreeDirty,
            format!("working tree is dirty: {}", dirty.join(", ")),
        ));
    }

    let mut checked: Vec<String> = Vec::new();
    for node in &plan.nodes {
        let agent = node.agent.as_ref().ok_or_else(|| {
            fail(
                ReasonCode::PlanInvalid,
                format!("node `{}` has no resolved agent snapshot", node.key),
            )
        })?;
        if checked.contains(&agent.cli) {
            continue;
        }
        if !ports.agent_ready(&agent.cli)? {
            return Err(fail(
                ReasonCode::AgentNotReady,
                format!("agent `{}` is not ready", agent.cli),
            ));
        }
        checked.push(agent.cli.clone());
    }

    record.base_commit = Some(ports.head_commit(&project.working_dir).map_err(|error| {
        fail(
            ReasonCode::RunStartFailed,
            format!("resolve base commit failed: {error}"),
        )
    })?);
    record.status = OrchestrationStatus::Running;
    record.started_at = Some(now.to_string());
    record.ended_at = None;
    record.failure_reason = None;
    record.budget.max_dispatches = max_dispatches(plan);
    record.updated_at = now.to_string();
    store.put(record)?;
    append_event(
        store,
        &record.id,
        EventKind::Started,
        None,
        None,
        json!({ "planRev": record.plan_rev }),
        now,
    )?;
    Ok(())
}

pub(crate) fn pause(store: &impl OrchStore, id: &str, now: &str) -> Result<Value, String> {
    let mut record = load(store, id)?;
    match record.status {
        OrchestrationStatus::Running => {
            record.status = OrchestrationStatus::Pausing;
            record.updated_at = now.to_string();
            store.put(&record)?;
            append_event(
                store,
                &record.id,
                EventKind::Pausing,
                None,
                None,
                json!({}),
                now,
            )?;
        }
        OrchestrationStatus::Pausing | OrchestrationStatus::Paused => {}
        other => {
            return Err(fail(
                ReasonCode::PlanInvalid,
                format!("cannot pause orchestration in status {}", other.as_str()),
            ))
        }
    }
    Ok(receipt(&record))
}

pub(crate) fn resume(store: &impl OrchStore, id: &str, now: &str) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if record.status != OrchestrationStatus::Paused {
        return Err(fail(
            ReasonCode::PlanInvalid,
            format!(
                "orchestration is {}; only paused can resume",
                record.status.as_str()
            ),
        ));
    }
    record.status = OrchestrationStatus::Running;
    record.failure_reason = None;
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Resumed,
        None,
        None,
        json!({}),
        now,
    )?;
    Ok(receipt(&record))
}

/// 取消门控（不删行，保留可查）：编排级或指定节点级。
pub(crate) fn cancel_gates(
    store: &impl OrchStore,
    orchestration_id: &str,
    node_key: Option<&str>,
    reason: &str,
    now: &str,
) -> Result<(), String> {
    for gate in store.open_gates(orchestration_id)? {
        if let Some(node_key) = node_key {
            if gate.node_key != node_key {
                continue;
            }
        }
        if store.cancel_gate(&gate.id, now)? {
            append_event(
                store,
                orchestration_id,
                EventKind::GateCancelled,
                Some(&gate.node_key),
                Some(gate.attempt),
                json!({ "gateId": gate.id, "reason": reason }),
                now,
            )?;
        }
    }
    Ok(())
}

pub(crate) fn cancel(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if is_terminal(record.status) {
        return Ok(receipt(&record));
    }
    // Planning 的 planner run 不归 tick 收敛（tick_one 只对 Planning 跑
    // tick_planner）；取消时必须在这里收敛任务行并关闭 CLI 会话，否则它一直
    // 占着 PTY 槽直到用户重启宿主（M1）。
    if record.status == OrchestrationStatus::Planning {
        if let Some(run_id) = record.planner_run_id.clone() {
            let _ = ports.converge_task(&run_id, "orchestration-cancelled");
        }
        close_planner_run(ports, &mut record);
    }
    record.status = OrchestrationStatus::Cancelling;
    record.updated_at = now.to_string();
    store.put(&record)?;
    cancel_gates(store, id, None, "orchestration-cancelled", now)?;
    append_event(
        store,
        &record.id,
        EventKind::Cancelling,
        None,
        None,
        json!({}),
        now,
    )?;
    Ok(receipt(&record))
}

pub(crate) fn retry_node(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    node_key: &str,
    force: bool,
    acknowledge: Option<&str>,
    now: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    if record.status != OrchestrationStatus::Paused {
        return Err(fail(
            ReasonCode::NodeFailed,
            "orchestration must be paused before retrying a node",
        ));
    }
    let mut node = store.get_node(id, node_key)?.ok_or_else(|| {
        fail(
            ReasonCode::StatusUnknown,
            format!("node `{node_key}` not found"),
        )
    })?;
    if node.status != NodeStatus::Failed {
        return Err(fail(
            ReasonCode::NodeFailed,
            format!("node `{node_key}` is not failed"),
        ));
    }

    let normal_retry = node.retryable && node.attempt < node.max_attempts;
    if !normal_retry {
        // 一次性超限：只允许再跑一次，不改 maxAttempts、不绕过预算。
        if node.attempt_overrun > 0 {
            return Err(fail(
                ReasonCode::ForceAttemptFailed,
                format!("node `{node_key}` already used its overrun attempt"),
            ));
        }
        if !force {
            let reason = if !node.retryable {
                ReasonCode::NotRetryable
            } else {
                ReasonCode::AttemptsExhausted
            };
            return Err(fail(
                reason,
                format!(
                    "node `{node_key}` needs force + acknowledge to retry (attempt {}/{} )",
                    node.attempt, node.max_attempts
                ),
            ));
        }
        let expected = node
            .failure_reason
            .map(|reason| format!("retry-despite-{}", reason.as_str()));
        if acknowledge != expected.as_deref() {
            return Err(fail(
                ReasonCode::NotRetryable,
                format!(
                    "force requires acknowledge `{}`",
                    expected.as_deref().unwrap_or("retry-despite-<reason-code>")
                ),
            ));
        }
        if record.dispatches_used >= record.budget.max_dispatches {
            return Err(fail(
                ReasonCode::BudgetExceeded,
                format!(
                    "dispatch budget exhausted ({}/{})",
                    record.dispatches_used, record.budget.max_dispatches
                ),
            ));
        }
        if !store.grant_attempt_overrun(id, node_key)? {
            return Err(fail(
                ReasonCode::ForceAttemptFailed,
                format!("node `{node_key}` already used its overrun attempt"),
            ));
        }
        node.attempt_overrun = 1;
        append_event(
            store,
            &record.id,
            EventKind::AttemptsExceededByUser,
            Some(&node.key),
            Some(node.attempt.saturating_add(1)),
            json!({
                "nodeKey": node.key,
                "fromAttempt": node.attempt,
                "maxAttempts": node.max_attempts,
                "reason": node.failure_reason.map(|reason| reason.as_str()),
                "overrun": 1,
            }),
            now,
        )?;
    }
    if let Some(run_id) = node.run_id.clone() {
        if ports.run_active(&run_id)? {
            // 正常路径下 fail_node 已收敛旧 run；这里兜底，避免「旧进程还在写、
            // 新 attempt 又派发」的并发窗口。
            let _ = ports.converge_task(&run_id, "node-retry");
            let _ = ports.interrupt(&run_id);
            if let Err(detail) = ports.close(&run_id) {
                // close 失败不挡重试，但必须可见：旧进程可能仍在写。
                append_event(
                    store,
                    &record.id,
                    EventKind::Note,
                    Some(&node.key),
                    None,
                    json!({ "reason": "retry-close-degraded", "runId": run_id, "detail": detail }),
                    now,
                )?;
            }
        }
        // 旧 run 已收敛（或已执行收敛兜底）：重试必须换新 run。保留 run_id
        // 会让新 attempt 复用已关闭的 run，prompt 发进死进程。
        node.run_id = None;
    }
    // 每次重试都重新入队 profile 命令：保留上一次已 Failed 的 control id
    // 会让重试反复命中同一条失败命令。
    node.control_command_id = None;
    node.status = NodeStatus::Ready;
    node.failure_reason = None;
    node.retryable = true;
    node.command_id = None;
    node.task_row_created = false;
    node.pre_snapshot = None;
    node.lease = None;
    node.dispatched_at = None;
    node.verifying_started_at = None;
    node.cancel_requested_at = None;
    node.started_at = None;
    node.ended_at = None;
    // 人工重试立即允许派发：清掉自动退避留下的到期点与等待原因。
    node.next_due_at = None;
    node.wait_reason = None;
    node.retry_class = None;
    store.put_node(&node)?;
    append_event(
        store,
        &record.id,
        EventKind::Retried,
        Some(&node.key),
        Some(node.attempt + 1),
        json!({ "nextAttempt": node.attempt + 1 }),
        now,
    )?;

    // 上游失败时被 Blocked 的整条下游链都要恢复可派发：只放直接子节点，
    // 孙节点仍停在 Blocked（吸收态），retry 成功后编排依旧不收敛。
    let mut nodes = store.nodes(id)?;
    let released = release_blocked_downstream(&mut nodes, node_key);
    for blocked in nodes
        .iter()
        .filter(|candidate| released.contains(&candidate.key))
    {
        store.put_node(blocked)?;
        append_event(
            store,
            &record.id,
            EventKind::NodeReady,
            Some(&blocked.key),
            Some(blocked.attempt),
            json!({ "reason": "dependency-retried", "upstream": node_key }),
            now,
        )?;
    }
    Ok(receipt(&record))
}

pub(crate) fn skip_node(
    store: &impl OrchStore,
    id: &str,
    node_key: &str,
    now: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    if !matches!(
        record.status,
        OrchestrationStatus::Running | OrchestrationStatus::Pausing | OrchestrationStatus::Paused
    ) {
        return Err(fail(
            ReasonCode::PlanInvalid,
            format!("cannot skip nodes while {}", record.status.as_str()),
        ));
    }
    let mut nodes = store.nodes(id)?;
    let target = nodes
        .iter()
        .find(|candidate| candidate.key == node_key)
        .ok_or_else(|| {
            fail(
                ReasonCode::StatusUnknown,
                format!("node `{node_key}` not found"),
            )
        })?;
    if !matches!(
        target.status,
        NodeStatus::Pending | NodeStatus::Ready | NodeStatus::Failed | NodeStatus::Blocked
    ) {
        return Err(fail(
            ReasonCode::NodeFailed,
            format!("node `{node_key}` is {}", target.status.as_str()),
        ));
    }

    cancel_gates(store, id, Some(node_key), "node-skipped", now)?;

    // 依赖被 skip 节点的整条下游链已经没有可独立执行的输入，一并 Skipped：
    // 只把下游留在 Blocked（吸收态）会让编排永远停在 Running、1Hz 空转（H1）。
    let mut skipped_keys: Vec<String> = vec![node_key.to_string()];
    loop {
        let before = skipped_keys.len();
        for candidate in &nodes {
            if skipped_keys.contains(&candidate.key) {
                continue;
            }
            if candidate
                .depends_on
                .iter()
                .any(|dep| skipped_keys.contains(dep))
            {
                skipped_keys.push(candidate.key.clone());
            }
        }
        if skipped_keys.len() == before {
            break;
        }
    }

    for candidate in nodes.iter_mut() {
        let is_target = candidate.key == node_key;
        if !skipped_keys.contains(&candidate.key) {
            continue;
        }
        // 已经跑出结果的下游（Succeeded / Failed / Cancelled）保留事实，不抹历史。
        if !is_target
            && !matches!(
                candidate.status,
                NodeStatus::Pending | NodeStatus::Ready | NodeStatus::Blocked
            )
        {
            continue;
        }
        candidate.status = NodeStatus::Skipped;
        candidate.ended_at = Some(now.to_string());
        candidate.lease = None;
        candidate.failure_reason = None;
        store.put_node(candidate)?;
        append_event(
            store,
            &record.id,
            EventKind::NodeSkipped,
            Some(&candidate.key),
            Some(candidate.attempt),
            json!({
                "reason": if is_target { "user-skip" } else { "upstream-skipped" },
                "upstream": node_key,
            }),
            now,
        )?;
    }
    Ok(receipt(&record))
}
