//! 调度准入：投影修复、事实收集、准入决策与 gate / lease。

use super::*;

/// 事件先行的投影修复：以最新迁移事件为准修节点行，不重跑副作用。
pub(crate) fn rebuild_projection_if_needed(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    nodes: &mut [NodeRecord],
    now: &str,
) -> Result<(), String> {
    let events = store.events(&record.id, 0, 500)?;
    let mut latest: HashMap<String, (NodeStatus, String, i64)> = HashMap::new();
    for event in events.iter().rev() {
        let Some(node_key) = event.node_key.as_ref() else {
            continue;
        };
        if latest.contains_key(node_key) {
            continue;
        }
        let Some(to) = event.payload.get("to").and_then(Value::as_str) else {
            continue;
        };
        let Some(status) = NodeStatus::from_wire(to) else {
            continue;
        };
        latest.insert(
            node_key.clone(),
            (status, event.kind.as_str().to_string(), event.seq),
        );
    }
    for node in nodes.iter_mut() {
        let Some((to, source_event, event_seq)) = latest.get(&node.key) else {
            continue;
        };
        if *event_seq <= node.last_event_seq.unwrap_or(0) {
            continue;
        }
        if node.status == *to {
            node.last_event_seq = Some(*event_seq);
            continue;
        }
        let from = node.status;
        let transition_key = format!(
            "projection_rebuilt:{}:{}:{}",
            node.key,
            node.attempt,
            to.as_str()
        );
        let projection_seq = store.append_transition_event(
            &record.id,
            EventKind::ProjectionRebuilt,
            Some(&node.key),
            Some(node.attempt),
            &transition_key,
            json!({
                "nodeKey": node.key,
                "attempt": node.attempt,
                "from": from.as_str(),
                "to": to.as_str(),
                "sourceEvent": source_event,
                "sourceSeq": event_seq,
            }),
            now,
        )?;
        node.last_event_seq = Some(projection_seq);
        node.status = *to;
        if matches!(
            *to,
            NodeStatus::Succeeded
                | NodeStatus::Failed
                | NodeStatus::Cancelled
                | NodeStatus::Skipped
        ) && node.ended_at.is_none()
        {
            node.ended_at = Some(now.to_string());
        }
        store.put_node(node)?;
    }
    Ok(())
}

/// collect 阶段的事实包：节点行 + 本轮探测结果。
#[derive(Clone)]
pub(crate) struct OrchFacts {
    pub(crate) record: OrchestrationRecord,
    pub(crate) nodes: Vec<NodeRecord>,
    pub(crate) snapshot: TickSnapshot,
    pub(crate) probe_errors: Vec<(String, String)>,
    /// awaiting-input 节点的问题解析结果；apply 阶段据此建 gate。
    pub(crate) gate_questions: HashMap<String, crate::orchestration::gate::TaskQuestions>,
}

/// admit 阶段的输出：决策 + 需要落可见 note 的探测降级。
pub(crate) struct AdmitOutcome {
    decisions: Vec<Decision>,
    degraded: Vec<(String, String)>,
}

/// 投影修复是写操作，放在 collect 之前：collect 只读，不因探测失败固化裁决。
pub(crate) fn prepare_projection(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    now: &str,
) -> Result<(), String> {
    let mut nodes = store.nodes(&record.id)?;
    rebuild_projection_if_needed(store, record, &mut nodes, now)
}

/// 只读采集：节点行 + 宿主探测。补发与采证照旧是到期决策，由 apply 落地。
///
/// `force_due` 表示本编排由事件唤醒（hook / ack / 命令）驱动：唤醒本身就说明
/// 有状态变化，这次准入允许立即补发 / 重采，而不必等到节点 `next_due_at`。
pub(crate) fn collect_facts(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: OrchestrationRecord,
    now: &str,
    pty_slots: u8,
    force_due: bool,
) -> Result<OrchFacts, String> {
    let nodes = store.nodes(&record.id)?;
    let (snapshot, probe_errors, gate_questions) =
        build_snapshot(store, &record, &nodes, ports, now, pty_slots, force_due)?;
    Ok(OrchFacts {
        record,
        nodes,
        snapshot,
        probe_errors,
        gate_questions,
    })
}

