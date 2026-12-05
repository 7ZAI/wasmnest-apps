use super::{classification, plan_tick, Decision, NodeFacts, TickSnapshot, WorktreeIsolation};
use crate::orchestration::evidence::Verdict;
use crate::orchestration::model::{
    NodeStatus, OrchestrationStatus, ReasonCode, RetryClass, TaskStatus, WaitReason,
};

#[test]
fn retry_classification_is_reason_level_and_scope_is_isolation_sensitive() {
    assert_eq!(ReasonCode::SendFailed.retry_class(), RetryClass::Transient);
    assert_eq!(
        ReasonCode::AcceptanceFailed.retry_class(),
        RetryClass::Never,
        "产出不达标不得自动重试"
    );
    assert_eq!(
        classification(ReasonCode::ScopeViolation, WorktreeIsolation::Worktree),
        RetryClass::Never,
        "worktree 内越界恒不可重试"
    );
    assert_eq!(
        classification(
            ReasonCode::ScopeViolation,
            WorktreeIsolation::SharedTree {
                concurrent_writers: true
            },
        ),
        RetryClass::Transient,
        "共享树并发写者存在时保留可重试兼容"
    );

    for reason in ReasonCode::ALL {
        assert!(
            matches!(
                reason.retry_class(),
                RetryClass::Transient | RetryClass::Never | RetryClass::Unknown
            ),
            "每个原因码都必须有确定分类: {}",
            reason.as_str()
        );
    }
    assert_eq!(
        ReasonCode::QuotaWait.retry_class(),
        RetryClass::Unknown,
        "未分类原因不自动重试，但必须显性记录"
    );
    assert_eq!(
        ReasonCode::AgentNotReady.retry_class(),
        RetryClass::Never,
        "代理不可用是确定性错误"
    );
    assert_eq!(
        ReasonCode::RunEnded.retry_class(),
        RetryClass::Transient,
        "run 结束属于可恢复外部条件"
    );
}

fn node(key: &str, status: NodeStatus, depends_on: &[&str]) -> NodeFacts {
    NodeFacts {
        key: key.into(),
        status,
        attempt: 0,
        depends_on: depends_on.iter().map(|dep| dep.to_string()).collect(),
        write_scope: vec![],
        task_status: None,
        dispatched_at_ms: None,
        bridge_ready: false,
        send_acknowledged: true,
        timeout_secs: 1800,
        verifying_started_at_ms: None,
        evidence: None,
        max_attempts: 2,
        attempt_overrun: false,
        isolation: WorktreeIsolation::SharedTree {
            concurrent_writers: false,
        },
        next_due_at_ms: None,
        wait_reason: None,
        resume_due: false,
        evidence_due: false,
        has_open_gate: false,
        gate_digest: None,
        gate_legacy: false,
    }
}

#[test]
fn verifying_node_settles_only_with_evidence() {
    let mut verifying = node("n1", NodeStatus::Verifying, &[]);
    assert!(plan_tick(&running(vec![verifying.clone()])).is_empty());

    verifying.evidence = Some(Verdict::Succeeded);
    assert_eq!(
        plan_tick(&running(vec![verifying])),
        vec![Decision::Transition {
            node_key: "n1".into(),
            to: NodeStatus::Succeeded,
            reason: None,
        }]
    );

    let mut violating = node("n1", NodeStatus::Verifying, &[]);
    violating.evidence = Some(Verdict::Failed {
        reason: ReasonCode::ScopeViolation,
        retryable: false,
    });
    assert_eq!(
        plan_tick(&running(vec![violating])),
        vec![
            Decision::Fail {
                node_key: "n1".into(),
                reason: ReasonCode::ScopeViolation,
                retryable: false,
            },
            Decision::Orchestration {
                to: OrchestrationStatus::Pausing,
                reason: Some(ReasonCode::NodeFailed),
            },
        ]
    );
}

