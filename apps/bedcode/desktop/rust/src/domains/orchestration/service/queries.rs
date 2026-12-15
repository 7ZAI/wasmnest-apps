//! 编排查询面：列表 / 详情 / gate / checkpoint / 限额 / 工作树 / 事件。

use super::*;

// ==================== 查询 ====================

pub(crate) fn load(store: &impl OrchStore, id: &str) -> Result<OrchestrationRecord, String> {
    store
        .get(id)?
        .ok_or_else(|| format!("orchestration-not-found: `{id}`"))
}

pub(crate) fn project_name(ports: &impl RuntimePort, project_id: &str) -> String {
    ports
        .project(project_id)
        .ok()
        .flatten()
        .map(|project| project.name)
        .unwrap_or_default()
}

#[cfg(any(target_arch = "wasm32", test))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AgentOrchestrationUsage {
    pub id: String,
    pub title: String,
    pub status: OrchestrationStatus,
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn active_orchestrations_for_agent(
    store: &impl OrchStore,
    agent_id: &str,
) -> Result<Vec<AgentOrchestrationUsage>, String> {
    let mut records = store.list(None)?;
    records.retain(|record| !is_terminal(record.status));
    records.sort_by(|left, right| {
        right
            .updated_at
            .cmp(&left.updated_at)
            .then_with(|| left.id.cmp(&right.id))
    });

    let mut usages = Vec::new();
    for record in records {
        let references_agent = record.orchestrator_agent_id.as_deref() == Some(agent_id)
            || record
                .plan
                .as_ref()
                .is_some_and(|plan| plan.nodes.iter().any(|node| node.agent_ref == agent_id))
            || store
                .nodes(&record.id)?
                .iter()
                .any(|node| node.agent_ref == agent_id);
        if references_agent {
            usages.push(AgentOrchestrationUsage {
                id: record.id,
                title: record.title,
                status: record.status,
            });
        }
    }
    Ok(usages)
}

pub(crate) fn list(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    project_id: Option<&str>,
) -> Result<Value, String> {
    let records = store.list(project_id)?;
    let mut items = Vec::with_capacity(records.len());
    // 项目名 / 模板标题一次解析并复用，避免每行各查一次（列表 N+1）。
    let mut project_names: HashMap<String, String> = HashMap::new();
    let mut template_titles: HashMap<String, String> = HashMap::new();
    for record in &records {
        let nodes = store.nodes(&record.id)?;
        let count = |status: NodeStatus| nodes.iter().filter(|node| node.status == status).count();
        let running = nodes
            .iter()
            .filter(|node| {
                matches!(
                    node.status,
                    NodeStatus::Dispatching
                        | NodeStatus::Running
                        | NodeStatus::AwaitingInput
                        | NodeStatus::Verifying
                )
            })
            .count();
        let mut agents: Vec<String> = Vec::new();
        for node in &nodes {
            if !agents.contains(&node.agent_id) {
                agents.push(node.agent_id.clone());
            }
        }
        let resolved_name = match project_names.get(&record.project_id) {
            Some(name) => name.clone(),
            None => {
                let name = project_name(ports, &record.project_id);
                project_names.insert(record.project_id.clone(), name.clone());
                name
            }
        };
        let template_title = match record.template_id.as_deref() {
            Some(template_id) => match template_titles.get(template_id) {
                Some(title) => title.clone(),
                None => {
                    let title = store
                        .get(template_id)?
                        .map(|template| template.title)
                        .unwrap_or_default();
                    template_titles.insert(template_id.to_string(), title.clone());
                    title
                }
            },
            None => String::new(),
        };
        items.push(json!({
            "id": record.id,
            "projectId": record.project_id,
            "projectName": resolved_name,
            "title": record.title,
            "mode": record.mode.as_str(),
            "templateId": record.template_id,
            "templateTitle": template_title,
            "hasPlan": record.plan.is_some() && plan_error_is_empty(record),
            "status": record.status.as_str(),
            "approved": record.approved(),
            "nodeCount": nodes.len(),
            "succeededCount": count(NodeStatus::Succeeded),
            "failedCount": count(NodeStatus::Failed),
            "runningCount": running,
            "agents": agents,
            "rollupCounts": {
                "running": running,
                "waitingGate": count(NodeStatus::AwaitingInput),
                "blocked": count(NodeStatus::Blocked),
                "failed": count(NodeStatus::Failed),
                "succeeded": count(NodeStatus::Succeeded),
                "budgetExhausted": nodes
                    .iter()
                    .filter(|node| node.failure_reason == Some(ReasonCode::BudgetExceeded))
                    .count(),
            },
            "gateOpen": store.open_gates(&record.id)?.len(),
            "priority": record.priority,
            "weight": record.weight,
            "deletable": record.status.deletable(),
            "updatedAt": record.updated_at,
            "startedAt": record.started_at,
            "endedAt": record.ended_at,
        }));
    }
    Ok(json!({ "orchestrations": items }))
}