pub(crate) fn admit(facts: &OrchFacts, jitter: &mut impl FnMut(i64) -> i64) -> AdmitOutcome {
    let mut decisions = sched::plan_tick_with_jitter(&facts.snapshot, jitter);
    // 单节点探测失败：落一条可见 note，只把该节点降级为 StatusUnknown（可重试），
    // 同轮其它节点照常决策（M6）。同一节点的两个探测失败只处理一次。
    let mut degraded: Vec<(String, String)> = Vec::new();
    for (node_key, detail) in &facts.probe_errors {
        if degraded.iter().any(|(key, _)| key == node_key) {
            continue;
        }
        degraded.push((node_key.clone(), detail.clone()));
        if decisions.iter().any(|decision| {
            matches!(
                decision,
                Decision::Fail { node_key: key, .. } | Decision::Retry { node_key: key, .. }
                    if key == node_key
            )
        }) {
            continue;
        }
        let node = facts
            .snapshot
            .nodes
            .iter()
            .find(|node| node.key == *node_key);
        if let Some(node) = node {
            sched::push_failure(
                &mut decisions,
                &facts.snapshot,
                node,
                ReasonCode::StatusUnknown,
                true,
                jitter,
            );
        } else {
            decisions.push(Decision::Fail {
                node_key: node_key.clone(),
                reason: ReasonCode::StatusUnknown,
                retryable: true,
            });
        }
    }
    AdmitOutcome {
        decisions,
        degraded,
    }
}

/// 全局准入的单一入口：本轮所有候选的事实一次转成决策。
///
/// 跨编排的优先级与配额排序在调度层扩展；tick 不再逐编排各自准入。
pub(crate) fn orch_credits() -> &'static std::sync::Mutex<HashMap<String, i64>> {
    pub(crate) static CREDITS: std::sync::OnceLock<std::sync::Mutex<HashMap<String, i64>>> =
        std::sync::OnceLock::new();
    CREDITS.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

/// 全局准入：跨编排按优先级 / DRR 排序后逐个准入，PTY 槽在编排间共享扣减。
pub(crate) fn admit_all(
    facts: &[OrchFacts],
    jitter: &mut impl FnMut(i64) -> i64,
    pty_slots: u8,
    now_ms: i64,
) -> Vec<AdmitOutcome> {
    if facts.len() <= 1 {
        return facts.iter().map(|facts| admit(facts, jitter)).collect();
    }
    let admissions: Vec<sched::OrchAdmission> = facts
        .iter()
        .map(|facts| sched::OrchAdmission {
            id: facts.record.id.clone(),
            priority: facts.record.priority,
            weight: facts.record.weight,
            waiting_since_ms: facts
                .snapshot
                .nodes
                .iter()
                .any(|node| matches!(node.status, NodeStatus::Pending | NodeStatus::Ready))
                .then(|| timestamp_ms(facts.record.started_at.as_deref()).unwrap_or(now_ms))
                .filter(|_| facts.record.status == OrchestrationStatus::Running),
            budget_blocked: facts.record.status == OrchestrationStatus::BudgetExhausted,
        })
        .collect();
    let mut credits = orch_credits()
        .lock()
        .expect("orchestration credits lock poisoned")
        .clone();
    let order = sched::order_admissions(&admissions, &mut credits, now_ms);
    *orch_credits()
        .lock()
        .expect("orchestration credits lock poisoned") = credits;

    let mut outcomes: Vec<Option<AdmitOutcome>> = (0..facts.len()).map(|_| None).collect();
    let mut remaining = pty_slots;
    for id in order {
        let index = facts
            .iter()
            .position(|facts| facts.record.id == id)
            .expect("admission id comes from the same batch");
        let mut adjusted = facts[index].clone();
        adjusted.snapshot.pty_slots = remaining;
        let outcome = admit(&adjusted, jitter);
        let dispatched = outcome
            .decisions
            .iter()
            .filter(|decision| matches!(decision, Decision::Dispatch { .. }))
            .count() as u8;
        remaining = remaining.saturating_sub(dispatched);
        outcomes[index] = Some(outcome);
    }
    outcomes
        .into_iter()
        .map(|outcome| {
            outcome.unwrap_or(AdmitOutcome {
                decisions: Vec::new(),
                degraded: Vec::new(),
            })
        })
        .collect()
}