#[test]
fn cancelling_propagates_to_active_and_pending_nodes_then_finishes() {
    let mut cancelling = running(vec![
        node("n1", NodeStatus::Running, &[]),
        node("n2", NodeStatus::Dispatching, &[]),
        node("n3", NodeStatus::Pending, &[]),
    ]);
    cancelling.status = OrchestrationStatus::Cancelling;
    assert_eq!(
        plan_tick(&cancelling),
        vec![
            Decision::CancelNode {
                node_key: "n1".into(),
            },
            Decision::CancelNode {
                node_key: "n2".into(),
            },
            Decision::Transition {
                node_key: "n3".into(),
                to: NodeStatus::Cancelled,
                reason: None,
            },
        ]
    );

    let mut converged = running(vec![
        node("n1", NodeStatus::Failed, &[]),
        node("n2", NodeStatus::Pending, &[]),
    ]);
    converged.status = OrchestrationStatus::Cancelling;
    assert_eq!(
        plan_tick(&converged),
        vec![
            Decision::Transition {
                node_key: "n2".into(),
                to: NodeStatus::Cancelled,
                reason: None,
            },
            Decision::Orchestration {
                to: OrchestrationStatus::Cancelled,
                reason: None,
            },
        ]
    );
}

#[test]
fn all_nodes_succeeded_or_skipped_completes_the_orchestration() {
    let snapshot = running(vec![
        node("n1", NodeStatus::Succeeded, &[]),
        node("n2", NodeStatus::Skipped, &["n1"]),
    ]);

    assert_eq!(
        plan_tick(&snapshot),
        vec![Decision::Orchestration {
            to: OrchestrationStatus::Completed,
            reason: None,
        }]
    );
}

#[test]
fn pending_without_ready_or_active_work_is_a_deadlock() {
    let snapshot = running(vec![
        node("n1", NodeStatus::Pending, &["n2"]),
        node("n2", NodeStatus::Blocked, &[]),
    ]);

    assert_eq!(
        plan_tick(&snapshot),
        vec![
            Decision::Transition {
                node_key: "n1".into(),
                to: NodeStatus::Blocked,
                reason: Some(ReasonCode::DeadlockSuspected),
            },
            Decision::Orchestration {
                to: OrchestrationStatus::Paused,
                reason: Some(ReasonCode::DeadlockSuspected),
            },
        ]
    );
}

#[test]
fn orchestration_wall_clock_exhaustion_cancels_active_nodes() {
    let mut snapshot = running(vec![node("n1", NodeStatus::Running, &[])]);
    snapshot.started_at_ms = Some(0);
    snapshot.max_wall_secs = 7200;
    snapshot.now_ms = 7_200_001;

    assert_eq!(
        plan_tick(&snapshot),
        vec![
            Decision::Orchestration {
                to: OrchestrationStatus::BudgetExhausted,
                reason: Some(ReasonCode::BudgetExceeded),
            },
            Decision::CancelNode {
                node_key: "n1".into(),
            },
        ]
    );
}

#[test]
fn dispatch_budget_exhaustion_stops_scheduling() {
    let mut snapshot = running(vec![node("n1", NodeStatus::Pending, &[])]);
    snapshot.dispatches_used = 2;
    snapshot.max_dispatches = 2;

    assert_eq!(
        plan_tick(&snapshot),
        vec![Decision::Orchestration {
            to: OrchestrationStatus::BudgetExhausted,
            reason: Some(ReasonCode::BudgetExceeded),
        }]
    );
}

#[test]
fn bridge_wait_times_out_after_twenty_seconds() {
    let mut dispatching = node("n1", NodeStatus::Dispatching, &[]);
    dispatching.dispatched_at_ms = Some(0);

    let mut snapshot = running(vec![dispatching]);
    snapshot.now_ms = 20_001;
    assert_eq!(
        plan_tick(&snapshot),
        vec![Decision::Retry {
            node_key: "n1".into(),
            attempt: 1,
            delay_ms: 3_750,
            reason: ReasonCode::BridgeOffline,
        }]
    );
}

