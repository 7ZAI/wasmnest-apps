//! 崩溃恢复对账：只产决策，不直接写库、不重新派发。
//!
//! 恢复与运行路径共用 `apply_decisions` 的写序：事件先行、幂等收敛。

use super::model::{NodeStatus, ReasonCode};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RunState {
    NotStarted,
    Running,
    Ended,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RecoveryNode {
    pub key: String,
    pub status: NodeStatus,
    /// 节点是否持久化了执行引用；为空视为无法接管。
    pub run_id_present: bool,
    pub run_state: RunState,
    pub bridge_online: bool,
    pub send_acknowledged: bool,
    /// 任务行已建：允许在接管后补发一次 send。
    pub task_row_created: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RecoverySnapshot {
    pub nodes: Vec<RecoveryNode>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RecoveryDecision {
    KeepRunning,
    /// 可接管：run 存活，保持当前节点状态，不重发 prompt。
    Resume {
        node_key: String,
    },
    /// 无法接管：节点按可重试失败收敛。
    Interrupted {
        node_key: String,
        reason: ReasonCode,
        retryable: bool,
    },
    /// 兼容保留：与 `Interrupted` 同义，供既有调用方过渡。
    MarkFailed {
        node_key: String,
        reason: ReasonCode,
        retryable: bool,
    },
    Pause {
        reason: ReasonCode,
    },
}

pub(crate) fn recover(snapshot: &RecoverySnapshot) -> Vec<RecoveryDecision> {
    let mut decisions = Vec::new();
    let mut pause_reason = None;

    for node in &snapshot.nodes {
        if !matches!(
            node.status,
            NodeStatus::Dispatching
                | NodeStatus::Running
                | NodeStatus::AwaitingInput
                | NodeStatus::Verifying
        ) {
            continue;
        }
        if !node.run_id_present {
            decisions.push(RecoveryDecision::Interrupted {
                node_key: node.key.clone(),
                reason: ReasonCode::StatusUnknown,
                retryable: true,
            });
            pause_reason.get_or_insert(ReasonCode::StatusUnknown);
            continue;
        }
        match node.run_state {
            RunState::Running => {
                decisions.push(RecoveryDecision::Resume {
                    node_key: node.key.clone(),
                });
                if !node.bridge_online {
                    pause_reason.get_or_insert(ReasonCode::BridgeOffline);
                }
            }
            RunState::Ended => {
                if node.status == NodeStatus::Verifying {
                    // 正常路径：agent 交出结果后才收证，run 结束不等于节点失败。
                    decisions.push(RecoveryDecision::KeepRunning);
                } else {
                    decisions.push(RecoveryDecision::Interrupted {
                        node_key: node.key.clone(),
                        reason: ReasonCode::RunEnded,
                        retryable: true,
                    });
                    pause_reason.get_or_insert(ReasonCode::RunEnded);
                }
            }
            RunState::NotStarted => {
                decisions.push(RecoveryDecision::Interrupted {
                    node_key: node.key.clone(),
                    reason: ReasonCode::StatusUnknown,
                    retryable: true,
                });
                pause_reason.get_or_insert(ReasonCode::StatusUnknown);
            }
        }
        // 补发安全条件：任务行已建且 send 未回执；实际补发交给 tick 的到期决策。
        if matches!(
            node.status,
            NodeStatus::Dispatching | NodeStatus::Running | NodeStatus::AwaitingInput
        ) && node.task_row_created
            && !node.send_acknowledged
        {
            decisions.push(RecoveryDecision::Resume {
                node_key: node.key.clone(),
            });
        }
    }

    if let Some(reason) = pause_reason {
        decisions.push(RecoveryDecision::Pause { reason });
    }
    decisions
}

#[cfg(test)]
mod tests;