/// 整体删除编排：先清理节点工作树与分支，再删库内全部派生行。
///
/// 只允许删除未开始执行或已结束的编排；在途编排必须先取消（取消会收敛 run
/// 与节点），否则派发记录会失去归属。工作树按删除语义强制移除（其中的未提交
/// 改动随编排一起丢弃）；移除失败不阻塞删除，但作为 `warnings` 原样返回，由
/// 调用方显性提示——不能把漏删的目录伪装成清理成功。
pub(crate) fn delete(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
) -> Result<Value, String> {
    let Some(record) = store.get(id)? else {
        // 重复删除（双击 / 断线重试）按幂等成功返回，不把「已经没了」报成失败。
        return Ok(json!({ "id": id, "deleted": false, "warnings": [] }));
    };
    if !record.status.deletable() {
        return Err(fail(
            ReasonCode::DeleteNotAllowed,
            format!(
                "orchestration `{id}` is `{}`; cancel it before deleting",
                record.status.as_str()
            ),
        ));
    }
    let nodes = store.nodes(id)?;
    let mut warnings = Vec::new();
    if nodes.iter().any(|node| node.worktree_path.is_some()) {
        match ports.project(&record.project_id)? {
            Some(project) => {
                for node in &nodes {
                    let Some(path) = node.worktree_path.as_deref() else {
                        continue;
                    };
                    let absolute = worktree::join_project(&project.working_dir, path);
                    if let Err(detail) = ports.remove(&absolute, true) {
                        warnings.push(format!("{}: {detail}", node.key));
                    }
                    if let Some(branch) = node.worktree_branch.as_deref() {
                        // 分支删除同为尽力而为：失败只留下一条 `bedcode/orch/` 分支，
                        // 不影响「编排已删除」的结论。
                        let _ = ports.delete_branch(&project.working_dir, branch);
                    }
                }
            }
            None => warnings.push("project-missing: worktrees not removed".to_string()),
        }
    }
    store.delete(id)?;
    Ok(json!({
        "id": id,
        "deleted": true,
        "title": record.title,
        "warnings": warnings,
    }))
}