#[test]
fn running_node_times_out_after_its_wall_clock_budget() {
    let mut running_node = node("n1", NodeStatus::Running, &[]);
    running_node.dispatched_at_ms = Some(0);
    running_node.bridge_ready = true;
    running_node.timeout_secs = 1800;

    let mut before = running(vec![running_node.clone()]);
    before.now_ms = 1_800_000;
    assert!(plan_tick(&before).is_empty());

    let mut after = running(vec![running_node]);
    after.now_ms = 1_800_001;
    assert_eq!(
        plan_tick(&after),
        vec![Decision::Retry {
            node_key: "n1".into(),
            attempt: 1,
            delay_ms: 3_750,
            reason: ReasonCode::TaskTimeout,
        }]
    );
}

#[test]
fn write_leases_block_overlapping_writers_but_not_readers() {
    let mut writer = node("w1", NodeStatus::Running, &[]);
    writer.write_scope = vec!["src".into()];
    let mut overlapping = node("w2", NodeStatus::Pending, &[]);
    overlapping.write_scope = vec!["src/lib".into()];
    let mut disjoint = node("w3", NodeStatus::Pending, &[]);
    disjoint.write_scope = vec!["lib".into()];
    let reader = node("r1", NodeStatus::Pending, &[]);

    let mut snapshot = running(vec![writer, overlapping, disjoint, reader]);
    snapshot.max_parallel = 4;

    assert_eq!(
        plan_tick(&snapshot),
        vec![
            Decision::Transition {
                node_key: "w2".into(),
                to: NodeStatus::Ready,
                reason: None,
            },
            Decision::Dispatch {
                node_key: "w3".into(),
                attempt: 1,
            },
            Decision::Dispatch {
                node_key: "r1".into(),
                attempt: 1,
            },
        ]
    );
}

#[test]
fn task_completion_moves_active_node_to_verifying() {
    for status in [
        NodeStatus::Dispatching,
        NodeStatus::Running,
        NodeStatus::AwaitingInput,
    ] {
        let mut active = node("n1", status, &[]);
        active.task_status = Some(TaskStatus::Completed);
        assert_eq!(
            plan_tick(&running(vec![active])),
            vec![Decision::Transition {
                node_key: "n1".into(),
                to: NodeStatus::Verifying,
                reason: None,
            }]
        );
    }
}

#[test]
fn asking_waits_for_human_and_interruption_fails_the_node() {
    let mut asking = node("n1", NodeStatus::Running, &[]);
    asking.task_status = Some(TaskStatus::Asking);
    assert_eq!(
        plan_tick(&running(vec![asking])),
        vec![Decision::Transition {
            node_key: "n1".into(),
            to: NodeStatus::AwaitingInput,
            reason: None,
        }]
    );

    let mut interrupted = node("n1", NodeStatus::Running, &[]);
    interrupted.task_status = Some(TaskStatus::Interrupted);
    assert_eq!(
        plan_tick(&running(vec![interrupted])),
        vec![Decision::Retry {
            node_key: "n1".into(),
            attempt: 1,
            delay_ms: 3_750,
            reason: ReasonCode::AgentInterrupted,
        }]
    );
}

#[test]
fn task_progress_moves_dispatching_node_to_running() {
    for task_status in [TaskStatus::InProgress, TaskStatus::Retrying] {
        let mut dispatching = node("n1", NodeStatus::Dispatching, &[]);
        dispatching.task_status = Some(task_status);
        assert_eq!(
            plan_tick(&running(vec![dispatching])),
            vec![Decision::Transition {
                node_key: "n1".into(),
                to: NodeStatus::Running,
                reason: None,
            }]
        );
    }
}