pub(crate) fn apply_decisions(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    facts: &mut OrchFacts,
    outcome: AdmitOutcome,
    now: &str,
) -> Result<(), String> {
    for (node_key, detail) in &outcome.degraded {
        append_event(
            store,
            &facts.record.id,
            EventKind::Note,
            Some(node_key),
            None,
            json!({ "reason": ReasonCode::StatusUnknown.as_str(), "detail": detail }),
            now,
        )?;
    }
    if outcome.decisions.is_empty() {
        return Ok(());
    }

    let mut index: HashMap<String, usize> = HashMap::new();
    for (position, node) in facts.nodes.iter().enumerate() {
        index.insert(node.key.clone(), position);
    }
    // 快照与决策之间键漂移（新增节点键 / 存储行变化）不应让 wasm tick trap。
    let position_of = |node_key: &str| -> Result<usize, String> {
        index.get(node_key).copied().ok_or_else(|| {
            fail(
                ReasonCode::StatusUnknown,
                format!("node `{node_key}` is missing from the tick snapshot"),
            )
        })
    };
    let mut touched = false;
    // 同轮自动重试最多安排 max_parallel 个；其余按一个心跳周期顺延。
    let mut retries = 0u8;

    for decision in outcome.decisions {
        match decision {
            Decision::Dispatch { node_key, attempt } => {
                touched = true;
                let position = position_of(&node_key)?;
                dispatch_node(
                    store,
                    ports,
                    &mut facts.record,
                    &mut facts.nodes[position],
                    attempt,
                    now,
                )?;
            }
            Decision::Transition {
                node_key,
                to,
                reason,
            } => {
                touched = true;
                let position = position_of(&node_key)?;
                apply_node_transition(
                    store,
                    &facts.record.id,
                    &mut facts.nodes[position],
                    to,
                    reason,
                    now,
                )?;
            }
            Decision::Fail {
                node_key,
                reason,
                retryable,
            } => {
                touched = true;
                let position = position_of(&node_key)?;
                fail_node(
                    store,
                    ports,
                    &facts.record.id,
                    &mut facts.nodes[position],
                    reason,
                    retryable,
                    now,
                )?;
            }
            Decision::Retry {
                node_key,
                attempt,
                delay_ms,
                reason,
            } => {
                touched = true;
                let position = position_of(&node_key)?;
                // 失败事实必须照常落库（含旧 run 收敛），再把节点放回 Ready；
                // 直接置 Ready 会让旧进程与新 attempt 并发写。
                fail_node(
                    store,
                    ports,
                    &facts.record.id,
                    &mut facts.nodes[position],
                    reason,
                    true,
                    now,
                )?;
                let deferred_delay =
                    deferred_retry_delay(retries, facts.record.max_parallel, delay_ms);
                retries = retries.saturating_add(1);
                apply_retry(
                    store,
                    &facts.record,
                    &mut facts.nodes[position],
                    attempt,
                    deferred_delay,
                    reason,
                    now,
                )?;
            }
            Decision::Wait {
                node_key,
                reason,
                until_ms,
            } => {
                let position = position_of(&node_key)?;
                let node = &mut facts.nodes[position];
                if reason == WaitReason::LegacyNoGate {
                    // 历史节点无 gate 的迁移豁免：只发一次，不补建 gate。
                    store.append_transition_event(
                        &facts.record.id,
                        EventKind::GateLegacyExempt,
                        Some(&node.key),
                        Some(node.attempt),
                        &format!("gate_legacy_exempt:{}:{}", node.key, node.attempt),
                        json!({
                            "nodeKey": node.key,
                            "attempt": node.attempt,
                            "reason": WaitReason::LegacyNoGate.as_str(),
                        }),
                        now,
                    )?;
                }
                if node.wait_reason != Some(reason) || node.next_due_at != until_ms {
                    node.wait_reason = Some(reason);
                    node.next_due_at = until_ms;
                    touched = true;
                    store.put_node(node)?;
                }
            }
            Decision::Orchestration { to, reason } => {
                if to == OrchestrationStatus::BudgetExhausted {
                    emit_budget_dimensions(store, &facts.record, now)?;
                }
                apply_orchestration_transition(store, &mut facts.record, to, reason, now)?;
                touched = true;
            }
            Decision::CancelNode { node_key } => {
                touched = true;
                let position = position_of(&node_key)?;
                cancel_node(store, ports, &facts.record, &mut facts.nodes[position], now)?;
            }
            Decision::ResumeDispatch { node_key } => {
                touched = true;
                let position = position_of(&node_key)?;
                resume_dispatch(store, ports, &facts.record, &mut facts.nodes[position], now)?;
            }
            Decision::EnsureEvidence { node_key } => {
                touched = true;
                let position = position_of(&node_key)?;
                // worktree 隔离节点的改动必然归属本节点：不再扣除同编排其他写集。
                // legacy 共享树节点仍需要扣除，否则并行节点写入会被误判为越界。
                let worktree_isolated = matches!(
                    facts.nodes[position].worktree_state,
                    Some(
                        WorktreeState::Ready
                            | WorktreeState::Retained
                            | WorktreeState::CleanupPending
                    )
                );
                let concurrent: Vec<String> = if worktree_isolated {
                    Vec::new()
                } else {
                    facts
                        .nodes
                        .iter()
                        .filter(|node| node.key != node_key)
                        .flat_map(|node| node.write_scope.iter().cloned())
                        .collect()
                };
                let OrchFacts { record, nodes, .. } = &mut *facts;
                let node = &mut nodes[position];
                if let Err(detail) = ensure_evidence(store, ports, record, node, &concurrent, now) {
                    // 证据端口瞬时失败只降级本节点：落可见 note，下一到期点重采；
                    // 持续失败由 Verifying 超时判证据缺失（可重试），不冻结整轮 tick。
                    append_event(
                        store,
                        &record.id,
                        EventKind::Note,
                        Some(&node.key),
                        None,
                        json!({ "reason": ReasonCode::EvidenceMissing.as_str(), "detail": detail }),
                        now,
                    )?;
                }
                node.next_due_at = Some(now_ms(now)? + VERIFY_RETRY_MS);
                store.put_node(node)?;
            }
            Decision::OpenGate { node_key } => {
                touched = true;
                let position = position_of(&node_key)?;
                let questions = facts
                    .gate_questions
                    .get(&node_key)
                    .cloned()
                    .unwrap_or_else(|| crate::orchestration::gate::parse_questions(None));
                ensure_gate(
                    store,
                    ports,
                    &facts.record,
                    &mut facts.nodes[position],
                    &questions,
                    now,
                )?;
            }
        }
    }

    for node in &facts.nodes {
        if node_is_active(node.status) {
            ensure_lease(store, &facts.record.id, node, now)?;
        } else if store
            .get_lease(&lease_id(&facts.record.id, &node.key))?
            .is_some()
        {
            store.delete_lease(&lease_id(&facts.record.id, &node.key))?;
            append_event(
                store,
                &facts.record.id,
                EventKind::LeaseReleased,
                Some(&node.key),
                Some(node.attempt),
                json!({ "nodeKey": node.key, "reason": "terminal" }),
                now,
            )?;
        }
    }
    record_decisions(store, &facts.record, &facts.nodes, now)?;
    if touched {
        // claim_dispatch 已把派发计数写进存储；facts.record 是 tick 开头的快照，
        // 直接用旧值回写会吞掉本轮的 +1，必须先取回最新计数。
        if let Some(latest) = store.get(&facts.record.id)? {
            facts.record.dispatches_used = latest.dispatches_used;
            facts.record.fork_sessions_used = latest.fork_sessions_used;
        }
        facts.record.updated_at = now.to_string();
        store.put(&facts.record)?;
    }
    Ok(())
}

