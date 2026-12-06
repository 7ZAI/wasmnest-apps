//! 证据构建：调度快照、验收判定与工作单。

use super::*;

/// 返回（调度快照，单节点探测错误）。探测错误不再 `?` 上抛：一个节点的 IPC
/// 失败不能丢掉整轮 tick，也不能让编排每秒报错却不前进（M6）。
pub(crate) fn build_snapshot(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    nodes: &[NodeRecord],
    ports: &impl RuntimePort,
    now: &str,
    pty_slots: u8,
    force_due: bool,
) -> Result<
    (
        TickSnapshot,
        Vec<(String, String)>,
        HashMap<String, crate::orchestration::gate::TaskQuestions>,
    ),
    String,
> {
    let now_ms = now_ms(now)?;
    let limits = effective_limits(record);
    let mut facts = Vec::with_capacity(nodes.len());
    let mut probe_errors = Vec::new();
    let mut gate_questions = HashMap::new();
    let open_gates = store.open_gates(&record.id)?;
    for node in nodes {
        let active = matches!(
            node.status,
            NodeStatus::Dispatching
                | NodeStatus::Running
                | NodeStatus::AwaitingInput
                | NodeStatus::Verifying
        );
        let active_run = node.run_id.as_deref().filter(|_| active);
        let task_status = match active_run {
            Some(run_id) => match ports.task_status(run_id) {
                Ok(status) => status,
                Err(detail) => {
                    probe_errors.push((node.key.clone(), format!("task_status: {detail}")));
                    None
                }
            },
            None => None,
        };
        let bridge_ready = match active_run {
            Some(run_id) => match ports.bridge_ready(run_id) {
                Ok(ready) => ready,
                Err(detail) => {
                    probe_errors.push((node.key.clone(), format!("bridge_ready: {detail}")));
                    false
                }
            },
            None => false,
        };
        let has_open_gate = open_gates.iter().any(|gate| {
            gate.node_key == node.key
                && matches!(
                    gate.status,
                    crate::orchestration::model::GateStatus::Open
                        | crate::orchestration::model::GateStatus::Expired
                )
        });
        // 仅 awaiting-input 需要读问题；其它状态不额外探测任务注解槽。
        let mut gate_digest = None;
        if node.status == NodeStatus::AwaitingInput {
            match active_run {
                Some(run_id) => match ports.task_questions(run_id) {
                    Ok(raw) => {
                        let questions = crate::orchestration::gate::parse_questions(raw.as_ref());
                        gate_digest = Some(questions.digest.clone());
                        gate_questions.insert(node.key.clone(), questions);
                    }
                    Err(detail) => {
                        probe_errors.push((node.key.clone(), format!("task_questions: {detail}")));
                    }
                },
                None => {
                    let questions = crate::orchestration::gate::parse_questions(None);
                    gate_digest = Some(questions.digest.clone());
                    gate_questions.insert(node.key.clone(), questions);
                }
            }
        }
        let evidence = if node.status == NodeStatus::Verifying {
            let evidence = evidence_for_attempt(store, record, node)?;
            verdict_from_evidence(node, &evidence)
        } else {
            None
        };
        // legacy 共享树节点上，并发写者存在时的越界结论仍有归属歧义；
        // 新节点进入 worktree 后恒为确定性越界。
        let isolation = match node.worktree_state {
            Some(
                WorktreeState::Ready | WorktreeState::Retained | WorktreeState::CleanupPending,
            ) => WorktreeIsolation::Worktree,
            Some(WorktreeState::LegacySharedTree) | None => WorktreeIsolation::SharedTree {
                concurrent_writers: matches!(
                    &evidence,
                    Some(Verdict::Failed {
                        reason: ReasonCode::ScopeViolation,
                        retryable: true,
                    })
                ),
            },
        };
        facts.push(NodeFacts {
            key: node.key.clone(),
            status: node.status,
            attempt: node.attempt,
            depends_on: node.depends_on.clone(),
            write_scope: node.write_scope.clone(),
            task_status,
            dispatched_at_ms: ms(node.dispatched_at.as_deref()),
            bridge_ready,
            // 任务行在派发时即 InProgress，但 prompt 可能还没发出：只有拿到
            // send 回执（command_id 落库）才允许离开 Dispatching。
            send_acknowledged: node.command_id.is_some(),
            timeout_secs: limits.node_timeout_secs,
            verifying_started_at_ms: ms(node.verifying_started_at.as_deref()),
            evidence,
            max_attempts: node.max_attempts,
            attempt_overrun: node.attempt_overrun > 0,
            isolation,
            next_due_at_ms: node.next_due_at,
            wait_reason: node.wait_reason,
            resume_due: node.status == NodeStatus::Dispatching
                && node.command_id.is_none()
                && (force_due || node.next_due_at.map_or(true, |due| due <= now_ms)),
            evidence_due: node.status == NodeStatus::Verifying
                && (force_due || node.next_due_at.map_or(true, |due| due <= now_ms)),
            has_open_gate,
            gate_digest,
            gate_legacy: node.worktree_state == Some(WorktreeState::LegacySharedTree),
        });
    }
    Ok((
        TickSnapshot {
            status: record.status,
            now_ms,
            max_parallel: record.max_parallel,
            pty_slots,
            started_at_ms: ms(record.started_at.as_deref()),
            max_wall_secs: record.budget.max_wall_seconds,
            dispatches_used: record.dispatches_used,
            max_dispatches: record.budget.max_dispatches,
            verify_window_ms: limits.verify_window_secs as i64 * 1000,
            backoff_ms: limits.backoff_ms,
            nodes: facts,
        },
        probe_errors,
        gate_questions,
    ))
}

