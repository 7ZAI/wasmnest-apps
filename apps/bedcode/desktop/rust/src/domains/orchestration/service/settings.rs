//! 运行期设置：限额、调度策略、汇总与解释。

use super::*;

/// 运行期调整上限：只影响下一次决策，不追溯已结束 attempt。
pub(crate) fn set_limits(
    store: &impl OrchStore,
    id: &str,
    limits: &PlanLimits,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if is_terminal(record.status) {
        return Err(format!("limits-invalid: orchestration `{id}` is terminal"));
    }
    let validation_plan = record.plan.clone().unwrap_or_else(|| Plan {
        version: crate::orchestration::model::PLAN_VERSION,
        title: record.title.clone(),
        goal: record.goal.clone(),
        max_parallel: record.max_parallel,
        nodes: Vec::new(),
        gate_policy: None,
        context_mode: None,
        limits: None,
        scheduling: None,
        workflow: None,
    });
    let mut errors = Vec::new();
    plan::validate_limits(&validation_plan, limits, &mut errors);
    if let Some(error) = errors.first() {
        return Err(format!("limits-invalid: {}", error.message));
    }
    let old = record.limits.clone();
    if let Some(wall) = limits.wall_secs {
        record.budget.max_wall_seconds = wall;
    }
    if let Some(dispatches) = limits.dispatches {
        record.budget.max_dispatches = dispatches;
    }
    if let Some(parallel) = limits.max_parallel {
        record.max_parallel = parallel;
    }
    if let Some(fork_sessions) = limits.fork_sessions {
        record.fork_sessions_limit = fork_sessions;
    }
    record.limits = Some(limits.clone());
    record.updated_at = now.to_string();
    store.put(&record)?;
    store.append_limits_audit(&LimitsAuditRecord {
        id: 0,
        orchestration_id: id.to_string(),
        at: now.to_string(),
        dimension: "limits".to_string(),
        scope: "orchestration".to_string(),
        node_key: None,
        old_value: old
            .as_ref()
            .and_then(|value| serde_json::to_string(value).ok()),
        new_value: serde_json::to_string(limits).unwrap_or_default(),
        source: "user".to_string(),
    })?;
    append_event(
        store,
        id,
        EventKind::LimitsChanged,
        None,
        None,
        json!({ "old": old, "new": limits, "source": "user" }),
        now,
    )?;
    Ok(json!({
        "limits": limits,
        "budget": budget_view(&record, &[]),
    }))
}

/// 运行期调整公平调度参数；下一次 admit 生效，不追溯。
pub(crate) fn set_scheduling(
    store: &impl OrchStore,
    id: &str,
    priority: Option<i32>,
    weight: Option<u32>,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if is_terminal(record.status) {
        return Err(format!(
            "scheduling-invalid: orchestration `{id}` is terminal"
        ));
    }
    let scheduling = Scheduling { priority, weight };
    let mut errors = Vec::new();
    plan::validate_scheduling(&scheduling, &mut errors);
    if let Some(error) = errors.first() {
        return Err(format!("scheduling-invalid: {}", error.message));
    }
    if let Some(priority) = priority {
        store.append_limits_audit(&LimitsAuditRecord {
            id: 0,
            orchestration_id: id.to_string(),
            at: now.to_string(),
            dimension: "priority".to_string(),
            scope: "orchestration".to_string(),
            node_key: None,
            old_value: Some(record.priority.to_string()),
            new_value: priority.to_string(),
            source: "user".to_string(),
        })?;
        record.priority = priority;
    }
    if let Some(weight) = weight {
        store.append_limits_audit(&LimitsAuditRecord {
            id: 0,
            orchestration_id: id.to_string(),
            at: now.to_string(),
            dimension: "weight".to_string(),
            scope: "orchestration".to_string(),
            node_key: None,
            old_value: Some(record.weight.to_string()),
            new_value: weight.to_string(),
            source: "user".to_string(),
        })?;
        record.weight = weight;
    }
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        id,
        EventKind::SchedulingChanged,
        None,
        None,
        json!({
            "priority": record.priority,
            "weight": record.weight,
            "source": "user",
        }),
        now,
    )?;
    Ok(json!({
        "scheduling": { "priority": record.priority, "weight": record.weight }
    }))
}