pub(crate) fn node_view(node: &NodeRecord) -> Value {
    json!({
        "key": node.key,
        "title": node.title,
        "role": node.role.as_str(),
        "agentId": node.agent_id,
        "agentRef": node.agent_ref,
        "agent": node.agent_snapshot,
        "matchReason": node.match_reason,
        "status": node.status.as_str(),
        "attempt": node.attempt,
        "maxAttempts": node.max_attempts,
        "dependsOn": node.depends_on,
        "writeScope": node.write_scope,
        "acceptance": node.acceptance,
        "runId": node.run_id,
        "retryable": node.retryable,
        "failureReason": node.failure_reason.map(|reason| reason.as_str()),
        "dispatchedAt": node.dispatched_at,
        "startedAt": node.started_at,
        "endedAt": node.ended_at,
        "worktreeState": node.worktree_state.map(|state| state.as_str()),
        "worktreePath": node.worktree_path,
        "worktreeBranch": node.worktree_branch,
        "worktreeBase": node.worktree_base,
        "waitReason": node.wait_reason.map(|reason| reason.as_str()),
        "retryClass": node.retry_class.map(|class| class.as_str()),
        "nextDueAt": node.next_due_at,
        "sessionRef": node.session_ref,
        "checkpointRef": node.checkpoint_ref,
        "contextMode": node.context_mode.map(|mode| mode.as_str()),
        "forkOf": node.fork_of,
        "refs": {
            "runId": node.run_id,
            "commandId": node.command_id,
        },
    })
}

pub(crate) fn get(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    let nodes = store.nodes(id)?;
    let evidence = store.evidence(id)?;
    let gates: Vec<Value> = store.open_gates(id)?.iter().map(gate_view).collect();
    let explain_events = store.events(id, 0, 500)?;
    let explain_decisions = store.decision_log(id, 200)?;
    let gate_policy = json!({
        "policy": record.gate_policy.as_str(),
        "confirmedAt": record.gate_policy_confirmed_at,
        "readonlyAllowVersion": crate::orchestration::gate::READONLY_ALLOW_VERSION,
    });
    let template_title = match record.template_id.as_deref() {
        Some(template_id) => store
            .get(template_id)?
            .map(|template| template.title)
            .unwrap_or_default(),
        None => String::new(),
    };
    let action_facts = ActionFacts {
        status: record.status,
        mode: record.mode,
        approved: record.approved(),
        plan_present: record.plan.is_some(),
        nodes: nodes
            .iter()
            .map(|node| NodeActionFacts {
                key: node.key.clone(),
                status: node.status,
                attempt: node.attempt,
                max_attempts: node.max_attempts,
                retryable: node.retryable,
                failure_reason: node.failure_reason,
                attempt_overrun: node.attempt_overrun > 0,
            })
            .collect(),
    };
    let offered = actions::allowed(&action_facts);
    let node_actions: Vec<Value> = offered
        .nodes
        .iter()
        .map(|entry| json!({ "nodeKey": entry.node_key, "actions": entry.actions }))
        .collect();
    let evidence: Vec<Value> = evidence
        .iter()
        .map(|evidence| {
            json!({
                "nodeKey": evidence.node_key,
                "attempt": evidence.attempt,
                "kind": evidence.kind.as_str(),
                "payload": evidence.payload,
                "at": evidence.at,
            })
        })
        .collect();
    let wake_health = crate::orchestration::wake::health();
    let degraded_reason = wake_health.last_error.clone().or_else(|| {
        if wake_health.saturated {
            Some("wake-saturated".to_string())
        } else {
            None
        }
    });
    Ok(json!({
        "orchestration": {
            "id": record.id,
            "projectId": record.project_id,
            "projectName": project_name(ports, &record.project_id),
            "title": record.title,
            "goal": record.goal,
            "mode": record.mode.as_str(),
            "templateId": record.template_id,
            "templateTitle": template_title,
            "requireApproval": record.require_approval,
            "orchestratorAgentId": record.orchestrator_agent_id,
            "status": record.status.as_str(),
            "planRev": record.plan_rev,
            "approved": record.approved(),
            "maxParallel": record.max_parallel,
            "budget": budget_view(&record, &nodes),
            "plannerRunId": record.planner_run_id,
            "plannerAgent": record.planner_agent,
            "planError": record.plan_error,
            "plannerOutput": record.planner_output,
            "failureReason": record.failure_reason.map(|reason| reason.as_str()),
            "createdAt": record.created_at,
            "updatedAt": record.updated_at,
            "startedAt": record.started_at,
            "endedAt": record.ended_at,
            "contextMode": record.context_mode.as_str(),
            "forkSessions": {
                "used": record.fork_sessions_used,
                "limit": record.fork_sessions_limit,
            },
            "scheduling": {
                "priority": record.priority,
                "weight": record.weight,
            },
            "realtimeDegraded": record.realtime_degraded,
        },
        "plan": record.plan,
        "nodes": nodes
            .iter()
            .map(|node| {
                let mut view = node_view(node);
                let decision = explain_decisions
                    .iter()
                    .find(|decision| decision.node_key.as_deref() == Some(node.key.as_str()));
                if let Some(object) = view.as_object_mut() {
                    object.insert(
                        "explain".to_string(),
                        explain_view(&record, node, &explain_events, decision),
                    );
                }
                view
            })
            .collect::<Vec<_>>(),
        "actions": {
            "orchestration": offered.orchestration,
            "nodes": node_actions,
        },
        "evidence": evidence,
        "gates": gates,
        "gatePolicy": gate_policy,
        "eventSeq": store.last_event_seq(id)?,
        "degraded": wake_health.saturated || wake_health.consecutive_errors > 0,
        "degradedReason": degraded_reason,
    }))
}

