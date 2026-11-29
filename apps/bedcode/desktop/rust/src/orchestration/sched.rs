//! 调度决策：快照进、决策出；不碰存储、PTY 或桥接。

use std::collections::HashMap;

use super::clock::backoff_with_series;
use super::evidence::Verdict;
use super::model::{NodeStatus, OrchestrationStatus, ReasonCode, RetryClass, TaskStatus, WaitReason};
use super::plan::scopes_overlap;

/// 节点隔离形态；分类修正只看 SharedTree 的并发写者。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WorktreeIsolation {
    SharedTree { concurrent_writers: bool },
    Worktree,
}

/// 原因码级分类 + 隔离修正：worktree 内越界恒不可重试，共享树并发写者例外。
pub(crate) fn classification(reason: ReasonCode, isolation: WorktreeIsolation) -> RetryClass {
    match (reason, isolation) {
        (
            ReasonCode::ScopeViolation,
            WorktreeIsolation::SharedTree {
                concurrent_writers: true,
            },
        ) => RetryClass::Transient,
        _ => reason.retry_class(),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NodeFacts {
    pub key: String,
    pub status: NodeStatus,
    pub attempt: u8,
    pub depends_on: Vec<String>,
    pub write_scope: Vec<String>,
    pub task_status: Option<TaskStatus>,
    pub dispatched_at_ms: Option<i64>,
    pub bridge_ready: bool,
    /// work order 的 send 已回执（节点 command_id 已落库）。
    /// 建 task 行时任务域即 `InProgress`，但它**不代表 prompt 已发出**；
    /// 只有拿到回执才允许离开 Dispatching。
    pub send_acknowledged: bool,
    pub timeout_secs: u64,
    /// Verifying 阶段起点：证据端口持续失败超过验证窗口即判证据缺失（可重试），
    /// 不再只能等编排级墙钟兜底。
    pub verifying_started_at_ms: Option<i64>,
    pub evidence: Option<Verdict>,
    /// 自动重试上限（计划字段）；人工 force 不改它。
    pub max_attempts: u8,
    /// 一次性超限授予：允许再执行一次 attempt。
    pub attempt_overrun: bool,
    /// 节点隔离形态：越界分类只在 legacy 共享树且存在并发写者时修正为可重试。
    pub isolation: WorktreeIsolation,
    /// 退避到期点；未到期的 Ready 节点不得派发（不占活跃槽）。
    pub next_due_at_ms: Option<i64>,
    /// 上一次准入写下的等待原因（退避 / worktree 上限 / 配额）。
    pub wait_reason: Option<WaitReason>,
    /// Dispatching 且 send 未回执、到期需要补发。
    pub resume_due: bool,
    /// Verifying 且证据未成套、到期需要重采。
    pub evidence_due: bool,
    /// 该节点当前有 open/expired gate；等待中不得判节点墙钟超时。
    pub has_open_gate: bool,
    /// 当前 awaiting-input 的可读问题摘要；`None` 表示无内容 gate。
    pub gate_digest: Option<String>,
    /// 历史节点（共享树）且无 gate：迁移豁免，沿用旧墙钟兜底。
    pub gate_legacy: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TickSnapshot {
    pub status: OrchestrationStatus,
    pub now_ms: i64,
    pub max_parallel: u8,
    pub pty_slots: u8,
    pub started_at_ms: Option<i64>,
    pub max_wall_secs: u64,
    pub dispatches_used: u32,
    pub max_dispatches: u32,
    /// 运行期可配的验证窗口 / 退避序列（空 = 默认）。
    pub verify_window_ms: i64,
    pub backoff_ms: Vec<i64>,
    pub nodes: Vec<NodeFacts>,
}

/// 单编排的全局准入输入：只含排序所需事实，不读节点创建顺序。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct OrchAdmission {
    pub id: String,
    pub priority: i32,
    pub weight: u32,
    pub waiting_since_ms: Option<i64>,
    pub budget_blocked: bool,
}

/// 等待超过该阈值提升一级优先级：防低优先级编排饿死。
const STARVATION_BOOST_MS: i64 = 120_000;

/// 全局排序：预算阻塞出队、优先级降序、信用（weight）降序、等待最久优先。
///
/// 信用是跨 tick 的 DRR 债务：被选中一次 -1，归零后重置为 weight。
pub(crate) fn order_admissions(
    admissions: &[OrchAdmission],
    credits: &mut HashMap<String, i64>,
    now_ms: i64,
) -> Vec<String> {
    let mut ranked: Vec<(&OrchAdmission, i32, i64)> = admissions
        .iter()
        .map(|admission| {
            let weight = admission.weight.max(1) as i64;
            let credit = credits.entry(admission.id.clone()).or_insert(weight);
            let boosted = admission
                .waiting_since_ms
                .is_some_and(|since| now_ms.saturating_sub(since) > STARVATION_BOOST_MS);
            let effective_priority = admission.priority.saturating_add(i32::from(boosted));
            (admission, effective_priority, *credit)
        })
        .filter(|(admission, _, _)| !admission.budget_blocked)
        .collect();
    ranked.sort_by(|left, right| {
        right
            .1
            .cmp(&left.1)
            .then_with(|| right.2.cmp(&left.2))
            .then_with(|| left.0.id.cmp(&right.0.id))
    });
    let mut blocked: Vec<&OrchAdmission> = admissions
        .iter()
        .filter(|admission| admission.budget_blocked)
        .collect();
    blocked.sort_by(|left, right| left.id.cmp(&right.id));
    let mut order: Vec<String> = ranked
        .into_iter()
        .map(|(admission, _, _)| admission.id.clone())
        .collect();
    order.extend(blocked.into_iter().map(|admission| admission.id.clone()));
    // 本轮获得服务的编排扣信用；归零重置，保证下一轮从队尾开始。
    for id in &order {
        let weight = admissions
            .iter()
            .find(|admission| &admission.id == id)
            .map(|admission| admission.weight.max(1) as i64)
            .unwrap_or(1);
        if let Some(credit) = credits.get_mut(id) {
            *credit -= 1;
            if *credit <= 0 {
                *credit = weight;
            }
        }
    }
    order
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Decision {
    Dispatch {
        node_key: String,
        attempt: u8,
    },
    Transition {
        node_key: String,
        to: NodeStatus,
        reason: Option<ReasonCode>,
    },
    Fail {
        node_key: String,
        reason: ReasonCode,
        retryable: bool,
    },
    /// 安排一次退避重试：节点回到 Ready，不占活跃槽，不改变编排状态。
    Retry {
        node_key: String,
        attempt: u8,
        delay_ms: i64,
        reason: ReasonCode,
    },
    /// 可解释等待：当前轮不派发，等待原因进节点 explain。
    Wait {
        node_key: String,
        reason: WaitReason,
        until_ms: Option<i64>,
    },
    Orchestration {
        to: OrchestrationStatus,
        reason: Option<ReasonCode>,
    },
    CancelNode {
        node_key: String,
    },
    /// 到期补发：已建 run/task 行但 send 未回执的 Dispatching 节点。
    ResumeDispatch {
        node_key: String,
    },
    /// 到期采证：Verifying 节点证据未成套，重新采集一次。
    EnsureEvidence {
        node_key: String,
    },
    /// 观察到 awaiting-input 且无 open gate：为本次 attempt 建交互门控。
    OpenGate {
        node_key: String,
    },
}

fn is_failed_like(status: NodeStatus) -> bool {
    matches!(
        status,
        NodeStatus::Failed | NodeStatus::Cancelled | NodeStatus::Skipped
    )
}

fn is_active(status: NodeStatus) -> bool {
    matches!(
        status,
        NodeStatus::Dispatching
            | NodeStatus::Running
            | NodeStatus::AwaitingInput
            | NodeStatus::Verifying
    )
}

/// 失败后的统一定夺：先按原因码分类，再看 attempt 额度与派发预算。
enum FailureAction {
    Retry { delay_ms: i64 },
    Fail { reason: ReasonCode },
    BudgetExhausted,
}

/// 失败判据（纯函数）：不可重试、attempt 耗尽、预算耗尽、未知分类都不自动重试。
///
/// 只有可重试失败且编排仍在 Running 时才安排退避；退避期间节点是 Ready，
/// 不占活跃槽，也不进入 Pausing。
fn decide_failure(
    snapshot: &TickSnapshot,
    node: &NodeFacts,
    reason: ReasonCode,
    jitter: &mut impl FnMut(i64) -> i64,
) -> FailureAction {
    // 超限 attempt 已用尽：force 失败统一记 force-attempt-failed，不复用
    // attempts-exhausted，避免用户误以为还有额度。
    if node.attempt_overrun
        && node.attempt >= node.max_attempts.saturating_add(1)
    {
        return FailureAction::Fail {
            reason: ReasonCode::ForceAttemptFailed,
        };
    }
    let class = classification(reason, node.isolation);
    if class == RetryClass::Never {
        return FailureAction::Fail { reason };
    }
    let overrun = u8::from(node.attempt_overrun);
    if node.attempt >= node.max_attempts.saturating_add(overrun) {
        return FailureAction::Fail { reason };
    }
    if snapshot.dispatches_used >= snapshot.max_dispatches {
        return FailureAction::BudgetExhausted;
    }
    if class == RetryClass::Unknown {
        return FailureAction::Fail { reason };
    }
    if snapshot.status != OrchestrationStatus::Running {
        return FailureAction::Fail { reason };
    }
    FailureAction::Retry {
        delay_ms: backoff_with_series(
            node.attempt,
            node.max_attempts,
            &snapshot.backoff_ms,
            jitter,
        ),
    }
}

/// 把一次失败按判据落成决策；预算耗尽同时结束编排，避免继续派发。
pub(crate) fn push_failure(
    decisions: &mut Vec<Decision>,
    snapshot: &TickSnapshot,
    node: &NodeFacts,
    reason: ReasonCode,
    retryable: bool,
    jitter: &mut impl FnMut(i64) -> i64,
) {
    match decide_failure(snapshot, node, reason, jitter) {
        FailureAction::Retry { delay_ms } => decisions.push(Decision::Retry {
            node_key: node.key.clone(),
            attempt: node.attempt.saturating_add(1),
            delay_ms,
            reason,
        }),
        FailureAction::Fail { reason } => decisions.push(Decision::Fail {
            node_key: node.key.clone(),
            reason,
            retryable,
        }),
        FailureAction::BudgetExhausted => {
            decisions.push(Decision::Fail {
                node_key: node.key.clone(),
                reason: ReasonCode::BudgetExceeded,
                retryable: false,
            });
            if !decisions.iter().any(|decision| {
                matches!(
                    decision,
                    Decision::Orchestration {
                        to: OrchestrationStatus::BudgetExhausted,
                        ..
                    }
                )
            }) {
                decisions.push(Decision::Orchestration {
                    to: OrchestrationStatus::BudgetExhausted,
                    reason: Some(ReasonCode::BudgetExceeded),
                });
            }
        }
    }
}

/// 调度入口：测试与纯逻辑使用确定的中点抖动。
pub(crate) fn plan_tick(snapshot: &TickSnapshot) -> Vec<Decision> {
    let mut midpoint = |upper: i64| upper / 2;
    plan_tick_with_jitter(snapshot, &mut midpoint)
}

/// 调度入口：抖动由调用方注入，生产路径使用宿主随机源。
pub(crate) fn plan_tick_with_jitter(
    snapshot: &TickSnapshot,
    jitter: &mut impl FnMut(i64) -> i64,
) -> Vec<Decision> {
    let statuses: HashMap<&str, NodeStatus> = snapshot
        .nodes
        .iter()
        .map(|node| (node.key.as_str(), node.status))
        .collect();
    let mut decisions = Vec::new();

    if snapshot.status == OrchestrationStatus::Cancelling {
        let mut any_active = false;
        for node in &snapshot.nodes {
            if is_active(node.status) {
                any_active = true;
                decisions.push(Decision::CancelNode {
                    node_key: node.key.clone(),
                });
            } else if !matches!(
                node.status,
                NodeStatus::Succeeded
                    | NodeStatus::Failed
                    | NodeStatus::Cancelled
                    | NodeStatus::Skipped
            ) {
                decisions.push(Decision::Transition {
                    node_key: node.key.clone(),
                    to: NodeStatus::Cancelled,
                    reason: None,
                });
            }
        }
        if !any_active {
            decisions.push(Decision::Orchestration {
                to: OrchestrationStatus::Cancelled,
                reason: None,
            });
        }
        return decisions;
    }

    // 预算耗尽不是「撒手不管」：活跃 run 仍需 interrupt→宽限→close 收敛，
    // 否则 CLI 进程泄漏、PTY 槽被永久占用。
    if snapshot.status == OrchestrationStatus::BudgetExhausted {
        for node in &snapshot.nodes {
            if is_active(node.status) {
                decisions.push(Decision::CancelNode {
                    node_key: node.key.clone(),
                });
            }
        }
        return decisions;
    }

    for node in &snapshot.nodes {
        use NodeStatus as N;
        use TaskStatus as T;

        if node.status == N::Verifying {
            match &node.evidence {
                Some(Verdict::Succeeded) => {
                    decisions.push(Decision::Transition {
                        node_key: node.key.clone(),
                        to: N::Succeeded,
                        reason: None,
                    });
                    continue;
                }
                Some(Verdict::Failed { reason, retryable }) => {
                    push_failure(
                        &mut decisions,
                        snapshot,
                        node,
                        *reason,
                        *retryable,
                        jitter,
                    );
                    continue;
                }
                None => {
                    // 验证窗口优先于重采：端口持续失败超过窗口即判证据缺失（可重试）。
                    if let Some(started) = node.verifying_started_at_ms {
                        if snapshot.now_ms - started > snapshot.verify_window_ms {
                            push_failure(
                                &mut decisions,
                                snapshot,
                                node,
                                ReasonCode::EvidenceMissing,
                                true,
                                jitter,
                            );
                            continue;
                        }
                    }
                    if node.evidence_due {
                        decisions.push(Decision::EnsureEvidence {
                            node_key: node.key.clone(),
                        });
                        continue;
                    }
                }
            }
        }

        // 到期补发：send 还没回执且到期，才会重新发一次（不是每 tick 轮询）。
        if node.status == N::Dispatching && !node.send_acknowledged && node.resume_due {
            decisions.push(Decision::ResumeDispatch {
                node_key: node.key.clone(),
            });
        }

        if let Some(started) = node.dispatched_at_ms {
            let elapsed = snapshot.now_ms - started;
            if node.status == N::Dispatching && !node.bridge_ready && elapsed > 20_000 {
                push_failure(
                    &mut decisions,
                    snapshot,
                    node,
                    ReasonCode::BridgeOffline,
                    true,
                    jitter,
                );
                continue;
            }
            // 有 open gate 时节点墙钟由 gate deadline 接管：人在思考不能判节点超时。
            let gate_holds_clock = node.status == N::AwaitingInput && node.has_open_gate;
            if matches!(node.status, N::Running | N::AwaitingInput)
                && !gate_holds_clock
                && elapsed > (node.timeout_secs as i64) * 1000
            {
                push_failure(
                    &mut decisions,
                    snapshot,
                    node,
                    ReasonCode::TaskTimeout,
                    true,
                    jitter,
                );
                continue;
            }
        }

        // send 已回执说明 task 行建成过；桥接在线而行消失是异常事实，
        // 不能卡在 Dispatching 只等编排墙钟。
        if node.status == N::Dispatching
            && node.send_acknowledged
            && node.bridge_ready
            && node.task_status.is_none()
        {
            push_failure(
                &mut decisions,
                snapshot,
                node,
                ReasonCode::StatusUnknown,
                true,
                jitter,
            );
            continue;
        }

        // task 行在 run 启动、桥接探测之前就建成 `InProgress`；若此时让
        // Dispatching → Running，节点会离开补发窗口、bridge 超时也不再覆盖，
        // CLI 启动慢于 1 tick 时 prompt 永远发不出去（C2）。
        let awaiting_send = node.status == N::Dispatching && !node.send_acknowledged;
        let observed = if awaiting_send {
            None
        } else {
            match (node.status, node.task_status) {
                (N::Dispatching, Some(T::InProgress | T::Retrying)) => Some(Decision::Transition {
                    node_key: node.key.clone(),
                    to: N::Running,
                    reason: None,
                }),
                (N::Dispatching | N::Running | N::AwaitingInput, Some(T::Completed)) => {
                    Some(Decision::Transition {
                        node_key: node.key.clone(),
                        to: N::Verifying,
                        reason: None,
                    })
                }
                (N::Running, Some(T::Asking)) => Some(Decision::Transition {
                    node_key: node.key.clone(),
                    to: N::AwaitingInput,
                    reason: None,
                }),
                // 已在 awaiting-input：保持状态，交给门控分支处理，不重复迁移。
                (N::AwaitingInput, Some(T::Asking)) => None,
                (N::Dispatching | N::Running | N::AwaitingInput, Some(T::Interrupted)) => {
                    push_failure(
                        &mut decisions,
                        snapshot,
                        node,
                        ReasonCode::AgentInterrupted,
                        true,
                        jitter,
                    );
                    None
                }
                _ => None,
            }
        };
        let observed_transition = observed.is_some();
        if let Some(decision) = observed {
            decisions.push(decision);
        }
        // awaiting-input 是门控的观察点：无 open gate 时按迁移口径处理，
        // 不做「看不到问题就继续跑」的静默放行。
        if node.status == N::AwaitingInput && !observed_transition {
            if node.has_open_gate {
                decisions.push(Decision::Wait {
                    node_key: node.key.clone(),
                    reason: WaitReason::Gate,
                    until_ms: node.next_due_at_ms,
                });
            } else if node.gate_legacy {
                decisions.push(Decision::Wait {
                    node_key: node.key.clone(),
                    reason: WaitReason::LegacyNoGate,
                    until_ms: node.next_due_at_ms,
                });
            } else {
                decisions.push(Decision::OpenGate {
                    node_key: node.key.clone(),
                });
            }
        }
    }

    for node in &snapshot.nodes {
        if node.status != NodeStatus::Pending {
            continue;
        }
        if node.depends_on.iter().any(|dep| {
            statuses
                .get(dep.as_str())
                .is_some_and(|status| is_failed_like(*status))
        }) {
            decisions.push(Decision::Transition {
                node_key: node.key.clone(),
                to: NodeStatus::Blocked,
                reason: Some(ReasonCode::DependencyFailed),
            });
        }
    }

    if snapshot.status == OrchestrationStatus::Pausing
        && !snapshot.nodes.iter().any(|node| is_active(node.status))
    {
        decisions.push(Decision::Orchestration {
            to: OrchestrationStatus::Paused,
            reason: None,
        });
        return decisions;
    }

    // 只对「本轮新失败」暂停：已有 failed 节点在显式 resume 后应允许独立分支继续收敛，
    // 否则 resume 会立刻被再次暂停，变成永远无效的按钮。
    // 预算耗尽等判据已经给出编排迁移时，不得再被 Pausing 覆盖。
    let node_failed = decisions
        .iter()
        .any(|decision| matches!(decision, Decision::Fail { .. }));
    let already_transitioned = decisions
        .iter()
        .any(|decision| matches!(decision, Decision::Orchestration { .. }));
    if snapshot.status == OrchestrationStatus::Running && node_failed && !already_transitioned {
        decisions.push(Decision::Orchestration {
            to: OrchestrationStatus::Pausing,
            reason: Some(ReasonCode::NodeFailed),
        });
    }

    if decisions
        .iter()
        .any(|decision| matches!(decision, Decision::Orchestration { .. }))
    {
        return decisions;
    }
    if snapshot.status != OrchestrationStatus::Running {
        return decisions;
    }

    if let Some(started) = snapshot.started_at_ms {
        if snapshot.now_ms - started > (snapshot.max_wall_secs as i64) * 1000 {
            decisions.push(Decision::Orchestration {
                to: OrchestrationStatus::BudgetExhausted,
                reason: Some(ReasonCode::BudgetExceeded),
            });
            for node in &snapshot.nodes {
                if is_active(node.status) {
                    decisions.push(Decision::CancelNode {
                        node_key: node.key.clone(),
                    });
                }
            }
            return decisions;
        }
    }

    let wants_more_dispatches = snapshot
        .nodes
        .iter()
        .any(|node| matches!(node.status, NodeStatus::Pending | NodeStatus::Ready));
    if wants_more_dispatches && snapshot.dispatches_used >= snapshot.max_dispatches {
        decisions.push(Decision::Orchestration {
            to: OrchestrationStatus::BudgetExhausted,
            reason: Some(ReasonCode::BudgetExceeded),
        });
        for node in &snapshot.nodes {
            if is_active(node.status) {
                decisions.push(Decision::CancelNode {
                    node_key: node.key.clone(),
                });
            }
        }
        return decisions;
    }

    let active = snapshot
        .nodes
        .iter()
        .filter(|node| is_active(node.status))
        .count();
    let mut available = (snapshot.max_parallel as usize)
        .saturating_sub(active)
        .min(snapshot.pty_slots as usize);
    let mut leased: Vec<Vec<String>> = snapshot
        .nodes
        .iter()
        .filter(|node| is_active(node.status) && !node.write_scope.is_empty())
        .map(|node| node.write_scope.clone())
        .collect();

    for node in &snapshot.nodes {
        if !matches!(node.status, NodeStatus::Pending | NodeStatus::Ready) {
            continue;
        }
        // 退避期间节点保持 Ready 但不派发：不占活跃槽，也不抢抢先于到期点。
        if node
            .next_due_at_ms
            .is_some_and(|due| due > snapshot.now_ms)
        {
            if node.status == NodeStatus::Ready {
                decisions.push(Decision::Wait {
                    node_key: node.key.clone(),
                    reason: node.wait_reason.unwrap_or(WaitReason::Backoff),
                    until_ms: node.next_due_at_ms,
                });
            }
            continue;
        }
        let deps_succeeded = node.depends_on.iter().all(|dep| {
            statuses
                .get(dep.as_str())
                .is_some_and(|status| *status == NodeStatus::Succeeded)
        });
        if !deps_succeeded {
            continue;
        }
        let lease_blocked = !node.write_scope.is_empty()
            && leased
                .iter()
                .any(|scope| scopes_overlap(scope, &node.write_scope));
        if available == 0 || lease_blocked {
            if node.status == NodeStatus::Pending {
                decisions.push(Decision::Transition {
                    node_key: node.key.clone(),
                    to: NodeStatus::Ready,
                    reason: None,
                });
            } else {
                decisions.push(Decision::Wait {
                    node_key: node.key.clone(),
                    reason: if lease_blocked {
                        WaitReason::Scope
                    } else {
                        WaitReason::Quota
                    },
                    until_ms: None,
                });
            }
            continue;
        }
        if !node.write_scope.is_empty() {
            leased.push(node.write_scope.clone());
        }
        decisions.push(Decision::Dispatch {
            node_key: node.key.clone(),
            attempt: node.attempt + 1,
        });
        available -= 1;
    }

    if !snapshot.nodes.is_empty()
        && snapshot
            .nodes
            .iter()
            .all(|node| matches!(node.status, NodeStatus::Succeeded | NodeStatus::Skipped))
    {
        decisions.push(Decision::Orchestration {
            to: OrchestrationStatus::Completed,
            reason: None,
        });
        return decisions;
    }

    let has_ready = snapshot
        .nodes
        .iter()
        .any(|node| node.status == NodeStatus::Ready)
        || decisions.iter().any(|decision| {
            matches!(
                decision,
                Decision::Transition {
                    to: NodeStatus::Ready,
                    ..
                }
            )
        });
    let has_active_work = snapshot.nodes.iter().any(|node| is_active(node.status))
        || decisions
            .iter()
            .any(|decision| matches!(decision, Decision::Dispatch { .. }));
    if !has_ready && !has_active_work {
        let stalled: Vec<String> = snapshot
            .nodes
            .iter()
            .filter(|node| node.status == NodeStatus::Pending)
            .map(|node| node.key.clone())
            .collect();
        let has_blocked = snapshot
            .nodes
            .iter()
            .any(|node| node.status == NodeStatus::Blocked);
        if !stalled.is_empty() {
            for node_key in stalled {
                decisions.push(Decision::Transition {
                    node_key,
                    to: NodeStatus::Blocked,
                    reason: Some(ReasonCode::DeadlockSuspected),
                });
            }
            decisions.push(Decision::Orchestration {
                to: OrchestrationStatus::Paused,
                reason: Some(ReasonCode::DeadlockSuspected),
            });
        } else if has_blocked {
            // skip 后的终局（Skipped + Blocked）既不是 Completed 也没有 Pending /
            // 活跃节点：不收敛就会永远停在 Running，1Hz 空转（H1）。
            decisions.push(Decision::Orchestration {
                to: OrchestrationStatus::Paused,
                reason: Some(ReasonCode::DependencyFailed),
            });
        } else if snapshot
            .nodes
            .iter()
            .any(|node| node.status == NodeStatus::Failed)
        {
            // 失败节点已处理/独立分支都已收敛、又没有可派发工作时，resume 不应把编排
            // 留在「running 但永远无事可做」——重新落回 paused，等人 retry / skip / cancel。
            decisions.push(Decision::Orchestration {
                to: OrchestrationStatus::Paused,
                reason: Some(ReasonCode::NodeFailed),
            });
        }
    }

    decisions
}

#[cfg(test)]
mod tests;