#[test]
fn dispatching_without_send_ack_never_leaves_dispatching() {
    // task 行在 run 启动即 InProgress，但 prompt 还没发出。若据此进 Running，
    // 节点会离开补发窗口，bridge 超时也不再覆盖它（C2）。
    for task_status in [
        TaskStatus::InProgress,
        TaskStatus::Completed,
        TaskStatus::Interrupted,
    ] {
        let mut dispatching = node("n1", NodeStatus::Dispatching, &[]);
        dispatching.send_acknowledged = false;
        dispatching.task_status = Some(task_status);
        dispatching.dispatched_at_ms = Some(0);
        let mut snapshot = running(vec![dispatching]);
        snapshot.now_ms = 1_000;
        assert!(
            plan_tick(&snapshot).is_empty(),
            "task_status={task_status:?} must not advance an unsent node"
        );
    }
}

#[test]
fn skipped_root_with_blocked_dependents_settles_to_paused() {
    // Completed 判据只认 Succeeded|Skipped，Blocked 是吸收态：
    // 没有这条兜底，skip 根节点后编排会永远停在 Running（H1）。
    let snapshot = running(vec![
        node("n1", NodeStatus::Skipped, &[]),
        node("n2", NodeStatus::Blocked, &["n1"]),
    ]);
    assert_eq!(
        plan_tick(&snapshot),
        vec![Decision::Orchestration {
            to: OrchestrationStatus::Paused,
            reason: Some(ReasonCode::DependencyFailed),
        }]
    );
}

fn running(nodes: Vec<NodeFacts>) -> TickSnapshot {
    TickSnapshot {
        status: OrchestrationStatus::Running,
        now_ms: 0,
        max_parallel: 2,
        pty_slots: 8,
        started_at_ms: None,
        max_wall_secs: 7200,
        dispatches_used: 0,
        max_dispatches: 40,
        verify_window_ms: 600_000,
        backoff_ms: vec![5_000, 30_000, 120_000],
        nodes,
    }
}

#[test]
fn existing_failure_blocks_dependents_but_does_not_repause_after_resume() {
    // 显式 resume 后：已有 failed 节点不再次触发暂停（否则 resume 永远无效），
    // 但它的下游必须 blocked；独立分支照常派发。
    let snapshot = running(vec![
        node("n1", NodeStatus::Failed, &[]),
        node("n2", NodeStatus::Pending, &["n1"]),
        node("n3", NodeStatus::Pending, &[]),
    ]);

    assert_eq!(
        plan_tick(&snapshot),
        vec![
            Decision::Transition {
                node_key: "n2".into(),
                to: NodeStatus::Blocked,
                reason: Some(ReasonCode::DependencyFailed),
            },
            Decision::Dispatch {
                node_key: "n3".into(),
                attempt: 1,
            },
        ]
    );
}

#[test]
fn pausing_converges_to_paused_when_no_nodes_are_active() {
    let mut paused = running(vec![
        node("n1", NodeStatus::Failed, &[]),
        node("n2", NodeStatus::Blocked, &["n1"]),
    ]);
    paused.status = OrchestrationStatus::Pausing;
    assert_eq!(
        plan_tick(&paused),
        vec![Decision::Orchestration {
            to: OrchestrationStatus::Paused,
            reason: None,
        }]
    );

    let mut still_running = running(vec![node("n1", NodeStatus::Running, &[])]);
    still_running.status = OrchestrationStatus::Pausing;
    assert!(plan_tick(&still_running).is_empty());
}

#[test]
fn ready_nodes_dispatch_in_declaration_order_and_dependencies_gate() {
    let snapshot = running(vec![
        node("n1", NodeStatus::Pending, &[]),
        node("n2", NodeStatus::Pending, &["n1"]),
        node("n3", NodeStatus::Pending, &[]),
    ]);

    assert_eq!(
        plan_tick(&snapshot),
        vec![
            Decision::Dispatch {
                node_key: "n1".into(),
                attempt: 1,
            },
            Decision::Dispatch {
                node_key: "n3".into(),
                attempt: 1,
            },
        ]
    );
}

#[test]
fn resume_with_only_failed_nodes_settles_back_to_paused() {
    let snapshot = running(vec![node("n1", NodeStatus::Failed, &[])]);
    assert_eq!(
        plan_tick(&snapshot),
        vec![Decision::Orchestration {
            to: OrchestrationStatus::Paused,
            reason: Some(ReasonCode::NodeFailed),
        }]
    );
}