/// 列表轻量投影：只读库，不做宿主探测。
pub(crate) fn rollup(store: &impl OrchStore, project_id: Option<&str>) -> Result<Value, String> {
    let mut items = Vec::new();
    for record in store.list(project_id)? {
        let nodes = store.nodes(&record.id)?;
        let count =
            |status: NodeStatus| nodes.iter().filter(|node| node.status == status).count() as u64;
        let budget_exhausted = nodes
            .iter()
            .filter(|node| node.failure_reason == Some(ReasonCode::BudgetExceeded))
            .count() as u64;
        let gate_open = store.open_gates(&record.id)?.len() as u64;
        let running = count(NodeStatus::Running) + count(NodeStatus::Dispatching);
        items.push((
            record.updated_at.clone(),
            gate_open.min(1),
            running.min(1),
            json!({
                "id": record.id,
                "status": record.status.as_str(),
                "counts": {
                    "running": running,
                    "waitingGate": count(NodeStatus::AwaitingInput),
                    "blocked": count(NodeStatus::Blocked),
                    "failed": count(NodeStatus::Failed),
                    "succeeded": count(NodeStatus::Succeeded),
                    "budgetExhausted": budget_exhausted,
                },
                "gateOpen": gate_open,
                "updatedAt": record.updated_at,
                "seq": store.last_event_seq(&record.id)?,
            }),
        ));
    }
    // gate 待答 > 失败 > 运行中 > 最近更新。
    items.sort_by(|left, right| {
        let left_failed = left.3["counts"]["failed"].as_u64().unwrap_or(0);
        let right_failed = right.3["counts"]["failed"].as_u64().unwrap_or(0);
        right
            .1
            .cmp(&left.1)
            .then_with(|| right_failed.cmp(&left_failed))
            .then_with(|| right.2.cmp(&left.2))
            .then_with(|| right.0.cmp(&left.0))
    });
    let orchestrations: Vec<Value> = items.into_iter().map(|(_, _, _, value)| value).collect();
    Ok(json!({
        "orchestrations": orchestrations,
        "serverTime": crate::config::model::now_rfc3339(),
    }))
}

pub(crate) fn explain_view(
    record: &OrchestrationRecord,
    node: &NodeRecord,
    events: &[crate::orchestration::store::EventRecord],
    decision: Option<&DecisionLogRecord>,
) -> Value {
    let capabilities = crate::orchestration::capability::capabilities_for(&node.agent_id);
    let last_transition = events
        .iter()
        .rev()
        .find(|event| event.node_key.as_deref() == Some(node.key.as_str()))
        .map(|event| {
            json!({
                "kind": event.kind.as_str(),
                "to": event.payload.get("to"),
                "reason": event.payload.get("reason"),
                "at": event.at,
                "seq": event.seq,
            })
        });
    let waiting_on = node.wait_reason.map(|reason| {
        let detail = match reason {
            WaitReason::Gate => "waiting for a gate answer",
            WaitReason::Deps => "waiting for upstream nodes",
            WaitReason::Quota => "waiting for a global slot",
            WaitReason::Scope => "write scope overlaps an active node",
            WaitReason::Budget => "waiting for dispatch budget",
            WaitReason::WorktreeLimit => "worktree count / disk limit reached",
            WaitReason::Backoff => "retry backoff",
            WaitReason::LegacyNoGate => "legacy node without a gate",
        };
        json!({ "kind": reason.as_str(), "detail": detail })
    });
    let decision = decision.map(|decision| {
        json!({
            "action": decision.action,
            "reason": decision.reason,
            "at": decision.at,
        })
    });
    json!({
        "statusSource": "hook",
        "lastTransition": last_transition,
        "nextDueAt": node.next_due_at,
        "waitingOn": waiting_on,
        "capabilities": capabilities.names(),
        "missingCapabilities": capabilities.missing(&[]),
        "decision": decision,
        "retryClass": node.retry_class.map(|class| class.as_str()),
        "contextMode": node.context_mode.unwrap_or(record.context_mode).as_str(),
        "forkSessions": {
            "used": record.fork_sessions_used,
            "limit": record.fork_sessions_limit,
        },
    })
}

/// 只读 explain：与 `get.nodes[].explain` 同源。
pub(crate) fn explain(
    store: &impl OrchStore,
    id: &str,
    node_key: Option<&str>,
) -> Result<Value, String> {
    let record = load(store, id)?;
    let events = store.events(id, 0, 500)?;
    let decisions = store.decision_log(id, 200)?;
    let nodes = store.nodes(id)?;
    let items: Vec<Value> = nodes
        .iter()
        .filter(|node| node_key.is_none_or(|key| node.key == key))
        .map(|node| {
            let decision = decisions
                .iter()
                .find(|decision| decision.node_key.as_deref() == Some(node.key.as_str()));
            json!({
                "nodeKey": node.key,
                "explain": explain_view(&record, node, &events, decision),
            })
        })
        .collect();
    Ok(json!({ "id": id, "nodes": items }))
}

/// 只读 worktree 清单：节点记录里的 worktree 投影。
pub(crate) fn worktree_list(store: &impl OrchStore, id: &str) -> Result<Value, String> {
    let record = load(store, id)?;
    let nodes = store.nodes(id)?;
    let worktrees: Vec<Value> = nodes
        .iter()
        .filter(|node| node.worktree_path.is_some() || node.worktree_state.is_some())
        .map(|node| {
            json!({
                "nodeKey": node.key,
                "path": node.worktree_path,
                "branch": node.worktree_branch,
                "state": node.worktree_state.map(|state| state.as_str()),
                "base": node.worktree_base,
            })
        })
        .collect();
    Ok(json!({
        "orchestrationId": id,
        "maxCount": record.worktree_max_count,
        "maxBytes": record.worktree_max_bytes,
        "worktrees": worktrees,
    }))
}

pub(crate) fn truncate_lines(text: &str, max_lines: usize) -> String {
    let mut lines = text.lines();
    let mut kept: Vec<&str> = Vec::new();
    for line in &mut lines {
        if kept.len() >= max_lines {
            break;
        }
        kept.push(line);
    }
    let mut out = kept.join("\n");
    if lines.next().is_some() {
        out.push_str("\n…[truncated]");
    }
    out
}