pub(crate) fn gate_view(gate: &GateRecord) -> Value {
    let questions = crate::orchestration::gate::parse_questions(Some(&gate.questions));
    let policy = gate
        .decision
        .as_ref()
        .and_then(|decision| decision.get("policy"))
        .and_then(Value::as_str)
        .unwrap_or("user");
    json!({
        "id": gate.id,
        "gateId": gate.id,
        "orchestrationId": gate.orchestration_id,
        "nodeKey": gate.node_key,
        "attempt": gate.attempt,
        "kind": gate.kind,
        "tool": questions.items.first().and_then(|item| item.tool.clone()),
        "questionsSummary": questions.summary(),
        "questionsSummarySkipped": questions.missing,
        "questionsDigest": questions.digest,
        "questions": gate.questions,
        "status": gate.status.as_str(),
        "deadlineAt": gate.deadline_at,
        "replyState": gate.reply_state,
        "replyError": gate.reply_error,
        "policy": policy,
        "createdAt": gate.created_at,
        "decidedAt": gate.decided_at,
    })
}

/// 跨编排收件箱：open 优先、deadline 升序；只读，不做宿主探测。
pub(crate) fn inbox(
    store: &impl OrchStore,
    project_id: Option<&str>,
    limit: usize,
) -> Result<Value, String> {
    let limit = limit.clamp(1, 200);
    let mut gates = Vec::new();
    for gate in store.inbox_gates(limit)? {
        if let Some(project_id) = project_id {
            match store.get(&gate.orchestration_id)? {
                Some(record) if record.project_id == project_id => {}
                _ => continue,
            }
        }
        gates.push(gate_view(&gate));
    }
    Ok(json!({ "gates": gates }))
}

/// 门控策略：升到 `all` 必须逐字确认；降级无需确认。
pub(crate) fn set_gate_policy(
    store: &impl OrchStore,
    id: &str,
    policy: &str,
    confirm: Option<&str>,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if is_terminal(record.status) {
        return Err(format!(
            "gate-policy-invalid: orchestration `{id}` is terminal"
        ));
    }
    let policy = GatePolicy::from_wire(policy)
        .ok_or_else(|| format!("gate-policy-invalid: unknown policy `{policy}`"))?;
    let old = record.gate_policy;
    if policy == GatePolicy::All
        && old != GatePolicy::All
        && confirm != Some(crate::orchestration::gate::ALL_CONFIRM)
    {
        return Err(format!(
            "gate-policy-confirm-required: confirm must be `{}`",
            crate::orchestration::gate::ALL_CONFIRM
        ));
    }
    record.gate_policy = policy;
    record.gate_policy_confirmed_at = if policy == GatePolicy::All {
        Some(now.to_string())
    } else {
        None
    };
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::GatePolicyChanged,
        None,
        None,
        json!({
            "old": old.as_str(),
            "new": policy.as_str(),
            "source": "user",
            "readonlyAllowVersion": crate::orchestration::gate::READONLY_ALLOW_VERSION,
        }),
        now,
    )?;
    Ok(json!({
        "gatePolicy": {
            "policy": record.gate_policy.as_str(),
            "confirmedAt": record.gate_policy_confirmed_at,
            "readonlyAllowVersion": crate::orchestration::gate::READONLY_ALLOW_VERSION,
        }
    }))
}

