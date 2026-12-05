//! 编排 tick 与执行闭环：投影、准入、派发、证据、收敛。

use super::*;

// ==================== tick ====================

pub(crate) fn tick(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    now: &str,
) -> Result<TickReport, String> {
    let mut report = TickReport::default();
    let records = store.list(None)?;
    for record in records {
        if !matches!(
            record.status,
            OrchestrationStatus::Planning
                | OrchestrationStatus::Running
                | OrchestrationStatus::Pausing
                | OrchestrationStatus::Cancelling
                | OrchestrationStatus::BudgetExhausted
        ) {
            continue;
        }
        // 预算耗尽后仍要收敛活跃 run（interrupt→宽限→close）；全部节点已
        // 落定就不再进 tick，避免终态编排 1Hz 空转。
        if record.status == OrchestrationStatus::BudgetExhausted
            && !store.nodes(&record.id)?.iter().any(|node| {
                matches!(
                    node.status,
                    NodeStatus::Dispatching
                        | NodeStatus::Running
                        | NodeStatus::AwaitingInput
                        | NodeStatus::Verifying
                )
            })
        {
            continue;
        }
        report.ticked += 1;
        let id = record.id.clone();
        // 每编排重算全局 PTY 余量：同一轮 tick 里前一个编排刚启动的 run
        // 必须计入后一个编排的可用槽位，否则总派发会突破 ptyQuota。
        // 探测失败只影响本编排：记错误并把余量当 0（不派发），不丢掉整轮 tick。
        let pty_slots = match ports.pty_slots() {
            Ok(slots) => slots,
            Err(error) => {
                report.errors.push((id.clone(), error));
                0
            }
        };
        if let Err(error) = tick_one(store, ports, record, now, pty_slots) {
            report.errors.push((id, error));
        }
    }
    Ok(report)
}