/// 决策日志：只写「未派发 / 等待 / 失败」的摘要；同 (action, reason) 连续相同不重复。
pub(crate) fn record_decisions(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    nodes: &[NodeRecord],
    now: &str,
) -> Result<(), String> {
    let recent = store.decision_log(&record.id, 200)?;
    for node in nodes {
        let (action, reason) = match node.status {
            NodeStatus::Failed => (
                "fail".to_string(),
                node.failure_reason
                    .map(|reason| reason.as_str())
                    .unwrap_or("unknown")
                    .to_string(),
            ),
            NodeStatus::Blocked => (
                "blocked".to_string(),
                ReasonCode::DependencyFailed.as_str().to_string(),
            ),
            NodeStatus::Ready | NodeStatus::Pending => {
                let Some(wait) = node.wait_reason else {
                    continue;
                };
                (format!("wait:{}", wait.as_str()), wait.as_str().to_string())
            }
            NodeStatus::AwaitingInput => (
                "wait:gate".to_string(),
                node.wait_reason
                    .unwrap_or(WaitReason::Gate)
                    .as_str()
                    .to_string(),
            ),
            NodeStatus::Dispatching
            | NodeStatus::Running
            | NodeStatus::Verifying
            | NodeStatus::Succeeded
            | NodeStatus::Cancelled
            | NodeStatus::Skipped => continue,
        };
        let last = recent
            .iter()
            .find(|row| row.node_key.as_deref() == Some(node.key.as_str()));
        if last.is_some_and(|row| row.action == action && row.reason == reason) {
            continue;
        }
        let digest = request_digest(&[
            node.key.as_str(),
            action.as_str(),
            reason.as_str(),
            &node.attempt.to_string(),
        ]);
        store.append_decision(&DecisionLogRecord {
            id: 0,
            orchestration_id: record.id.clone(),
            at: now.to_string(),
            trigger: "tick".to_string(),
            input_digest: digest,
            action,
            reason,
            node_key: Some(node.key.clone()),
        })?;
    }
    Ok(())
}