#[test]
fn verifying_without_evidence_times_out_as_retryable() {
    let mut verifying = node("n1", NodeStatus::Verifying, &[]);
    verifying.verifying_started_at_ms = Some(0);

    // 窗口内：继续等证据，不判死
    let mut within = running(vec![verifying.clone()]);
    within.now_ms = 599_000;
    assert!(plan_tick(&within).is_empty());

    // 端口持续失败超过验证窗口：判证据缺失（可重试），不等编排墙钟
    let mut beyond = running(vec![verifying]);
    beyond.now_ms = 601_000;
    assert_eq!(
        plan_tick(&beyond),
        vec![Decision::Retry {
            node_key: "n1".into(),
            attempt: 1,
            delay_ms: 3_750,
            reason: ReasonCode::EvidenceMissing,
        }]
    );
}

#[test]
fn budget_exhausted_orchestration_still_cancels_active_nodes() {
    // 终态不是「撒手不管」：活跃 run 仍需 interrupt→宽限→close 收敛，
    // 否则 CLI 进程泄漏、PTY 槽被永久占用。
    let mut exhausted = running(vec![
        node("n1", NodeStatus::Running, &[]),
        node("n2", NodeStatus::Pending, &["n1"]),
    ]);
    exhausted.status = OrchestrationStatus::BudgetExhausted;
    assert_eq!(
        plan_tick(&exhausted),
        vec![Decision::CancelNode {
            node_key: "n1".into(),
        }]
    );

    let mut settled = running(vec![node("n1", NodeStatus::Cancelled, &[])]);
    settled.status = OrchestrationStatus::BudgetExhausted;
    assert!(plan_tick(&settled).is_empty());
}

#[test]
fn dispatching_with_ack_but_missing_task_row_fails_visibly() {
    // send 已回执说明 task 行建成过；桥接在线而行消失是异常事实，
    // 不能卡在 Dispatching 只等编排墙钟。
    let mut orphan = node("n1", NodeStatus::Dispatching, &[]);
    orphan.send_acknowledged = true;
    orphan.bridge_ready = true;
    orphan.task_status = None;
    orphan.dispatched_at_ms = Some(0);
    let mut snapshot = running(vec![orphan]);
    snapshot.now_ms = 1_000;
    assert_eq!(
        plan_tick(&snapshot),
        vec![Decision::Retry {
            node_key: "n1".into(),
            attempt: 1,
            delay_ms: 3_750,
            reason: ReasonCode::StatusUnknown,
        }]
    );
}
#[test]
fn never_class_failure_pauses_without_automatic_retry() {
    let mut failing = node("n1", NodeStatus::Verifying, &[]);
    failing.evidence = Some(Verdict::Failed {
        reason: ReasonCode::AcceptanceFailed,
        retryable: true,
    });
    assert_eq!(
        plan_tick(&running(vec![failing])),
        vec![
            Decision::Fail {
                node_key: "n1".into(),
                reason: ReasonCode::AcceptanceFailed,
                retryable: true,
            },
            Decision::Orchestration {
                to: OrchestrationStatus::Pausing,
                reason: Some(ReasonCode::NodeFailed),
            },
        ]
    );
}

#[test]
fn unknown_class_failure_skips_automatic_retry() {
    let mut failing = node("n1", NodeStatus::Verifying, &[]);
    failing.evidence = Some(Verdict::Failed {
        reason: ReasonCode::QuotaWait,
        retryable: true,
    });
    assert_eq!(
        plan_tick(&running(vec![failing])),
        vec![
            Decision::Fail {
                node_key: "n1".into(),
                reason: ReasonCode::QuotaWait,
                retryable: true,
            },
            Decision::Orchestration {
                to: OrchestrationStatus::Pausing,
                reason: Some(ReasonCode::NodeFailed),
            },
        ]
    );
}

