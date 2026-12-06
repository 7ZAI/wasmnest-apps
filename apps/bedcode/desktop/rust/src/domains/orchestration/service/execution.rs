//! 派发执行：派发、恢复、节点状态迁移与失败收敛。

use super::*;

pub(crate) fn dispatch_node(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    node: &mut NodeRecord,
    attempt: u8,
    now: &str,
) -> Result<(), String> {
    if !matches!(node.status, NodeStatus::Pending | NodeStatus::Ready) {
        return Ok(());
    }
    let context_mode = node.context_mode.unwrap_or(record.context_mode);
    node.context_mode = Some(context_mode);
    if context_mode == ContextMode::Fork {
        let parent_key = node.depends_on.first().cloned();
        let parent_session = match parent_key.as_deref() {
            Some(key) => store
                .get_node(&record.id, key)?
                .and_then(|parent| parent.session_ref),
            None => None,
        };
        let Some(parent_key) = parent_key else {
            return fail_fork(
                store,
                ports,
                &record.id,
                node,
                ReasonCode::ForkUnavailable,
                "fork requires an upstream node",
                now,
            );
        };
        if record.fork_sessions_used >= record.fork_sessions_limit {
            let used = record.fork_sessions_used;
            let limit = record.fork_sessions_limit;
            fail_node(
                store,
                ports,
                &record.id,
                node,
                ReasonCode::ForkSessionsExhausted,
                false,
                now,
            )?;
            append_event(
                store,
                &record.id,
                EventKind::ForkOf,
                Some(&node.key),
                Some(node.attempt),
                json!({
                    "nodeKey": node.key,
                    "parentNodeKey": parent_key,
                    "used": used,
                    "limit": limit,
                    "action": "exhausted",
                }),
                now,
            )?;
            return Ok(());
        }
        if context_mode == ContextMode::Fork
            && !crate::orchestration::capability::capabilities_for(&node.agent_id)
                .contains(crate::orchestration::capability::Capability::Fork)
        {
            return fail_fork(
                store,
                ports,
                &record.id,
                node,
                ReasonCode::ForkUnavailable,
                "agent has no fork capability; falling back to fresh is not allowed",
                now,
            );
        }
        let Some(parent_session) = parent_session else {
            return fail_fork(
                store,
                ports,
                &record.id,
                node,
                ReasonCode::ForkUnavailable,
                "upstream session reference is not persisted",
                now,
            );
        };
        record.fork_sessions_used = record.fork_sessions_used.saturating_add(1);
        node.fork_of = Some(parent_key.clone());
        node.session_ref = Some(parent_session.clone());
        store.put(record)?;
        append_event(
            store,
            &record.id,
            EventKind::ForkOf,
            Some(&node.key),
            Some(node.attempt),
            json!({
                "nodeKey": node.key,
                "parentNodeKey": parent_key,
                "parentSessionRef": parent_session,
                "used": record.fork_sessions_used,
                "limit": record.fork_sessions_limit,
            }),
            now,
        )?;
    }
    let project = match ports.project(&record.project_id)? {
        Some(project) => project,
        None => {
            return fail_node(
                store,
                ports,
                &record.id,
                node,
                ReasonCode::RunStartFailed,
                false,
                now,
            )
        }
    };
    // worktree 数量/磁盘硬闸：只对新创建 worktree 的节点生效；
    // legacy 共享树与复用已建 worktree 的节点不占新增额度。
    if matches!(
        node.worktree_state,
        None | Some(WorktreeState::CleanupPending)
    ) {
        if let Some(reason) =
            worktree_resource_gate(store, ports, record, node, &project.working_dir, now)?
        {
            node.wait_reason = Some(reason);
            node.next_due_at = Some(now_ms(now)? + DUE_HEARTBEAT_MS);
            store.put_node(node)?;
            return Ok(());
        }
    }
    let use_worktree =
        match ensure_node_worktree(store, ports, record, node, &project.working_dir, now) {
            Ok(use_worktree) => use_worktree,
            Err((reason, detail)) => {
                append_event(
                    store,
                    &record.id,
                    EventKind::Note,
                    Some(&node.key),
                    Some(node.attempt),
                    json!({ "reason": reason.as_str(), "detail": detail }),
                    now,
                )?;
                return fail_node(store, ports, &record.id, node, reason, true, now);
            }
        };
    let working_dir = if use_worktree {
        node_working_dir(&project.working_dir, node)
    } else {
        project.working_dir.clone()
    };
    if node.pre_snapshot.is_none() {
        match ports.git_status(&working_dir, GIT_SNAPSHOT_TIMEOUT_SECS) {
            Ok(snapshot) => node.pre_snapshot = Some(snapshot),
            Err(error) => {
                append_evidence(
                    store,
                    record,
                    node,
                    "note",
                    EvidenceKind::Note,
                    json!({ "reason": ReasonCode::EvidenceMissing.as_str(), "detail": error }),
                    now,
                )?;
                return fail_node(
                    store,
                    ports,
                    &record.id,
                    node,
                    ReasonCode::EvidenceMissing,
                    true,
                    now,
                );
            }
        }
    }

    node.status = NodeStatus::Dispatching;
    node.attempt = attempt;
    node.dispatched_at = Some(now.to_string());
    node.lease = if node.write_scope.is_empty() {
        None
    } else {
        Some(node.write_scope.clone())
    };
    node.task_row_created = false;
    node.command_id = None;
    node.failure_reason = None;
    node.retryable = true;
    node.verifying_started_at = None;
    node.cancel_requested_at = None;
    node.started_at = None;
    node.ended_at = None;
    store.put_node(node)?;
    ensure_lease(store, &record.id, node, now)?;

    let bundle = build_work_order(store, ports, record, node)?;
    let claimed = store.claim_dispatch(
        &record.id,
        &node.key,
        attempt,
        json!({ "attempt": attempt, "runId": node.run_id }),
        now,
    )?;
    let Some(claim) = claimed else {
        return Ok(());
    };
    append_handoff_event(store, record, node, &bundle.audits, now)?;
    let work_order = bundle.text;
    // 到限只发一次：幂等键绑定 `(dimension, used)`，重放不重复记事件。
    if claim.dispatches_used >= record.budget.max_dispatches {
        store.append_transition_event(
            &record.id,
            EventKind::BudgetDimension,
            None,
            None,
            &format!("budget_dimension:dispatches:{}", claim.dispatches_used),
            json!({
                "dimension": "dispatches",
                "used": claim.dispatches_used,
                "limit": record.budget.max_dispatches,
                "scope": "orchestration",
            }),
            now,
        )?;
    }

    if node.run_id.is_none() {
        node.control_command_id = None;
    }
    let request = DispatchRequest {
        project_id: &record.project_id,
        agent_id: &node.agent_id,
        profile: node.agent_snapshot.as_ref(),
        control_command_id: node.control_command_id,
        work_order: &work_order,
        run_id: node.run_id.as_deref(),
        task_row_created: node.task_row_created,
        command_id: node.command_id,
        dispatched_at_ms: ms(node.dispatched_at.as_deref()),
        now_ms: now_ms(now)?,
        bridge_timeout_ms: effective_limits(record).bridge_timeout_secs as i64 * 1000,
    };
    let retry_at = now_ms(now)? + effective_limits(record).bridge_timeout_secs as i64 * 1000;
    match dispatch::dispatch(ports, &request) {
        Ok(DispatchOutcome::WaitingForBridge { run_id }) => {
            node.run_id = Some(run_id);
            node.task_row_created = true;
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Ok(DispatchOutcome::WaitingForProfile { run_id, command_id }) => {
            node.run_id = Some(run_id);
            node.task_row_created = true;
            node.control_command_id = Some(command_id);
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Ok(DispatchOutcome::Sent { run_id, command_id })
        | Ok(DispatchOutcome::AlreadySent { run_id, command_id }) => {
            node.run_id = Some(run_id);
            node.command_id = Some(command_id);
            node.task_row_created = true;
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Err(error) => {
            fail_node(
                store,
                ports,
                &record.id,
                node,
                dispatch_error_reason(&error),
                true,
                now,
            )?;
        }
    }
    if node.status == NodeStatus::Dispatching {
        settle_session(store, record, node, now)?;
    }
    Ok(())
}

pub(crate) fn resume_dispatch(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    now: &str,
) -> Result<(), String> {
    if node.command_id.is_some() {
        return Ok(());
    }
    let bundle = build_work_order(store, ports, record, node)?;
    append_handoff_event(store, record, node, &bundle.audits, now)?;
    let work_order = bundle.text;
    let request = DispatchRequest {
        project_id: &record.project_id,
        agent_id: &node.agent_id,
        profile: node.agent_snapshot.as_ref(),
        control_command_id: node.control_command_id,
        work_order: &work_order,
        run_id: node.run_id.as_deref(),
        task_row_created: node.task_row_created,
        command_id: None,
        dispatched_at_ms: ms(node.dispatched_at.as_deref()),
        now_ms: now_ms(now)?,
        bridge_timeout_ms: effective_limits(record).bridge_timeout_secs as i64 * 1000,
    };
    let retry_at = now_ms(now)? + effective_limits(record).bridge_timeout_secs as i64 * 1000;
    match dispatch::dispatch(ports, &request) {
        Ok(DispatchOutcome::WaitingForBridge { run_id }) => {
            node.run_id = Some(run_id);
            node.task_row_created = true;
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Ok(DispatchOutcome::WaitingForProfile { run_id, command_id }) => {
            node.run_id = Some(run_id);
            node.task_row_created = true;
            node.control_command_id = Some(command_id);
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Ok(DispatchOutcome::Sent { run_id, command_id })
        | Ok(DispatchOutcome::AlreadySent { run_id, command_id }) => {
            node.run_id = Some(run_id);
            node.command_id = Some(command_id);
            node.task_row_created = true;
            // 已发出：下一到期点只做回执对账，不重发同一 work order。
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Err(error) => {
            fail_node(
                store,
                ports,
                &record.id,
                node,
                dispatch_error_reason(&error),
                true,
                now,
            )?;
        }
    }
    Ok(())
}

pub(crate) fn apply_node_transition(
    store: &impl OrchStore,
    orchestration_id: &str,
    node: &mut NodeRecord,
    to: NodeStatus,
    reason: Option<ReasonCode>,
    now: &str,
) -> Result<(), String> {
    let kind = match to {
        NodeStatus::Ready => EventKind::NodeReady,
        NodeStatus::Running => EventKind::NodeRunning,
        NodeStatus::AwaitingInput => EventKind::AwaitingInput,
        NodeStatus::Verifying => EventKind::Verifying,
        NodeStatus::Succeeded => EventKind::NodeSucceeded,
        NodeStatus::Cancelled => EventKind::NodeCancelled,
        NodeStatus::Skipped => EventKind::NodeSkipped,
        NodeStatus::Blocked => EventKind::NodeBlocked,
        NodeStatus::Pending | NodeStatus::Dispatching | NodeStatus::Failed => EventKind::Note,
    };
    let transition_key = format!(
        "{}:{}:{}:{}",
        kind.as_str(),
        node.key,
        node.attempt,
        to.as_str()
    );
    let transition_seq = store.append_transition_event(
        orchestration_id,
        kind,
        Some(&node.key),
        Some(node.attempt),
        &transition_key,
        json!({
            "attempt": node.attempt,
            "to": to.as_str(),
            "reason": reason.map(|reason| reason.as_str()),
        }),
        now,
    )?;

    node.last_event_seq = Some(transition_seq);
    node.status = to;
    if to == NodeStatus::Running && node.started_at.is_none() {
        node.started_at = Some(now.to_string());
    }
    if to == NodeStatus::Verifying {
        node.verifying_started_at = Some(now.to_string());
    }
    if matches!(
        to,
        NodeStatus::Succeeded | NodeStatus::Cancelled | NodeStatus::Skipped
    ) {
        node.ended_at = Some(now.to_string());
        node.lease = None;
        node.failure_reason = None;
        if node.worktree_state == Some(WorktreeState::Ready) {
            node.worktree_state = Some(WorktreeState::Retained);
        }
    }
    if to == NodeStatus::Blocked {
        node.failure_reason = reason;
    }
    store.put_node(node)?;
    // 成功迁移（含自动重试成功）才释放下游：安排 Retry 时上游还没成功，
    // 提前释放会让下游拿到空 handoff。
    if to == NodeStatus::Succeeded {
        let mut nodes = store.nodes(orchestration_id)?;
        let released = release_blocked_downstream(&mut nodes, &node.key);
        for blocked in nodes
            .iter()
            .filter(|candidate| released.contains(&candidate.key))
        {
            store.put_node(blocked)?;
            append_event(
                store,
                orchestration_id,
                EventKind::NodeReady,
                Some(&blocked.key),
                Some(blocked.attempt),
                json!({ "reason": "dependency-retried", "upstream": node.key }),
                now,
            )?;
        }
    }
    Ok(())
}

/// 释放因上游失败而阻塞的整条下游链。
///
/// 返回被释放的节点键（不含 `upstream` 自身）。只处理
/// `Blocked && failure_reason == DependencyFailed` 且依赖链可达 `upstream`
/// 的节点；释放后节点回到 `Pending`，由下一轮调度重新置 Ready。
pub(crate) fn release_blocked_downstream(nodes: &mut [NodeRecord], upstream: &str) -> Vec<String> {
    let mut released: Vec<String> = vec![upstream.to_string()];
    loop {
        let before = released.len();
        for node in nodes.iter_mut() {
            if node.status == NodeStatus::Blocked
                && node.failure_reason == Some(ReasonCode::DependencyFailed)
                && !released.contains(&node.key)
                && node.depends_on.iter().any(|dep| released.contains(dep))
            {
                node.status = NodeStatus::Pending;
                node.failure_reason = None;
                node.ended_at = None;
                released.push(node.key.clone());
            }
        }
        if released.len() == before {
            break;
        }
    }
    released.into_iter().skip(1).collect()
}

/// 节点失败前收敛仍存活的 run。
///
/// `fail_node` 会释放租约；若旧进程还在写，resume 后重叠写集的节点就能与它
/// 并发——恰好是租约要防的场景（H4）。收敛失败不阻塞状态机，但逐条落事件。
pub(crate) fn converge_failed_run(ports: &impl RuntimePort, node: &NodeRecord) -> Vec<String> {
    let Some(run_id) = node.run_id.as_deref() else {
        return Vec::new();
    };
    let mut warnings = Vec::new();
    let active = match ports.run_active(run_id) {
        Ok(active) => active,
        Err(error) => {
            warnings.push(format!("run-active probe failed: {error}"));
            true
        }
    };
    if !active {
        return warnings;
    }
    for (action, result) in [
        ("converge_task", ports.converge_task(run_id, "node-failed")),
        ("interrupt", ports.interrupt(run_id)),
        ("close", ports.close(run_id)),
    ] {
        if let Err(error) = result {
            warnings.push(format!("{action}: {error}"));
        }
    }
    warnings
}

pub(crate) fn fail_fork(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    orchestration_id: &str,
    node: &mut NodeRecord,
    reason: ReasonCode,
    detail: &str,
    now: &str,
) -> Result<(), String> {
    append_event(
        store,
        orchestration_id,
        EventKind::Note,
        Some(&node.key),
        Some(node.attempt),
        json!({ "reason": reason.as_str(), "detail": detail }),
        now,
    )?;
    fail_node(store, ports, orchestration_id, node, reason, false, now)
}

/// 会话引用落库：能力未接入时只记录 `new_session`，不假装复用旧会话。
pub(crate) fn settle_session(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    now: &str,
) -> Result<(), String> {
    let Some(run_id) = node.run_id.clone() else {
        return Ok(());
    };
    if node.context_mode.unwrap_or(record.context_mode) == ContextMode::Fork {
        return Ok(());
    }
    let previous = node.session_ref.clone();
    let can_resume = previous
        .as_deref()
        .is_some_and(|previous| previous != run_id)
        && crate::orchestration::capability::capabilities_for(&node.agent_id)
            .contains(crate::orchestration::capability::Capability::SessionResume);
    let (kind, payload) = if can_resume {
        (
            EventKind::SessionResumed,
            json!({
                "nodeKey": node.key,
                "attempt": node.attempt,
                "sessionRef": previous,
            }),
        )
    } else {
        (
            EventKind::NewSession,
            json!({
                "nodeKey": node.key,
                "attempt": node.attempt,
                "sessionRef": run_id,
            }),
        )
    };
    node.session_ref = Some(run_id);
    store.append_transition_event(
        &record.id,
        kind,
        Some(&node.key),
        Some(node.attempt),
        &format!("session:{}:{}", node.key, node.attempt),
        payload,
        now,
    )?;
    store.put_node(node)?;
    Ok(())
}

pub(crate) fn fail_node(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    orchestration_id: &str,
    node: &mut NodeRecord,
    reason: ReasonCode,
    retryable: bool,
    now: &str,
) -> Result<(), String> {
    let converge_warnings = converge_failed_run(ports, node);
    let transition_key = format!(
        "{}:{}:{}:failed",
        EventKind::NodeFailed.as_str(),
        node.key,
        node.attempt
    );
    let transition_seq = store.append_transition_event(
        orchestration_id,
        EventKind::NodeFailed,
        Some(&node.key),
        Some(node.attempt),
        &transition_key,
        json!({
            "attempt": node.attempt,
            "to": NodeStatus::Failed.as_str(),
            "reason": reason.as_str(),
            "retryClass": reason.retry_class().as_str(),
            "retryable": retryable,
            "runConvergeWarnings": converge_warnings,
        }),
        now,
    )?;
    node.last_event_seq = Some(transition_seq);
    node.status = NodeStatus::Failed;
    node.retryable = retryable;
    node.failure_reason = Some(reason);
    node.ended_at = Some(now.to_string());
    node.lease = None;
    if node.worktree_state == Some(WorktreeState::Ready) {
        node.worktree_state = Some(WorktreeState::Retained);
    }
    store.put_node(node)?;
    Ok(())
}

/// 安排下一次退避尝试：失败事实由 [`fail_node`] 先落库，这里把节点放回 Ready。
///
/// 退避期间不占活跃槽；`next_due_at` 到点前调度不再派发，也不进入 Pausing。
pub(crate) fn apply_retry(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    attempt: u8,
    delay_ms: i64,
    reason: ReasonCode,
    now: &str,
) -> Result<(), String> {
    let transition_key = format!("retry_scheduled:{}:{}", node.key, attempt);
    let transition_seq = store.append_transition_event(
        &record.id,
        EventKind::RetryScheduled,
        Some(&node.key),
        Some(attempt),
        &transition_key,
        json!({
            "fromAttempt": node.attempt,
            "toAttempt": attempt,
            "retryOf": node.attempt,
            "reason": reason.as_str(),
            "retryClass": reason.retry_class().as_str(),
            "backoffMs": delay_ms,
        }),
        now,
    )?;
    node.last_event_seq = Some(transition_seq);
    node.status = NodeStatus::Ready;
    node.run_id = None;
    node.command_id = None;
    node.control_command_id = None;
    node.task_row_created = false;
    node.pre_snapshot = None;
    // 超限授予跟随 attempt 保留：force 后自动重试可走到 maxAttempts+1。
    node.retry_class = Some(reason.retry_class());
    node.failure_reason = None;
    node.retryable = true;
    node.dispatched_at = None;
    node.verifying_started_at = None;
    node.cancel_requested_at = None;
    node.started_at = None;
    node.ended_at = None;
    node.lease = None;
    node.wait_reason = Some(WaitReason::Backoff);
    node.next_due_at = Some(now_ms(now)?.saturating_add(delay_ms));
    store.put_node(node)?;
    Ok(())
}

pub(crate) fn apply_orchestration_transition(
    store: &impl OrchStore,
    record: &mut OrchestrationRecord,
    to: OrchestrationStatus,
    reason: Option<ReasonCode>,
    now: &str,
) -> Result<(), String> {
    record.status = to;
    record.updated_at = now.to_string();
    if let Some(reason) = reason {
        record.failure_reason = Some(reason);
    }
    if is_terminal(to) {
        record.ended_at = Some(now.to_string());
    }
    let kind = match to {
        OrchestrationStatus::Running => EventKind::Resumed,
        OrchestrationStatus::Pausing => EventKind::Pausing,
        OrchestrationStatus::Paused => EventKind::Paused,
        OrchestrationStatus::Cancelling => EventKind::Cancelling,
        OrchestrationStatus::Cancelled => EventKind::Cancelled,
        OrchestrationStatus::Completed => EventKind::Completed,
        OrchestrationStatus::Failed => EventKind::Failed,
        OrchestrationStatus::BudgetExhausted => EventKind::BudgetExhausted,
        OrchestrationStatus::Draft
        | OrchestrationStatus::Planning
        | OrchestrationStatus::AwaitingApproval => EventKind::Note,
    };
    let transition_key = format!("{}:orchestration:{}", kind.as_str(), to.as_str());
    store.append_transition_event(
        &record.id,
        kind,
        None,
        None,
        &transition_key,
        json!({
            "to": to.as_str(),
            "reason": reason.map(|reason| reason.as_str()),
        }),
        now,
    )?;
    store.put(record)?;
    Ok(())
}

pub(crate) fn cancel_node(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    now: &str,
) -> Result<(), String> {
    let Some(run_id) = node.run_id.clone() else {
        node.status = NodeStatus::Cancelled;
        node.ended_at = Some(now.to_string());
        node.lease = None;
        store.put_node(node)?;
        append_event(
            store,
            &record.id,
            EventKind::NodeCancelled,
            Some(&node.key),
            Some(node.attempt),
            json!({ "attempt": node.attempt, "reason": "no-run" }),
            now,
        )?;
        return Ok(());
    };
    let now_ms = now_ms(now)?;
    // `cancel` 不再把宿主动作失败上抛：run 已回收 / 无 PTY / 宿主重启是常态，
    // 每个 tick 都报错会让编排永久停在 Cancelling（H3）。失败落事件但继续收敛。
    let outcome = dispatch::cancel(
        ports,
        &run_id,
        ms(node.cancel_requested_at.as_deref()),
        now_ms,
    );
    match outcome {
        CancelOutcome::Interrupted => {
            node.cancel_requested_at = Some(now.to_string());
            store.put_node(node)?;
        }
        CancelOutcome::Degraded {
            action,
            detail,
            closed: false,
        } => {
            // 中断失败也要写下时间，否则下一 tick 又会重走 interrupt，永远
            // 升级不到 close；宽限期内照常收敛。
            node.cancel_requested_at = Some(now.to_string());
            store.put_node(node)?;
            append_event(
                store,
                &record.id,
                EventKind::Note,
                Some(&node.key),
                Some(node.attempt),
                json!({
                    "reason": "cancel-degraded",
                    "action": action,
                    "detail": detail,
                }),
                now,
            )?;
        }
        CancelOutcome::WaitingForGrace => {}
        CancelOutcome::Closed => mark_cancelled(store, &record.id, node, "closed", None, now)?,
        CancelOutcome::Degraded {
            action,
            detail,
            closed: true,
        } => {
            // close 失败通常意味着 run 早已被回收：视为已收敛，但把失败写进
            // 节点事件，不静默当成功。
            mark_cancelled(store, &record.id, node, action, Some(&detail), now)?
        }
    }
    Ok(())
}

pub(crate) fn mark_cancelled(
    store: &impl OrchStore,
    orchestration_id: &str,
    node: &mut NodeRecord,
    reason: &str,
    detail: Option<&str>,
    now: &str,
) -> Result<(), String> {
    let transition_key = format!(
        "{}:{}:{}:cancelled",
        EventKind::NodeCancelled.as_str(),
        node.key,
        node.attempt
    );
    let transition_seq = store.append_transition_event(
        orchestration_id,
        EventKind::NodeCancelled,
        Some(&node.key),
        Some(node.attempt),
        &transition_key,
        json!({
            "attempt": node.attempt,
            "to": NodeStatus::Cancelled.as_str(),
            "reason": reason,
            "detail": detail,
        }),
        now,
    )?;
    node.last_event_seq = Some(transition_seq);
    node.status = NodeStatus::Cancelled;
    node.ended_at = Some(now.to_string());
    node.lease = None;
    store.put_node(node)?;
    Ok(())
}