/// 用户答复：条件更新幂等；回注失败显性降级，不假装送达。
pub(crate) fn answer_gate(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    gate_id: &str,
    option: &str,
    text: &str,
    now: &str,
) -> Result<Value, String> {
    let gate = store
        .get_gate(gate_id)?
        .filter(|gate| gate.orchestration_id == id)
        .ok_or_else(|| format!("gate-not-found: gate `{gate_id}` does not belong to `{id}`"))?;
    if !crate::orchestration::gate::can_transition(
        gate.status,
        crate::orchestration::gate::GateTransition::Answer,
    ) {
        return Err(format!(
            "gate-closed: gate `{gate_id}` is {}",
            gate.status.as_str()
        ));
    }
    let digest = crate::orchestration::gate::answer_digest(option, text);
    let decision = json!({ "option": option, "text": text, "policy": "user" });
    if !store.answer_gate(&gate.id, &decision, "user", &digest, now)? {
        return Ok(json!({
            "gate": { "id": gate.id, "gateId": gate.id, "status": "answered" },
            "alreadyApplied": true,
        }));
    }
    let node = store.get_node(id, &gate.node_key)?;
    let (command_id, reply_state, reply_error) = match node.as_ref() {
        Some(node) => deliver_gate_reply(ports, node, option, text),
        None => (
            None,
            "unconfirmed".to_string(),
            Some("orchestration node is missing".to_string()),
        ),
    };
    store.set_gate_reply(&gate.id, command_id, &reply_state, reply_error.as_deref())?;
    store.insert_gate_audit(&GateAuditRecord {
        id: format!("{}:audit:{}", gate.id, now_ms(now)?),
        gate_id: gate.id.clone(),
        orchestration_id: id.to_string(),
        node_key: gate.node_key.clone(),
        attempt: gate.attempt,
        kind: gate.kind.clone(),
        tool_name: node.as_ref().and_then(|_| {
            crate::orchestration::gate::parse_questions(Some(&gate.questions))
                .items
                .first()
                .and_then(|item| item.tool.clone())
        }),
        request_digest: Some(
            crate::orchestration::gate::parse_questions(Some(&gate.questions)).digest,
        ),
        decision: option.to_string(),
        policy: "user".to_string(),
        at: now.to_string(),
    })?;
    append_event(
        store,
        id,
        EventKind::GateAnswered,
        Some(&gate.node_key),
        Some(gate.attempt),
        json!({
            "gateId": gate.id,
            "decision": option,
            "policy": "user",
            "replyState": reply_state,
        }),
        now,
    )?;
    // 超时升级后用户仍可答复：答复完成即自动恢复被 gate 暂停的编排。
    let record = load(store, id)?;
    if record.status == OrchestrationStatus::Paused
        && record.failure_reason == Some(ReasonCode::GateTimeout)
    {
        resume(store, id, now)?;
    }
    Ok(json!({
        "gate": {
            "id": gate.id,
            "gateId": gate.id,
            "status": "answered",
            "replyState": reply_state,
            "replyError": reply_error,
        }
    }))
}

pub(crate) fn checkpoint_disabled() -> String {
    "checkpoint-disabled: checkpoint is off for this build".to_string()
}