pub(crate) fn evidence_for_attempt(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    node: &NodeRecord,
) -> Result<Vec<EvidenceRecord>, String> {
    Ok(store
        .evidence(&record.id)?
        .into_iter()
        .filter(|evidence| evidence.node_key == node.key && evidence.attempt == node.attempt)
        .collect())
}

pub(crate) fn payload_string_array(payload: &Value, key: &str) -> Vec<String> {
    payload
        .get(key)
        .and_then(Value::as_array)
        .map(|values| {
            values
                .iter()
                .filter_map(|value| value.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// 本 attempt 的证据是否成套：Note 是终局说明（缺 pre 快照，不再重采）；
/// 否则必须有 Diff，且按验收类型有对应验收证据。半套写（diff 已落库、
/// 验收写入失败）不算成套，必须重采补齐，否则会被按 NotRun 误判证据缺失。
pub(crate) fn evidence_complete(acceptance: &Acceptance, evidence: &[EvidenceRecord]) -> bool {
    if evidence.iter().any(|row| row.kind == EvidenceKind::Note) {
        return true;
    }
    if !evidence.iter().any(|row| row.kind == EvidenceKind::Diff) {
        return false;
    }
    match acceptance {
        Acceptance::None => true,
        Acceptance::Command { .. } => evidence.iter().any(|row| row.kind == EvidenceKind::Command),
        Acceptance::Verdict { .. } => evidence.iter().any(|row| row.kind == EvidenceKind::Verdict),
    }
}

/// 从已落库的证据重建裁决（live tick 与重启 replay 共用同一解释）。
/// 证据不成套时返回 None：继续等重采 / 验证超时，不能按 NotRun 提前判死。
pub(crate) fn verdict_from_evidence(
    node: &NodeRecord,
    evidence: &[EvidenceRecord],
) -> Option<Verdict> {
    if !evidence_complete(&node.acceptance, evidence) {
        return None;
    }
    let diff = evidence
        .iter()
        .find(|evidence| evidence.kind == EvidenceKind::Diff);
    let report = evidence::EvidenceReport {
        task_completed: true,
        post_snapshot_available: diff.is_some(),
        // 端口错误从不落库，所以从证据重建的 report 里该集合恒为空。
        port_errors: vec![],
        changed_files: diff
            .map(|diff| payload_string_array(&diff.payload, "files"))
            .unwrap_or_default(),
        scope_violations: diff
            .map(|diff| payload_string_array(&diff.payload, "scopeViolations"))
            .unwrap_or_default(),
        concurrent_writers: diff
            .and_then(|diff| diff.payload.get("concurrentWriters"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        acceptance: match &node.acceptance {
            Acceptance::None => AcceptanceEvidence::NotRun,
            Acceptance::Command { .. } => evidence
                .iter()
                .find(|evidence| evidence.kind == EvidenceKind::Command)
                .map(|evidence| {
                    AcceptanceEvidence::Command(CommandResult {
                        exit_code: evidence
                            .payload
                            .get("exitCode")
                            .and_then(Value::as_i64)
                            .map(|code| code as i32),
                        timed_out: evidence
                            .payload
                            .get("timedOut")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                        output_tail: evidence
                            .payload
                            .get("outputTail")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string(),
                    })
                })
                .unwrap_or(AcceptanceEvidence::NotRun),
            Acceptance::Verdict { .. } => evidence
                .iter()
                .find(|evidence| evidence.kind == EvidenceKind::Verdict)
                .map(|evidence| {
                    AcceptanceEvidence::Verdict(
                        match evidence.payload.get("verdict").and_then(Value::as_str) {
                            Some("pass") => Some(ReviewVerdict::Pass),
                            Some("fail") => Some(ReviewVerdict::Fail),
                            _ => None,
                        },
                    )
                })
                .unwrap_or(AcceptanceEvidence::NotRun),
        },
    };
    Some(evidence::judge(&report, &node.acceptance))
}

pub(crate) fn append_evidence(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    node: &NodeRecord,
    suffix: &str,
    kind: EvidenceKind,
    payload: Value,
    now: &str,
) -> Result<(), String> {
    store.append_evidence(&EvidenceRecord {
        id: format!("{}:{}:{}:{}", record.id, node.key, node.attempt, suffix),
        orchestration_id: record.id.clone(),
        node_key: node.key.clone(),
        attempt: node.attempt,
        kind,
        payload,
        at: now.to_string(),
    })
}

pub(crate) fn ensure_evidence(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    // 同编排其他节点的写集并集（由 tick 一次性算好；含已完成的并行节点，
    // 因为它们可能在本节点窗口内先写完再收敛）。
    concurrent_write_scopes: &[String],
    now: &str,
) -> Result<(), String> {
    if evidence_complete(
        &node.acceptance,
        &evidence_for_attempt(store, record, node)?,
    ) {
        return Ok(());
    }
    let Some(pre) = node.pre_snapshot.as_ref() else {
        return append_evidence(
            store,
            record,
            node,
            "note",
            EvidenceKind::Note,
            json!({ "reason": ReasonCode::EvidenceMissing.as_str(), "detail": "missing pre-dispatch snapshot" }),
            now,
        );
    };
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    let working_dir = node_working_dir(&project.working_dir, node);
    let report = evidence::collect(
        ports,
        &EvidenceRequest {
            working_dir: &working_dir,
            pre,
            write_scope: &node.write_scope,
            concurrent_write_scopes,
            run_id: node.run_id.as_deref().unwrap_or_default(),
            acceptance: &node.acceptance,
            default_timeout_secs: 300,
            task_completed: true,
        },
    );
    // 端口故障不落任何证据：哪怕一条 Note 也会被「证据成套即不重采」判据
    // 固化成永久失败。本轮显性报错，下一 tick 重采。
    if !report.port_errors.is_empty() {
        return Err(fail(
            ReasonCode::EvidenceMissing,
            format!("evidence ports failed: {}", report.port_errors.join("; ")),
        ));
    }
    if report.post_snapshot_available {
        append_evidence(
            store,
            record,
            node,
            "diff",
            EvidenceKind::Diff,
            json!({
                "files": redact_sensitive_paths(&report.changed_files),
                "scopeViolations": redact_sensitive_paths(&report.scope_violations),
                "concurrentWriters": report.concurrent_writers,
            }),
            now,
        )?;
    }
    match &report.acceptance {
        AcceptanceEvidence::Command(result) => append_evidence(
            store,
            record,
            node,
            "acceptance",
            EvidenceKind::Command,
            json!({
                "exitCode": result.exit_code,
                "timedOut": result.timed_out,
                "outputTail": result.output_tail,
            }),
            now,
        )?,
        AcceptanceEvidence::Verdict(verdict) => append_evidence(
            store,
            record,
            node,
            "acceptance",
            EvidenceKind::Verdict,
            json!({
                "verdict": verdict.map(|verdict| match verdict {
                    ReviewVerdict::Pass => "pass",
                    ReviewVerdict::Fail => "fail",
                }),
            }),
            now,
        )?,
        AcceptanceEvidence::NotRun => {}
    }
    Ok(())
}

pub(crate) fn summarize_acceptance(acceptance: &Acceptance, evidence: &[EvidenceRecord]) -> String {
    match acceptance {
        Acceptance::None => "write-set diff only".to_string(),
        Acceptance::Command { .. } => evidence
            .iter()
            .find(|evidence| evidence.kind == EvidenceKind::Command)
            .map(|evidence| {
                let code = evidence
                    .payload
                    .get("exitCode")
                    .and_then(Value::as_i64)
                    .map(|code| code.to_string())
                    .unwrap_or_else(|| "signal".to_string());
                format!("exit {code}")
            })
            .unwrap_or_else(|| "command evidence missing".to_string()),
        Acceptance::Verdict { .. } => evidence
            .iter()
            .find(|evidence| evidence.kind == EvidenceKind::Verdict)
            .and_then(|evidence| evidence.payload.get("verdict").and_then(Value::as_str))
            .map(|verdict| format!("VERDICT: {}", verdict.to_uppercase()))
            .unwrap_or_else(|| "verdict evidence missing".to_string()),
    }
}

pub(crate) struct WorkOrderBundle {
    pub(crate) text: String,
    pub(crate) audits: Vec<HandoffAudit>,
}

pub(crate) fn truncate_summary(value: &str, max_bytes: usize) -> String {
    if value.len() <= max_bytes {
        return value.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    value[..end].to_string()
}

pub(crate) fn build_work_order(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &NodeRecord,
) -> Result<WorkOrderBundle, String> {
    let mut upstream = Vec::new();
    let mut audits = Vec::new();
    let mut blocked = None;
    for dependency in &node.depends_on {
        let Some(dep_node) = store.get_node(&record.id, dependency)? else {
            continue;
        };
        if dep_node.status != NodeStatus::Succeeded {
            if blocked.is_none() {
                blocked = Some(BlockedBy {
                    node_key: dep_node.key.clone(),
                    reason: dep_node
                        .failure_reason
                        .unwrap_or(ReasonCode::DependencyFailed),
                });
            }
            continue;
        }
        let evidence = evidence_for_attempt(store, record, &dep_node)?;
        let changed_files = evidence
            .iter()
            .find(|evidence| evidence.kind == EvidenceKind::Diff)
            .map(|evidence| payload_string_array(&evidence.payload, "files"))
            .unwrap_or_default();
        let acceptance = acceptance_outcome(&dep_node.acceptance, &evidence);
        // 查询失败不阻断下游：结论缺失标记会写进 work order，摘要只进审计。
        let (summary, summary_bytes, summary_truncated, summary_unavailable) =
            match dep_node.run_id.as_deref() {
                Some(run_id) => match ports.last_assistant_text(run_id) {
                    Ok(Some(text)) => {
                        let bytes = text.len();
                        let truncated = bytes > UPSTREAM_LIMIT_MAX_BYTES;
                        (
                            Some(truncate_summary(&text, UPSTREAM_LIMIT_MAX_BYTES)),
                            bytes,
                            truncated,
                            false,
                        )
                    }
                    Ok(None) => (None, 0, false, false),
                    Err(_) => (None, 0, false, true),
                },
                None => (None, 0, false, false),
            };
        let digest = request_digest(&[summary.as_deref().unwrap_or("")]);
        audits.push(HandoffAudit::new(
            &dep_node.key,
            dep_node.attempt,
            summary_bytes,
            digest,
            summary_unavailable,
        ));
        upstream.push(HandoffPayload {
            node_key: dep_node.key.clone(),
            attempt: dep_node.attempt,
            status: dep_node.status,
            summary,
            summary_bytes,
            summary_truncated,
            changed_files,
            acceptance,
            blocked_reason: dep_node.failure_reason,
        });
    }
    let context_mode = node.context_mode.unwrap_or(record.context_mode);
    let context = match context_mode {
        ContextMode::Fresh => "fresh".to_string(),
        ContextMode::Fork => format!(
            "fork(from node={})",
            node.fork_of.as_deref().unwrap_or("unknown")
        ),
    };
    Ok(WorkOrderBundle {
        text: compose_work_order(&WorkOrder {
            orchestration_id: &record.id,
            node_key: &node.key,
            attempt: node.attempt,
            role: node.role,
            goal: &record.goal,
            task: &node.prompt,
            write_scope: &node.write_scope,
            acceptance: &node.acceptance,
            context: Some(&context),
            upstream: &upstream,
            blocked,
        }),
        audits,
    })
}

/// 交接审计事件：只记长度与摘要，正文不进事件。
pub(crate) fn append_handoff_event(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    node: &NodeRecord,
    audits: &[HandoffAudit],
    now: &str,
) -> Result<(), String> {
    if audits.is_empty() {
        return Ok(());
    }
    let upstream: Vec<Value> = audits
        .iter()
        .map(|audit| {
            json!({
                "nodeKey": audit.node_key,
                "attempt": audit.attempt,
                "summaryBytes": audit.summary_bytes,
                "summaryDigest": audit.summary_digest,
                "summaryUnavailable": audit.summary_unavailable,
            })
        })
        .collect();
    store.append_transition_event(
        &record.id,
        EventKind::Handoff,
        Some(&node.key),
        Some(node.attempt),
        &format!("handoff:{}:{}", node.key, node.attempt),
        json!({
            "contextMode": node.context_mode.unwrap_or(record.context_mode).as_str(),
            "upstream": upstream,
        }),
        now,
    )?;
    Ok(())
}

/// 把已落库证据转成验收标签；只产标签与原因，不复读正文。
pub(crate) fn acceptance_outcome(
    acceptance: &Acceptance,
    evidence: &[EvidenceRecord],
) -> AcceptanceOutcome {
    match acceptance {
        Acceptance::None => AcceptanceOutcome::Passed {
            detail: "write-set diff only".to_string(),
        },
        Acceptance::Command { .. } => match evidence
            .iter()
            .find(|evidence| evidence.kind == EvidenceKind::Command)
        {
            Some(evidence) => {
                let code = evidence
                    .payload
                    .get("exitCode")
                    .and_then(Value::as_i64)
                    .map(|code| code.to_string())
                    .unwrap_or_else(|| "signal".to_string());
                AcceptanceOutcome::Passed {
                    detail: format!("exit {code}"),
                }
            }
            None => AcceptanceOutcome::Missing,
        },
        Acceptance::Verdict { .. } => match evidence
            .iter()
            .find(|evidence| evidence.kind == EvidenceKind::Verdict)
        {
            Some(evidence) => match evidence.payload.get("verdict").and_then(Value::as_str) {
                Some("pass") => AcceptanceOutcome::Passed {
                    detail: "VERDICT: PASS".to_string(),
                },
                Some("fail") => AcceptanceOutcome::Failed {
                    reason: ReasonCode::AcceptanceFailed,
                    detail: "VERDICT: FAIL".to_string(),
                },
                _ => AcceptanceOutcome::Missing,
            },
            None => AcceptanceOutcome::Missing,
        },
    }
}

pub(crate) fn dispatch_error_reason(error: &DispatchError) -> ReasonCode {
    match error {
        DispatchError::RunStartFailed { .. } => ReasonCode::RunStartFailed,
        DispatchError::TaskRowFailed { .. } => ReasonCode::StatusUnknown,
        DispatchError::BridgeTimeout { .. } | DispatchError::BridgeProbeFailed { .. } => {
            ReasonCode::BridgeOffline
        }
        DispatchError::ProfileApplyFailed { .. }
        | DispatchError::ProfileTimeout { .. }
        | DispatchError::ProfileCommandMissing { .. } => ReasonCode::AgentProfileFailed,
        DispatchError::SendFailed { .. } => ReasonCode::SendFailed,
    }
}

pub(crate) fn dispatch_error_detail(error: &DispatchError) -> String {
    match error {
        DispatchError::RunStartFailed { detail } => detail.clone(),
        DispatchError::TaskRowFailed { detail, .. } => detail.clone(),
        DispatchError::BridgeTimeout { run_id } => format!("bridge offline for run {run_id}"),
        DispatchError::BridgeProbeFailed { detail, .. } => detail.clone(),
        DispatchError::ProfileApplyFailed { detail, .. } => detail.clone(),
        DispatchError::ProfileTimeout { run_id } => {
            format!("agent profile was not applied for run {run_id}")
        }
        DispatchError::ProfileCommandMissing { run_id, command_id } => {
            format!("agent profile command {command_id} disappeared for run {run_id}")
        }
        DispatchError::SendFailed { detail, .. } => detail.clone(),
    }
}