/// 预算耗尽时逐个维度发事件；幂等键绑定已用量，重放不重复。
pub(crate) fn emit_budget_dimensions(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    now: &str,
) -> Result<(), String> {
    let limits = effective_limits(record);
    let now_ms = now_ms(now)?;
    let started = timestamp_ms(record.started_at.as_deref()).unwrap_or(now_ms);
    let wall_used = ((now_ms.saturating_sub(started)).max(0) / 1000) as u64;
    if wall_used >= limits.wall_secs {
        store.append_transition_event(
            &record.id,
            EventKind::BudgetDimension,
            None,
            None,
            &format!("budget_dimension:wall:{wall_used}"),
            json!({
                "dimension": "wall",
                "scope": "orchestration",
                "used": wall_used,
                "limit": limits.wall_secs,
                "unit": "s",
                "action": "exhausted",
            }),
            now,
        )?;
    }
    if record.dispatches_used >= limits.dispatches {
        store.append_transition_event(
            &record.id,
            EventKind::BudgetDimension,
            None,
            None,
            &format!("budget_dimension:dispatches:{}", record.dispatches_used),
            json!({
                "dimension": "dispatches",
                "scope": "orchestration",
                "used": record.dispatches_used,
                "limit": limits.dispatches,
                "unit": "count",
                "action": "exhausted",
            }),
            now,
        )?;
    }
    Ok(())
}

pub(crate) fn lease_id(orchestration_id: &str, node_key: &str) -> String {
    format!("{orchestration_id}:{node_key}")
}

/// 派发 / 心跳共用：保留首次获取时间，只推进 heartbeat 与 stale_at。
pub(crate) fn ensure_lease(
    store: &impl OrchStore,
    orchestration_id: &str,
    node: &NodeRecord,
    now: &str,
) -> Result<(), String> {
    if node.write_scope.is_empty() {
        return Ok(());
    }
    let now_ms = now_ms(now)?;
    let id = lease_id(orchestration_id, &node.key);
    let acquired = store
        .get_lease(&id)?
        .map(|lease| lease.acquired_at)
        .unwrap_or(now_ms);
    store.upsert_lease(&LeaseRecord {
        id,
        orchestration_id: orchestration_id.to_string(),
        node_key: node.key.clone(),
        scopes: node.write_scope.clone(),
        holder_run_id: node.run_id.clone().unwrap_or_default(),
        acquired_at: acquired,
        heartbeat_at: now_ms,
        stale_at: now_ms + LEASE_TTL_MS,
    })
}