/// 只读 checkpoint 清单：默认关闭，关闭时不触达 git。
pub(crate) fn checkpoint_list(store: &impl OrchStore, id: &str) -> Result<Value, String> {
    if !CHECKPOINT_ENABLED {
        return Err(checkpoint_disabled());
    }
    let nodes = store.nodes(id)?;
    let checkpoints: Vec<Value> = nodes
        .iter()
        .filter_map(|node| {
            node.checkpoint_ref.as_ref().map(|reference| {
                json!({
                    "nodeKey": node.key,
                    "attempt": node.attempt,
                    "ref": reference,
                })
            })
        })
        .collect();
    Ok(json!({ "checkpoints": checkpoints }))
}

/// checkpoint 差异：仅在开关开启时可用；本期关闭即 fail-visible。
pub(crate) fn checkpoint_diff(
    _store: &impl OrchStore,
    _ports: &impl RuntimePort,
    _id: &str,
    _node_key: &str,
    _attempt: Option<u8>,
) -> Result<Value, String> {
    if !CHECKPOINT_ENABLED {
        return Err(checkpoint_disabled());
    }
    Err("checkpoint-missing: checkpoint diff is not implemented in this build".to_string())
}

/// checkpoint 回滚：只在节点 worktree 内执行；本期默认关闭。
pub(crate) fn checkpoint_rollback(
    _store: &impl OrchStore,
    _ports: &impl RuntimePort,
    _id: &str,
    _node_key: &str,
    _attempt: Option<u8>,
    _confirm: bool,
) -> Result<Value, String> {
    if !CHECKPOINT_ENABLED {
        return Err(checkpoint_disabled());
    }
    Err("checkpoint-missing: checkpoint rollback is not implemented in this build".to_string())
}

pub(crate) fn budget_view(record: &OrchestrationRecord, nodes: &[NodeRecord]) -> Value {
    let limits = effective_limits(record);
    let limits_ref = record.limits.as_ref();
    let now_ms = timestamp_ms(Some(record.updated_at.as_str())).unwrap_or(0);
    let started_ms = timestamp_ms(record.started_at.as_deref());
    let wall_used = started_ms
        .map(|started| ((now_ms.saturating_sub(started)).max(0) / 1000) as u64)
        .unwrap_or(0);
    let active_nodes: Vec<&NodeRecord> = nodes
        .iter()
        .filter(|node| node_is_active(node.status))
        .collect();
    let node_used = active_nodes
        .iter()
        .filter_map(|node| {
            timestamp_ms(node.started_at.as_deref())
                .map(|started| ((now_ms.saturating_sub(started)).max(0) / 1000) as u64)
        })
        .max()
        .unwrap_or(0);
    let source = |given: bool| if given { "plan" } else { "default" };
    json!({
        "maxWallSeconds": record.budget.max_wall_seconds,
        "maxDispatches": record.budget.max_dispatches,
        "dimensions": {
            "wall": {
                "limit": limits.wall_secs,
                "used": wall_used,
                "unit": "s",
                "source": source(limits_ref.and_then(|limits| limits.wall_secs).is_some()),
            },
            "dispatches": {
                "limit": limits.dispatches,
                "used": record.dispatches_used,
                "unit": "count",
                "source": source(limits_ref.and_then(|limits| limits.dispatches).is_some()),
            },
            "node-timeout": {
                "limit": limits.node_timeout_secs,
                "used": node_used,
                "unit": "s",
                "source": source(limits_ref.and_then(|limits| limits.node_timeout_secs).is_some()),
            },
            "parallel": {
                "limit": limits.max_parallel,
                "used": active_nodes.len() as u64,
                "unit": "count",
                "source": source(limits_ref.and_then(|limits| limits.max_parallel).is_some()),
            },
            "fork-sessions": {
                "limit": limits.fork_sessions,
                "used": record.fork_sessions_used,
                "unit": "count",
                "source": source(limits_ref.and_then(|limits| limits.fork_sessions).is_some()),
            },
        },
    })
}
