//! 编排域命令 id。
//!
//! `ORCHESTRATION_TICK` 是宿主定时器直调入口，不进对外声明面（内部白名单）。

pub(crate) const ORCHESTRATION_META: &str = "orchestration.meta";
pub(crate) const ORCHESTRATION_LIST: &str = "orchestration.list";
pub(crate) const ORCHESTRATION_GET: &str = "orchestration.get";
pub(crate) const ORCHESTRATION_CREATE: &str = "orchestration.create";
pub(crate) const ORCHESTRATION_CREATE_TASK: &str = "orchestration.create-task";
pub(crate) const ORCHESTRATION_PLAN: &str = "orchestration.plan";
pub(crate) const ORCHESTRATION_UPDATE_PLAN: &str = "orchestration.update-plan";
pub(crate) const ORCHESTRATION_APPROVE: &str = "orchestration.approve";
pub(crate) const ORCHESTRATION_START: &str = "orchestration.start";
pub(crate) const ORCHESTRATION_PAUSE: &str = "orchestration.pause";
pub(crate) const ORCHESTRATION_RESUME: &str = "orchestration.resume";
pub(crate) const ORCHESTRATION_CANCEL: &str = "orchestration.cancel";
pub(crate) const ORCHESTRATION_DELETE: &str = "orchestration.delete";
pub(crate) const ORCHESTRATION_RETRY_NODE: &str = "orchestration.retry-node";
pub(crate) const ORCHESTRATION_SKIP_NODE: &str = "orchestration.skip-node";
pub(crate) const ORCHESTRATION_EVENTS: &str = "orchestration.events";
pub(crate) const ORCHESTRATION_COMMAND_STATUS: &str = "orchestration.command-status";
pub(crate) const ORCHESTRATION_WORKTREE_LIST: &str = "orchestration.worktree-list";
pub(crate) const ORCHESTRATION_WORKTREE_DIFF: &str = "orchestration.worktree-diff";
pub(crate) const ORCHESTRATION_WORKTREE_CLEAN: &str = "orchestration.worktree-clean";
pub(crate) const ORCHESTRATION_WORKTREE_MERGE: &str = "orchestration.worktree-merge";
pub(crate) const ORCHESTRATION_INBOX: &str = "orchestration.inbox";
pub(crate) const ORCHESTRATION_GATE_ANSWER: &str = "orchestration.gate-answer";
pub(crate) const ORCHESTRATION_SET_GATE_POLICY: &str = "orchestration.set-gate-policy";
pub(crate) const ORCHESTRATION_ROLLUP: &str = "orchestration.rollup";
pub(crate) const ORCHESTRATION_EXPLAIN: &str = "orchestration.explain";
pub(crate) const ORCHESTRATION_SET_LIMITS: &str = "orchestration.set-limits";
pub(crate) const ORCHESTRATION_SET_SCHEDULING: &str = "orchestration.set-scheduling";
pub(crate) const ORCHESTRATION_CHECKPOINT_LIST: &str = "orchestration.checkpoint-list";
pub(crate) const ORCHESTRATION_CHECKPOINT_DIFF: &str = "orchestration.checkpoint-diff";
pub(crate) const ORCHESTRATION_CHECKPOINT_ROLLBACK: &str = "orchestration.checkpoint-rollback";
pub(crate) const ORCHESTRATION_TICK: &str = "orchestration.tick";

/// 宿主统一定时回调的内部命令。
pub(crate) const BEDCODE_TICK: &str = "bedcode.tick";