#[test]
fn attempt_exhaustion_stops_automatic_retry() {
    let mut failing = node("n1", NodeStatus::Verifying, &[]);
    failing.attempt = 2;
    failing.evidence = Some(Verdict::Failed {
        reason: ReasonCode::TaskTimeout,
        retryable: true,
    });
    assert_eq!(
        plan_tick(&running(vec![failing])),
        vec![
            Decision::Fail {
                node_key: "n1".into(),
                reason: ReasonCode::TaskTimeout,
                retryable: true,
            },
            Decision::Orchestration {
                to: OrchestrationStatus::Pausing,
                reason: Some(ReasonCode::NodeFailed),
            },
        ]
    );
}

#[test]
fn overrun_grant_allows_one_more_attempt() {
    let mut failing = node("n1", NodeStatus::Verifying, &[]);
    failing.attempt = 2;
    failing.attempt_overrun = true;
    failing.evidence = Some(Verdict::Failed {
        reason: ReasonCode::TaskTimeout,
        retryable: true,
    });
    assert_eq!(
        plan_tick(&running(vec![failing])),
        vec![Decision::Retry {
            node_key: "n1".into(),
            attempt: 3,
            delay_ms: 22_500,
            reason: ReasonCode::TaskTimeout,
        }]
    );
}

#[test]
fn retryable_failure_does_not_pause_but_a_never_failure_in_the_same_tick_does() {
    let mut retryable = node("n1", NodeStatus::Verifying, &[]);
    retryable.evidence = Some(Verdict::Failed {
        reason: ReasonCode::TaskTimeout,
        retryable: true,
    });
    let mut never = node("n2", NodeStatus::Verifying, &[]);
    never.evidence = Some(Verdict::Failed {
        reason: ReasonCode::PlanInvalid,
        retryable: false,
    });

    assert_eq!(
        plan_tick(&running(vec![retryable, never])),
        vec![
            Decision::Retry {
                node_key: "n1".into(),
                attempt: 1,
                delay_ms: 3_750,
                reason: ReasonCode::TaskTimeout,
            },
            Decision::Fail {
                node_key: "n2".into(),
                reason: ReasonCode::PlanInvalid,
                retryable: false,
            },
            Decision::Orchestration {
                to: OrchestrationStatus::Pausing,
                reason: Some(ReasonCode::NodeFailed),
            },
        ]
    );
}

#[test]
fn backoff_ready_node_waits_until_due_instead_of_dispatching() {
    let mut ready = node("n1", NodeStatus::Ready, &[]);
    ready.next_due_at_ms = Some(5_000);

    let mut waiting = running(vec![ready.clone()]);
    waiting.now_ms = 4_000;
    assert_eq!(
        plan_tick(&waiting),
        vec![Decision::Wait {
            node_key: "n1".into(),
            reason: WaitReason::Backoff,
            until_ms: Some(5_000),
        }]
    );

    let mut due = running(vec![ready]);
    due.now_ms = 5_000;
    assert_eq!(
        plan_tick(&due),
        vec![Decision::Dispatch {
            node_key: "n1".into(),
            attempt: 1,
        }]
    );
}
#[test]
fn retryable_failure_with_exhausted_dispatch_budget_ends_the_orchestration() {
    let mut failing = node("n1", NodeStatus::Verifying, &[]);
    failing.evidence = Some(Verdict::Failed {
        reason: ReasonCode::TaskTimeout,
        retryable: true,
    });
    let mut snapshot = running(vec![failing]);
    snapshot.dispatches_used = 1;
    snapshot.max_dispatches = 1;

    assert_eq!(
        plan_tick(&snapshot),
        vec![
            Decision::Fail {
                node_key: "n1".into(),
                reason: ReasonCode::BudgetExceeded,
                retryable: false,
            },
            Decision::Orchestration {
                to: OrchestrationStatus::BudgetExhausted,
                reason: Some(ReasonCode::BudgetExceeded),
            },
        ]
    );
}
