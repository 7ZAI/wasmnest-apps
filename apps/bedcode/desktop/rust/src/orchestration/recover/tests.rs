use super::{recover, RecoveryDecision, RecoveryNode, RecoverySnapshot, RunState};
use crate::orchestration::model::{NodeStatus, ReasonCode};

fn node(key: &str, status: NodeStatus, run_state: RunState) -> RecoveryNode {
    RecoveryNode {
        key: key.into(),
        status,
        run_id_present: true,
        run_state,
        bridge_online: true,
        send_acknowledged: true,
        task_row_created: true,
    }
}

fn snapshot(nodes: Vec<RecoveryNode>) -> RecoverySnapshot {
    RecoverySnapshot { nodes }
}

#[test]
fn running_node_is_resumed_without_resending_the_prompt() {
    let snapshot = snapshot(vec![node("n1", NodeStatus::Running, RunState::Running)]);
    assert_eq!(
        recover(&snapshot),
        vec![RecoveryDecision::Resume {
            node_key: "n1".into()
        }]
    );
}

#[test]
fn missing_run_reference_interrupts_the_node() {
    let mut missing = node("n1", NodeStatus::Running, RunState::NotStarted);
    missing.run_id_present = false;
    assert_eq!(
        recover(&snapshot(vec![missing])),
        vec![
            RecoveryDecision::Interrupted {
                node_key: "n1".into(),
                reason: ReasonCode::StatusUnknown,
                retryable: true,
            },
            RecoveryDecision::Pause {
                reason: ReasonCode::StatusUnknown,
            },
        ]
    );
}

#[test]
fn ended_run_in_verifying_keeps_running_from_evidence() {
    let snapshot = snapshot(vec![node("n1", NodeStatus::Verifying, RunState::Ended)]);
    assert_eq!(recover(&snapshot), vec![RecoveryDecision::KeepRunning]);
}

#[test]
fn ended_run_outside_verifying_is_interrupted() {
    let snapshot = snapshot(vec![node("n1", NodeStatus::Running, RunState::Ended)]);
    assert_eq!(
        recover(&snapshot),
        vec![
            RecoveryDecision::Interrupted {
                node_key: "n1".into(),
                reason: ReasonCode::RunEnded,
                retryable: true,
            },
            RecoveryDecision::Pause {
                reason: ReasonCode::RunEnded,
            },
        ]
    );
}

#[test]
fn bridge_loss_pauses_but_keeps_the_run() {
    let mut offline = node("n1", NodeStatus::Running, RunState::Running);
    offline.bridge_online = false;
    assert_eq!(
        recover(&snapshot(vec![offline])),
        vec![
            RecoveryDecision::Resume {
                node_key: "n1".into()
            },
            RecoveryDecision::Pause {
                reason: ReasonCode::BridgeOffline,
            },
        ]
    );
}

#[test]
fn unacknowledged_send_is_resumed_for_a_single_replay() {
    let mut replay = node("n1", NodeStatus::Dispatching, RunState::Running);
    replay.send_acknowledged = false;
    assert_eq!(
        recover(&snapshot(vec![replay])),
        vec![
            RecoveryDecision::Resume {
                node_key: "n1".into()
            },
            RecoveryDecision::Resume {
                node_key: "n1".into()
            },
        ]
    );
}

#[test]
fn terminal_nodes_are_not_touched_by_recovery() {
    let snapshot = snapshot(vec![
        node("n1", NodeStatus::Succeeded, RunState::Ended),
        node("n2", NodeStatus::Failed, RunState::Ended),
    ]);
    assert!(recover(&snapshot).is_empty());
}