/// 写命令的稳定摘要：只覆盖业务关键字段，不含正文。
pub(crate) fn request_digest(parts: &[&str]) -> String {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    for part in parts {
        for byte in part.as_bytes() {
            hash ^= u64::from(*byte);
            hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
        hash ^= 0xff;
    }
    format!("{hash:016x}")
}

pub(crate) fn attach_receipt(mut result: Value, receipt: Value) -> Value {
    if let Some(object) = result.as_object_mut() {
        object.insert("receipt".to_string(), receipt);
        result
    } else {
        json!({ "result": result, "receipt": receipt })
    }
}

/// 把写命令包进命令回执：同一 commandId 重放不重复执行副作用。
pub(crate) fn with_receipt(
    store: &impl OrchStore,
    command_id: Option<&str>,
    kind: &str,
    orchestration_id: &str,
    digest: &str,
    now: &str,
    run: impl FnOnce() -> Result<Value, String>,
) -> Result<Value, String> {
    let Some(command_id) = command_id else {
        let result = run()?;
        return Ok(attach_receipt(
            result,
            json!({ "applied": true, "idempotentBy": "behavior" }),
        ));
    };
    if let Some(existing) = store.get_receipt(command_id)? {
        if existing.request_digest != digest {
            return Err(format!(
                "command-id-conflict: command `{command_id}` was used with different arguments"
            ));
        }
        return match existing.status.as_str() {
            "applied" => Ok(attach_receipt(
                existing.result.unwrap_or_else(|| json!({})),
                json!({ "applied": true, "alreadyApplied": true, "commandId": command_id }),
            )),
            "accepted" => Ok(json!({
                "receipt": { "commandId": command_id, "status": "in-progress" }
            })),
            _ => Err(format!(
                "{}: command `{command_id}` was rejected",
                existing.error_code.as_deref().unwrap_or("command-rejected")
            )),
        };
    }
    store.insert_receipt(&CommandReceipt {
        command_id: command_id.to_string(),
        orchestration_id: orchestration_id.to_string(),
        kind: kind.to_string(),
        request_digest: digest.to_string(),
        status: "accepted".to_string(),
        result: None,
        error_code: None,
        at: now.to_string(),
        finished_at: None,
    })?;
    match run() {
        Ok(result) => {
            store.finish_receipt(command_id, "applied", Some(&result), None, now)?;
            Ok(attach_receipt(
                result,
                json!({ "applied": true, "commandId": command_id }),
            ))
        }
        Err(error) => {
            store.finish_receipt(command_id, "rejected", None, Some(&error), now)?;
            Err(error)
        }
    }
}

/// 只读查询命令回执；未命中显性失败，不返回空成功。
pub(crate) fn command_status(store: &impl OrchStore, command_id: &str) -> Result<Value, String> {
    let receipt = store
        .get_receipt(command_id)?
        .ok_or_else(|| format!("command-not-found: `{command_id}`"))?;
    Ok(json!({
        "commandId": receipt.command_id,
        "orchestrationId": receipt.orchestration_id,
        "kind": receipt.kind,
        "status": receipt.status,
        "result": receipt.result,
        "errorCode": receipt.error_code,
        "at": receipt.at,
        "finishedAt": receipt.finished_at,
    }))
}

/// 以注入时钟驱动一次全量 tick；生产路径走 [`tick`]，测试用固定时钟推进。
pub(crate) fn tick_with_clock(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    clock: &impl crate::orchestration::clock::Clock,
) -> Result<TickReport, String> {
    tick(store, ports, &clock.now_rfc3339())
}

/// 到期队列兜底心跳：没有明确到期点时 5 秒重评估一次。
pub(crate) const DUE_HEARTBEAT_MS: i64 = 5_000;
/// Verifying 证据重采间隔。
pub(crate) const VERIFY_RETRY_MS: i64 = 5_000;
/// 单轮到期的编排上限。
pub(crate) const DUE_BATCH_LIMIT: usize = 64;

pub(crate) fn is_due_active(status: OrchestrationStatus) -> bool {
    matches!(
        status,
        OrchestrationStatus::Planning
            | OrchestrationStatus::Running
            | OrchestrationStatus::Pausing
            | OrchestrationStatus::Cancelling
            | OrchestrationStatus::BudgetExhausted
    )
}

pub(crate) fn node_is_active(status: NodeStatus) -> bool {
    matches!(
        status,
        NodeStatus::Dispatching
            | NodeStatus::Running
            | NodeStatus::AwaitingInput
            | NodeStatus::Verifying
    )
}

pub(crate) fn timestamp_ms(timestamp: Option<&str>) -> Option<i64> {
    timestamp
        .and_then(crate::config::model::unix_from_rfc3339)
        .map(|seconds| seconds as i64 * 1000)
}

/// 汇总编排所有到期维度，返回下一次重新评估的时间与原因。
pub(crate) fn compute_next_due(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    nodes: &[NodeRecord],
    now_ms: i64,
) -> Result<(i64, Vec<String>), String> {
    pub(crate) fn consider(
        next: &mut Option<i64>,
        reasons: &mut Vec<String>,
        at: i64,
        reason: &str,
    ) {
        match *next {
            Some(current) if at > current => return,
            Some(current) if at == current => {
                if !reasons.iter().any(|existing| existing == reason) {
                    reasons.push(reason.to_string());
                }
            }
            _ => {
                *next = Some(at);
                reasons.clear();
                reasons.push(reason.to_string());
            }
        }
    }

    let mut next = None;
    let mut reasons = Vec::new();

    if matches!(
        record.status,
        OrchestrationStatus::Running
            | OrchestrationStatus::Pausing
            | OrchestrationStatus::BudgetExhausted
    ) {
        if let Some(started) = timestamp_ms(record.started_at.as_deref()) {
            consider(
                &mut next,
                &mut reasons,
                started + record.budget.max_wall_seconds as i64 * 1000,
                "wall",
            );
        }
    }

    for node in nodes {
        if let Some(at) = node.next_due_at {
            consider(&mut next, &mut reasons, at, "node-due");
        }
        if let Some(cancel_at) = timestamp_ms(node.cancel_requested_at.as_deref()) {
            consider(
                &mut next,
                &mut reasons,
                cancel_at + dispatch::CANCEL_GRACE_MS,
                "cancel-grace",
            );
        }
    }

    for gate in store.open_gates(&record.id)? {
        consider(&mut next, &mut reasons, gate.deadline_at, "gate-deadline");
    }

    let wants_dispatch = nodes
        .iter()
        .any(|node| matches!(node.status, NodeStatus::Pending | NodeStatus::Ready));
    if wants_dispatch && record.dispatches_used >= record.budget.max_dispatches {
        consider(&mut next, &mut reasons, now_ms, "budget");
    }

    Ok(match next {
        Some(at) => (at, reasons),
        None => (now_ms + DUE_HEARTBEAT_MS, vec!["heartbeat".to_string()]),
    })
}

pub(crate) fn reschedule_due(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    now_ms: i64,
) -> Result<(), String> {
    if !is_due_active(record.status) {
        store.delete_due(&record.id)?;
        return Ok(());
    }
    let nodes = store.nodes(&record.id)?;
    if record.status == OrchestrationStatus::BudgetExhausted
        && !nodes.iter().any(|node| node_is_active(node.status))
    {
        store.delete_due(&record.id)?;
        return Ok(());
    }
    let (next_wake_at, reasons) = compute_next_due(store, record, &nodes, now_ms)?;
    store.upsert_due(&DueRecord::new(
        &record.id,
        next_wake_at,
        reasons,
        record.updated_at.clone(),
    ))
}

/// 到期驱动的 tick：主集（due 行到期）+ 自愈集（活跃但缺 due 行）。
pub(crate) fn tick_due(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    now: &str,
) -> Result<TickReport, String> {
    let now_ms_value = now_ms(now)?;
    for lease in store.stale_leases(now_ms_value, 64)? {
        store.delete_lease(&lease.id)?;
        append_event(
            store,
            &lease.orchestration_id,
            EventKind::LeaseReleased,
            Some(&lease.node_key),
            None,
            json!({ "nodeKey": lease.node_key, "reason": "stale" }),
            now,
        )?;
        let _ = crate::orchestration::wake::enqueue(crate::orchestration::wake::WakeSignal {
            orchestration_id: Some(lease.orchestration_id.clone()),
            node_key: Some(lease.node_key.clone()),
            source: crate::orchestration::wake::WakeSource::Hook,
            dedup_key: format!("lease-stale:{}", lease.id),
            at_ms: now_ms_value,
        });
    }
    let mut candidates: Vec<String> = Vec::new();
    let mut woke: Vec<String> = Vec::new();
    crate::orchestration::wake::drain_with(
        crate::orchestration::wake::WAKE_SIGNAL_LIMIT,
        now_ms_value,
        |batch| {
            for signal in batch {
                if let Some(id) = signal.orchestration_id {
                    if !woke.contains(&id) {
                        woke.push(id.clone());
                    }
                    if !candidates.contains(&id) {
                        candidates.push(id);
                    }
                }
            }
        },
    );
    for record in store.list(None)? {
        if is_due_active(record.status) && store.get_due(&record.id)?.is_none() {
            candidates.push(record.id);
        }
    }
    for due in store.list_due(now_ms_value, DUE_BATCH_LIMIT)? {
        if !candidates.contains(&due.orchestration_id) {
            candidates.push(due.orchestration_id);
        }
    }

    let mut report = TickReport::default();
    let mut pending: Vec<OrchFacts> = Vec::new();
    let mut pty_slots: Option<u8> = None;
    for id in candidates {
        let Some(mut record) = store.get(&id)? else {
            store.delete_due(&id)?;
            continue;
        };
        if !is_due_active(record.status) {
            store.delete_due(&id)?;
            continue;
        }
        // gate 到期先于本轮决策：过期后节点保持 awaiting-input，编排落 Paused。
        expire_due_gates(store, &mut record, now_ms_value, now)?;
        if !is_due_active(record.status) {
            store.delete_due(&id)?;
            continue;
        }
        if record.status == OrchestrationStatus::BudgetExhausted
            && !store
                .nodes(&id)?
                .iter()
                .any(|node| node_is_active(node.status))
        {
            store.delete_due(&id)?;
            continue;
        }
        // 全局 PTY 余量一轮只探测一次：准入用同一快照，避免每个编排各自重算。
        let slots = match pty_slots {
            Some(slots) => slots,
            None => match ports.pty_slots() {
                Ok(slots) => {
                    pty_slots = Some(slots);
                    slots
                }
                Err(error) => {
                    report.errors.push((id.clone(), error));
                    0
                }
            },
        };
        if record.status == OrchestrationStatus::Planning {
            report.ticked += 1;
            let id = record.id.clone();
            match tick_planner(store, ports, &mut record, now) {
                Ok(()) => crate::orchestration::wake::record_drain_success(),
                Err(error) => {
                    crate::orchestration::wake::record_drain_error(&error);
                    report.errors.push((id, error));
                }
            }
            if let Some(record) = store.get(&record.id)? {
                reschedule_due(store, &record, now_ms_value)?;
            }
            continue;
        }
        if let Err(error) = prepare_projection(store, &record, now) {
            report.errors.push((id, error));
            continue;
        }
        let force_due = woke.contains(&record.id);
        match collect_facts(store, ports, record, now, slots, force_due) {
            Ok(facts) => pending.push(facts),
            Err(error) => report.errors.push((id, error)),
        }
    }

    let mut jitter = random_jitter;
    let outcomes = admit_all(&pending, &mut jitter, pty_slots.unwrap_or(0), now_ms_value);
    for (mut facts, outcome) in pending.into_iter().zip(outcomes) {
        let id = facts.record.id.clone();
        report.ticked += 1;
        match apply_decisions(store, ports, &mut facts, outcome, now) {
            Ok(()) => {
                crate::orchestration::wake::record_drain_success();
                if crate::orchestration::wake::saturated() {
                    store.append_transition_event(
                        &id,
                        EventKind::WakeSaturated,
                        None,
                        None,
                        &format!("wake_saturated:{id}:{now_ms_value}"),
                        json!({ "pending": crate::orchestration::wake::pending_len() }),
                        now,
                    )?;
                }
            }
            Err(error) => {
                crate::orchestration::wake::record_drain_error(&error);
                // 事件面是错误可见性的兜底；事件写失败时仍保留 report.errors。
                let _ = store.append_transition_event(
                    &id,
                    EventKind::WakeDegraded,
                    None,
                    None,
                    &format!("wake_degraded:{id}:{now_ms_value}"),
                    json!({ "reason": error }),
                    now,
                );
                report.errors.push((id.clone(), error));
            }
        }
        if let Some(record) = store.get(&id)? {
            reschedule_due(store, &record, now_ms_value)?;
        }
    }
    Ok(report)
}