/// gate 到期：置 expired、写事件、编排暂停；节点保持 awaiting-input（不判失败）。
pub(crate) fn expire_due_gates(
    store: &impl OrchStore,
    record: &mut OrchestrationRecord,
    now_ms: i64,
    now: &str,
) -> Result<(), String> {
    let mut expired = false;
    for gate in store.open_gates(&record.id)? {
        if gate.status != GateStatus::Open || gate.deadline_at > now_ms {
            continue;
        }
        if store.expire_gate(&gate.id, now)? {
            append_event(
                store,
                &record.id,
                EventKind::GateExpired,
                Some(&gate.node_key),
                Some(gate.attempt),
                json!({ "gateId": gate.id, "deadlineAt": gate.deadline_at }),
                now,
            )?;
            expired = true;
        }
    }
    if expired && record.status == OrchestrationStatus::Running {
        apply_orchestration_transition(
            store,
            record,
            OrchestrationStatus::Paused,
            Some(ReasonCode::GateTimeout),
            now,
        )?;
    }
    Ok(())
}

/// 建 gate：条件插入（同节点同 attempt 仅一个 open）→ gate_opened → 节点等待原因。
pub(crate) fn ensure_gate(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    questions: &crate::orchestration::gate::TaskQuestions,
    now: &str,
) -> Result<(), String> {
    let deadline_at = now_ms(now)? + effective_limits(record).gate_timeout_secs as i64 * 1000;
    let raw = if questions.raw.is_null() {
        json!({ "missing": true })
    } else {
        questions.raw.clone()
    };
    let suffix = questions.digest.chars().take(8).collect::<String>();
    let gate = GateRecord {
        id: format!("{}:{}:{}:{}", record.id, node.key, node.attempt, suffix),
        orchestration_id: record.id.clone(),
        node_key: node.key.clone(),
        attempt: node.attempt,
        kind: questions.kind().as_str().to_string(),
        questions: raw,
        status: GateStatus::Open,
        deadline_at,
        decision: None,
        decided_by: None,
        created_at: now.to_string(),
        decided_at: None,
        reply_command_id: None,
        reply_state: None,
        reply_error: None,
        answer_digest: None,
    };
    let created = store.open_gate(&gate)?;
    node.wait_reason = Some(WaitReason::Gate);
    node.next_due_at = Some(deadline_at);
    store.put_node(node)?;
    if created {
        append_event(
            store,
            &record.id,
            EventKind::GateOpened,
            Some(&node.key),
            Some(node.attempt),
            json!({
                "gateId": gate.id,
                "kind": gate.kind,
                "tool": questions.items.first().and_then(|item| item.tool.clone()),
                "questionsDigest": questions.digest,
                "deadlineAt": deadline_at,
            }),
            now,
        )?;
        if let Some(answer) =
            crate::orchestration::gate::policy_decision(record.gate_policy, questions)
        {
            apply_auto_answer(store, ports, record, node, &gate, &answer, questions, now)?;
        }
    }
    Ok(())
}

/// 策略自动答复：落 answered + 审计 + 事件，回注能力不足时显式 unconfirmed。
pub(crate) fn apply_auto_answer(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &NodeRecord,
    gate: &GateRecord,
    answer: &crate::orchestration::gate::AutoAnswer,
    questions: &crate::orchestration::gate::TaskQuestions,
    now: &str,
) -> Result<(), String> {
    let digest = crate::orchestration::gate::answer_digest(&answer.option, "");
    let decision = json!({
        "option": answer.option,
        "source": "policy",
        "policy": answer.policy,
    });
    if !store.answer_gate(&gate.id, &decision, "policy", &digest, now)? {
        return Ok(());
    }
    let (command_id, reply_state, reply_error) =
        deliver_gate_reply(ports, node, &answer.option, "");
    store.set_gate_reply(&gate.id, command_id, &reply_state, reply_error.as_deref())?;
    store.insert_gate_audit(&GateAuditRecord {
        id: format!("{}:audit:{}", gate.id, now_ms(now)?),
        gate_id: gate.id.clone(),
        orchestration_id: record.id.clone(),
        node_key: node.key.clone(),
        attempt: node.attempt,
        kind: gate.kind.clone(),
        tool_name: questions.items.first().and_then(|item| item.tool.clone()),
        request_digest: Some(questions.digest.clone()),
        decision: answer.option.clone(),
        policy: answer.policy.to_string(),
        at: now.to_string(),
    })?;
    append_event(
        store,
        &record.id,
        EventKind::GateAnswered,
        Some(&node.key),
        Some(node.attempt),
        json!({
            "gateId": gate.id,
            "decision": answer.option,
            "policy": answer.policy,
            "replyState": reply_state,
        }),
        now,
    )?;
    Ok(())
}

