//! 激活期恢复对账。

use super::*;

// ==================== 激活期恢复对账 ====================

pub(crate) struct RecoveryReport {
    pub checked: usize,
    pub failed_nodes: usize,
    pub paused: usize,
    pub errors: Vec<(String, String)>,
}

/// 插件激活时扫描非终态编排：只对账、不重发（设计不变量 10）。
///
/// - `Dispatching` 且 send 回执未知 → `dispatch-unknown`；
/// - run 已终态 → `run-ended`；run 不存在 → `status-unknown`；
/// - 失败节点落 `failed`，编排落 `paused`；`cancelling` 交给 tick 继续取消，不在此处理。
/// 升级前的老编排继续在共享树收敛：已开始节点标记 legacy，历史 awaiting-input
/// 且无 open gate 的节点改为 legacy-no-gate 并留一次性事件，不强制补建 gate。
pub(crate) fn mark_legacy_execution(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    now: &str,
) -> Result<(), String> {
    if record.base_commit.is_some() {
        return Ok(());
    }
    let open_gates = store.open_gates(&record.id)?;
    for mut node in store.nodes(&record.id)? {
        let mut touched = false;
        let started = node.run_id.is_some()
            || !matches!(node.status, NodeStatus::Pending | NodeStatus::Ready);
        if started && node.worktree_state.is_none() {
            node.worktree_state = Some(WorktreeState::LegacySharedTree);
            touched = true;
        }
        let gate_exists = open_gates
            .iter()
            .any(|gate| gate.node_key == node.key && gate.attempt == node.attempt);
        if node.status == NodeStatus::AwaitingInput
            && node.wait_reason != Some(WaitReason::LegacyNoGate)
            && !gate_exists
        {
            node.wait_reason = Some(WaitReason::LegacyNoGate);
            touched = true;
            append_event(
                store,
                &record.id,
                EventKind::GateLegacyExempt,
                Some(&node.key),
                Some(node.attempt),
                json!({ "reason": "legacy-no-gate" }),
                now,
            )?;
        }
        if touched {
            store.put_node(&node)?;
        }
    }
    Ok(())
}

pub(crate) fn recover_all(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    now: &str,
) -> Result<RecoveryReport, String> {
    let mut report = RecoveryReport {
        checked: 0,
        failed_nodes: 0,
        paused: 0,
        errors: Vec::new(),
    };
    for mut record in store.list(None)? {
        if !is_terminal(record.status) {
            if let Err(error) = mark_legacy_execution(store, &record, now) {
                report.errors.push((record.id.clone(), error));
            }
        }
        if record.status == OrchestrationStatus::Planning {
            report.checked += 1;
            let id = record.id.clone();
            let mut record = record;
            // 单个 planner 探测失败不能中断整次对账：记错误并继续其它编排（M7/L7）。
            let planner_ended = match record.planner_run_id.as_deref() {
                Some(run_id) => match ports.run_state(run_id) {
                    Ok(state) => !matches!(state, RunState::Running),
                    Err(error) => {
                        report.errors.push((
                            id.clone(),
                            format!("planner run `{run_id}` state probe failed: {error}"),
                        ));
                        continue;
                    }
                },
                None => true,
            };
            if planner_ended {
                if let Err(error) = planner_fail(
                    store,
                    ports,
                    &mut record,
                    ReasonCode::PlannerFailed,
                    "planner run ended while the plugin was inactive",
                    now,
                ) {
                    report.errors.push((id, error));
                }
            }
            continue;
        }
        if !matches!(
            record.status,
            OrchestrationStatus::Running | OrchestrationStatus::Pausing
        ) {
            continue;
        }
        report.checked += 1;
        let id = record.id.clone();
        match recover_one(store, ports, record, now) {
            Ok((failed, paused)) => {
                report.failed_nodes += failed;
                report.paused += usize::from(paused);
            }
            Err(error) => report.errors.push((id, error)),
        }
    }
    Ok(report)
}

pub(crate) fn recover_one(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    mut record: OrchestrationRecord,
    now: &str,
) -> Result<(usize, bool), String> {
    let nodes = store.nodes(&record.id)?;
    let mut recovery_nodes = Vec::with_capacity(nodes.len());
    for node in &nodes {
        let (run_state, bridge_online) = match node.run_id.as_deref() {
            Some(run_id) => (
                ports
                    .run_state(run_id)
                    .map_err(|error| format!("node `{}` run_state failed: {error}", node.key))?,
                // 探测错误不能伪装成「桥接离线」并触发 Pause（M7）。
                ports
                    .bridge_ready(run_id)
                    .map_err(|error| format!("node `{}` bridge_ready failed: {error}", node.key))?,
            ),
            None => (RunState::NotStarted, false),
        };
        recovery_nodes.push(RecoveryNode {
            key: node.key.clone(),
            status: node.status,
            run_id_present: node.run_id.is_some(),
            run_state,
            bridge_online,
            send_acknowledged: node.command_id.is_some(),
            task_row_created: node.task_row_created,
        });
    }

    let decisions = recover::recover(&RecoverySnapshot {
        nodes: recovery_nodes,
    });
    let mut failed = 0;
    let mut pause_reason = None;
    let mut any_keep_running = false;
    for decision in decisions {
        match decision {
            RecoveryDecision::KeepRunning => any_keep_running = true,
            RecoveryDecision::Resume { node_key } => {
                any_keep_running = true;
                if let Some(mut node) = store.get_node(&record.id, &node_key)? {
                    // 补发一次：任务行已建且 send 未回执；实际发送在下一 tick 到期决策。
                    if node.command_id.is_none() && node.task_row_created {
                        node.next_due_at = Some(now_ms(now)?);
                        store.put_node(&node)?;
                    }
                }
            }
            RecoveryDecision::Interrupted {
                node_key,
                reason,
                retryable,
            }
            | RecoveryDecision::MarkFailed {
                node_key,
                reason,
                retryable,
            } => {
                if let Some(mut node) = store.get_node(&record.id, &node_key)? {
                    fail_node(store, ports, &record.id, &mut node, reason, retryable, now)?;
                    failed += 1;
                }
            }
            RecoveryDecision::Pause { reason } => {
                pause_reason = Some(reason);
            }
        }
    }

    if let Some(reason) = pause_reason {
        // 还有存活 run 时经 Pausing 让 tick 继续收敛（等任务收尾 / 取消宽限），
        // 直接落 Paused 会把活跃 run 撒手不管：进程与 PTY 槽泄漏。
        let (status, event_kind) = if any_keep_running {
            (OrchestrationStatus::Pausing, EventKind::Pausing)
        } else {
            (OrchestrationStatus::Paused, EventKind::Paused)
        };
        record.status = status;
        record.failure_reason = Some(reason);
        record.updated_at = now.to_string();
        store.put(&record)?;
        append_event(
            store,
            &record.id,
            event_kind,
            None,
            None,
            json!({ "reason": reason.as_str(), "source": "recovery" }),
            now,
        )?;
        return Ok((failed, true));
    }

    Ok((failed, false))
}