/// 回注通道：桥接优先，PTY 降级；只有「回执 + 状态离开」才算 acknowledged。
pub(crate) fn deliver_gate_reply(
    ports: &impl RuntimePort,
    node: &NodeRecord,
    option: &str,
    text: &str,
) -> (Option<i64>, String, Option<String>) {
    let Some(run_id) = node.run_id.as_deref() else {
        return (
            None,
            "unconfirmed".to_string(),
            Some("run is not started".to_string()),
        );
    };
    let body = if text.is_empty() {
        option.to_string()
    } else {
        format!("{option}\n{text}")
    };
    match ports.send(run_id, &body) {
        Ok(command_id) => {
            let state = match ports.command_state(run_id, command_id) {
                Ok(Some(dispatch::CommandState::Done)) => match ports.task_status(run_id) {
                    Ok(Some(TaskStatus::Asking)) => "pending",
                    _ => "acknowledged",
                },
                Ok(Some(dispatch::CommandState::Failed(_))) => {
                    return (
                        Some(command_id),
                        "failed".to_string(),
                        Some(format!(
                            "bridge command failed (reply {} bytes)",
                            body.len()
                        )),
                    )
                }
                Ok(Some(dispatch::CommandState::Pending)) | Ok(None) => "unconfirmed",
                Err(_) => "unconfirmed",
            };
            (Some(command_id), state.to_string(), None)
        }
        Err(_) => match ports.input_pty(run_id, &format!("{body}\n")) {
            Ok(()) => match ports.task_status(run_id) {
                Ok(Some(TaskStatus::Asking)) => (
                    None,
                    "unconfirmed".to_string(),
                    Some("pty write without task state change".to_string()),
                ),
                _ => (None, "acknowledged".to_string(), None),
            },
            Err(_) => (
                None,
                "failed".to_string(),
                Some(format!(
                    "both reply channels failed (reply {} bytes)",
                    body.len()
                )),
            ),
        },
    }
}

/// 同轮重试顺延：第 `index` 个 Retry 在 `index >= max_parallel` 时多等一个心跳周期。
pub(crate) fn deferred_retry_delay(index: u8, max_parallel: u8, delay_ms: i64) -> i64 {
    if index < max_parallel.max(1) {
        delay_ms
    } else {
        delay_ms.saturating_add(DUE_HEARTBEAT_MS)
    }
}

pub(crate) fn tick_one(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    mut record: OrchestrationRecord,
    now: &str,
    pty_slots: u8,
) -> Result<(), String> {
    if record.status == OrchestrationStatus::Planning {
        return tick_planner(store, ports, &mut record, now);
    }
    prepare_projection(store, &record, now)?;
    // 全量 tick 是兼容入口：它本身就是一次强制轮询，保留即时补发 / 采证语义。
    let mut facts = collect_facts(store, ports, record, now, pty_slots, true)?;
    let mut jitter = random_jitter;
    let outcome = admit(&facts, &mut jitter);
    apply_decisions(store, ports, &mut facts, outcome, now)
}

/// equal jitter 的上界随机数：失败时回退中点，避免退避归零造成重试风暴。
pub(crate) fn random_jitter(upper: i64) -> i64 {
    if upper <= 0 {
        return 0;
    }
    let mut bytes = [0u8; 8];
    let Ok(()) = getrandom::fill(&mut bytes) else {
        return upper / 2;
    };
    (u64::from_le_bytes(bytes) % (upper as u64 + 1)) as i64
}

pub(crate) fn is_terminal(status: OrchestrationStatus) -> bool {
    matches!(
        status,
        OrchestrationStatus::Cancelled
            | OrchestrationStatus::Completed
            | OrchestrationStatus::Failed
            | OrchestrationStatus::BudgetExhausted
    )
}

pub(crate) fn is_integration_path(path: &str) -> bool {
    INTEGRATION_PREFIXES
        .iter()
        .any(|prefix| path.starts_with(prefix))
}
