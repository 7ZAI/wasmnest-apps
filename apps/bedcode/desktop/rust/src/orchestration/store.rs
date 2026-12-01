//! 编排私有库：四张表的端口与投影读写。
//!
//! 端口按**记录语义**暴露，SQL 只存在于 wasm 实现里（与 `project/store.rs` 同模式：
//! native 链接不引用 wasm 专属 import 符号）。native 测试用 [`MemoryStore`]。
//!
//! 事件表是 append-only 审计真源；编排 / 节点行是同一份事实的查询投影。
//! 派发幂等由 `(orchestration_id, node_key, attempt)` 的 partial unique index 兜底。

use serde::{Deserialize, Serialize};

use super::model::{
    Acceptance, AgentSnapshot, ContextMode, EventKind, GatePolicy, GateStatus, NodeStatus,
    OrchestrationStatus, Plan, PlanError, PlanLimits, PlanMode, ReasonCode, RetryClass, Role,
    WaitReason, WorktreeState,
};

/// 建表语句（逐条执行——`plugin_db_execute` 是单语句版）
pub(crate) const SCHEMA: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS orchestrations (\
     id TEXT PRIMARY KEY, \
     project_id TEXT NOT NULL, \
     title TEXT NOT NULL, \
     goal TEXT NOT NULL, \
     mode TEXT NOT NULL, \
     require_approval INTEGER NOT NULL DEFAULT 1, \
     orchestrator_agent_id TEXT, \
     status TEXT NOT NULL, \
     plan_json TEXT, \
     plan_rev INTEGER NOT NULL, \
     plan_error_json TEXT, \
     planner_output TEXT, \
     max_parallel INTEGER NOT NULL, \
     budget_json TEXT NOT NULL, \
     planner_run_id TEXT, \
     planner_agent_id TEXT, \
     planner_agent_json TEXT, \
     planner_command_id INTEGER, \
     planner_control_command_id INTEGER, \
     planner_dispatched_at TEXT, \
     planner_task_row_created INTEGER NOT NULL DEFAULT 0, \
     approved_at TEXT, \
     approved_plan_rev INTEGER, \
     failure_reason TEXT, \
     base_commit TEXT, \
     worktree_max_count INTEGER NOT NULL DEFAULT 20, \
     worktree_max_bytes INTEGER NOT NULL DEFAULT 2147483648, \
     gate_policy TEXT NOT NULL DEFAULT 'off', \
     gate_policy_confirmed_at TEXT, \
     context_mode TEXT NOT NULL DEFAULT 'fresh', \
     fork_sessions_limit INTEGER NOT NULL DEFAULT 1, \
     fork_sessions_used INTEGER NOT NULL DEFAULT 0, \
     priority INTEGER NOT NULL DEFAULT 0, \
     weight INTEGER NOT NULL DEFAULT 1, \
     dispatches_used INTEGER NOT NULL DEFAULT 0, \
     realtime_degraded INTEGER NOT NULL DEFAULT 1, \
     created_at TEXT NOT NULL, \
     updated_at TEXT NOT NULL, \
     started_at TEXT, \
     ended_at TEXT)",
    "CREATE INDEX IF NOT EXISTS idx_orchestrations_updated ON orchestrations(updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_orchestrations_project ON orchestrations(project_id)",
    "CREATE INDEX IF NOT EXISTS idx_orchestrations_status ON orchestrations(status, updated_at)",
    "CREATE TABLE IF NOT EXISTS orchestration_nodes (\
     id TEXT PRIMARY KEY, \
     orchestration_id TEXT NOT NULL, \
     node_key TEXT NOT NULL, \
     title TEXT NOT NULL, \
     role TEXT NOT NULL, \
     agent_id TEXT NOT NULL, \
     agent_ref TEXT NOT NULL DEFAULT '', \
     agent_snapshot_json TEXT, \
     match_reason TEXT NOT NULL DEFAULT '', \
     prompt TEXT NOT NULL, \
     deps_json TEXT NOT NULL, \
     write_scope_json TEXT NOT NULL, \
     acceptance_json TEXT NOT NULL, \
     status TEXT NOT NULL, \
     attempt INTEGER NOT NULL, \
     max_attempts INTEGER NOT NULL, \
     run_id TEXT, \
     command_id INTEGER, \
     control_command_id INTEGER, \
     lease_json TEXT, \
     pre_snapshot_json TEXT, \
     task_row_created INTEGER NOT NULL DEFAULT 0, \
     retryable INTEGER NOT NULL DEFAULT 1, \
     failure_reason TEXT, \
     dispatched_at TEXT, \
     verifying_started_at TEXT, \
     cancel_requested_at TEXT, \
     started_at TEXT, \
     ended_at TEXT, \
     worktree_path TEXT, \
     worktree_branch TEXT, \
     worktree_state TEXT, \
     worktree_base TEXT, \
     next_due_at INTEGER, \
     wait_reason TEXT, \
     retry_class TEXT, \
     session_ref TEXT, \
     context_mode TEXT, \
     fork_of TEXT, \
     checkpoint_ref TEXT, \
     lease_heartbeat_at INTEGER, \
     attempt_overrun INTEGER NOT NULL DEFAULT 0, \
     last_event_seq INTEGER, \
     UNIQUE(orchestration_id, node_key))",
    "CREATE INDEX IF NOT EXISTS idx_orchestration_nodes_orch ON orchestration_nodes(orchestration_id)",
    "CREATE INDEX IF NOT EXISTS idx_orchestration_nodes_run ON orchestration_nodes(run_id)",
    "CREATE INDEX IF NOT EXISTS idx_orchestration_nodes_due ON orchestration_nodes(next_due_at)",
    "CREATE TABLE IF NOT EXISTS orchestration_events (\
     id INTEGER PRIMARY KEY AUTOINCREMENT, \
     orchestration_id TEXT NOT NULL, \
     seq INTEGER NOT NULL, \
     kind TEXT NOT NULL, \
     node_key TEXT, \
     attempt INTEGER, \
     payload_json TEXT NOT NULL, \
     at TEXT NOT NULL, \
     transition_key TEXT, \
     UNIQUE(orchestration_id, seq))",
    // 派发幂等硬闸：同一 (node, attempt) 只允许一条 dispatched 事件
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_orchestration_dispatched \
     ON orchestration_events(orchestration_id, node_key, attempt) \
     WHERE kind = 'dispatched'",
    "CREATE TABLE IF NOT EXISTS orchestration_evidence (\
     id TEXT PRIMARY KEY, \
     orchestration_id TEXT NOT NULL, \
     node_key TEXT NOT NULL, \
     attempt INTEGER NOT NULL, \
     kind TEXT NOT NULL, \
     payload_json TEXT NOT NULL, \
     at TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_orchestration_evidence_orch \
     ON orchestration_evidence(orchestration_id, node_key, attempt)",
    "CREATE TABLE IF NOT EXISTS orchestration_due (\
     orchestration_id TEXT PRIMARY KEY, \
     next_wake_at INTEGER NOT NULL, \
     wake_reasons TEXT NOT NULL, \
     updated_at TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_orchestration_due_next \
     ON orchestration_due(next_wake_at)",
    "CREATE TABLE IF NOT EXISTS orchestration_command_receipts (\
     command_id TEXT PRIMARY KEY, \
     orchestration_id TEXT NOT NULL, \
     kind TEXT NOT NULL, \
     request_digest TEXT NOT NULL, \
     status TEXT NOT NULL, \
     result_json TEXT, \
     error_code TEXT, \
     at TEXT NOT NULL, \
     finished_at TEXT)",
    "CREATE INDEX IF NOT EXISTS idx_command_receipts_orch \
     ON orchestration_command_receipts(orchestration_id, at)",
    "CREATE TABLE IF NOT EXISTS orchestration_gates (\
     id TEXT PRIMARY KEY, \
     orchestration_id TEXT NOT NULL, \
     node_key TEXT NOT NULL, \
     attempt INTEGER NOT NULL, \
     kind TEXT NOT NULL, \
     questions_json TEXT NOT NULL, \
     status TEXT NOT NULL, \
     deadline_at INTEGER NOT NULL, \
     decision_json TEXT, \
     decided_by TEXT, \
     created_at TEXT NOT NULL, \
     decided_at TEXT, \
     reply_command_id INTEGER, \
     reply_state TEXT, \
     reply_error TEXT, \
     answer_digest TEXT)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_gates_open \
     ON orchestration_gates(orchestration_id, node_key, attempt) \
     WHERE status = 'open'",
    "CREATE INDEX IF NOT EXISTS idx_gates_inbox \
     ON orchestration_gates(status, deadline_at)",
    "CREATE TABLE IF NOT EXISTS orchestration_gate_audit (\
     id TEXT PRIMARY KEY, \
     gate_id TEXT NOT NULL, \
     orchestration_id TEXT NOT NULL, \
     node_key TEXT NOT NULL, \
     attempt INTEGER NOT NULL, \
     kind TEXT NOT NULL, \
     tool_name TEXT, \
     request_digest TEXT, \
     decision TEXT NOT NULL, \
     policy TEXT NOT NULL, \
     at TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_gate_audit_orch \
     ON orchestration_gate_audit(orchestration_id, at)",
    "CREATE TABLE IF NOT EXISTS orchestration_decision_log (\
     id INTEGER PRIMARY KEY AUTOINCREMENT, \
     orchestration_id TEXT NOT NULL, \
     at TEXT NOT NULL, \
     trigger TEXT NOT NULL, \
     input_digest TEXT NOT NULL, \
     action TEXT NOT NULL, \
     reason TEXT NOT NULL, \
     node_key TEXT)",
    "CREATE INDEX IF NOT EXISTS idx_decision_log_orch \
     ON orchestration_decision_log(orchestration_id, id)",
    "CREATE TABLE IF NOT EXISTS orchestration_limits_audit (\
     id INTEGER PRIMARY KEY AUTOINCREMENT, \
     orchestration_id TEXT NOT NULL, \
     at TEXT NOT NULL, \
     dimension TEXT NOT NULL, \
     scope TEXT NOT NULL, \
     node_key TEXT, \
     old_value TEXT, \
     new_value TEXT NOT NULL, \
     source TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS orchestration_leases (\
     id TEXT PRIMARY KEY, \
     orchestration_id TEXT NOT NULL, \
     node_key TEXT NOT NULL, \
     scopes_json TEXT NOT NULL, \
     holder_run_id TEXT NOT NULL, \
     acquired_at INTEGER NOT NULL, \
     heartbeat_at INTEGER NOT NULL, \
     stale_at INTEGER NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_leases_scope \
     ON orchestration_leases(orchestration_id)",
    "CREATE INDEX IF NOT EXISTS idx_leases_stale \
     ON orchestration_leases(stale_at)",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Budget {
    pub max_wall_seconds: u64,
    pub max_dispatches: u32,
}

impl Default for Budget {
    fn default() -> Self {
        Self {
            max_wall_seconds: 7200,
            max_dispatches: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ClaimOutcome {
    /// 派发占位事件序号
    pub seq: i64,
    /// 递增后的派发次数（独立于 attempt 总和）
    pub dispatches_used: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct OrchestrationRecord {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub goal: String,
    pub mode: PlanMode,
    /// 自动计划完成后是否需要人工批准（false = 校验通过即自动开始）
    pub require_approval: bool,
    /// 编排 Agent（池成员 id；自动计划必填）
    pub orchestrator_agent_id: Option<String>,
    pub status: OrchestrationStatus,
    pub plan: Option<Plan>,
    pub plan_rev: i64,
    pub plan_error: Option<Vec<PlanError>>,
    pub planner_output: Option<String>,
    pub max_parallel: u8,
    pub budget: Budget,
    pub planner_run_id: Option<String>,
    pub planner_agent_id: Option<String>,
    pub planner_agent: Option<AgentSnapshot>,
    pub planner_command_id: Option<i64>,
    pub planner_control_command_id: Option<i64>,
    pub planner_dispatched_at: Option<String>,
    pub planner_task_row_created: bool,
    pub approved_at: Option<String>,
    pub approved_plan_rev: Option<i64>,
    pub failure_reason: Option<ReasonCode>,
    pub created_at: String,
    pub updated_at: String,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub base_commit: Option<String>,
    pub worktree_max_count: u32,
    pub worktree_max_bytes: u64,
    pub gate_policy: GatePolicy,
    pub gate_policy_confirmed_at: Option<String>,
    /// 运行期可配上限（覆盖默认常量）；`None` = 全部走默认。
    pub limits: Option<PlanLimits>,
    pub context_mode: ContextMode,
    pub fork_sessions_limit: u32,
    pub fork_sessions_used: u32,
    pub priority: i32,
    pub weight: u32,
    pub dispatches_used: u32,
    pub realtime_degraded: bool,
}

impl OrchestrationRecord {
    /// 批准只对“当前计划版本”有效：改计划 = 改 rev = 失效。
    pub(crate) fn approved(&self) -> bool {
        self.plan.is_some() && self.approved_plan_rev == Some(self.plan_rev)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct NodeRecord {
    pub id: String,
    pub orchestration_id: String,
    pub key: String,
    pub title: String,
    pub role: Role,
    /// 执行载体 CLI（派发快照 cli 的投影；start_run / task 行仍按它）
    pub agent_id: String,
    /// 池成员 id
    pub agent_ref: String,
    /// 派发快照（批准 / 校验时钉住；不再回读池子）
    pub agent_snapshot: Option<AgentSnapshot>,
    pub match_reason: String,
    pub prompt: String,
    pub depends_on: Vec<String>,
    pub write_scope: Vec<String>,
    pub acceptance: Acceptance,
    pub status: NodeStatus,
    pub attempt: u8,
    pub max_attempts: u8,
    pub run_id: Option<String>,
    pub command_id: Option<i64>,
    /// 派发前应用模型 / 思考等级的命令 id（等待回执后才发 work order）
    pub control_command_id: Option<i64>,
    pub lease: Option<Vec<String>>,
    pub pre_snapshot: Option<super::evidence::GitSnapshot>,
    pub task_row_created: bool,
    pub retryable: bool,
    pub failure_reason: Option<ReasonCode>,
    pub dispatched_at: Option<String>,
    pub verifying_started_at: Option<String>,
    pub cancel_requested_at: Option<String>,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub worktree_path: Option<String>,
    pub worktree_branch: Option<String>,
    pub worktree_state: Option<WorktreeState>,
    pub worktree_base: Option<String>,
    pub next_due_at: Option<i64>,
    pub wait_reason: Option<WaitReason>,
    pub retry_class: Option<RetryClass>,
    pub session_ref: Option<String>,
    pub context_mode: Option<ContextMode>,
    pub fork_of: Option<String>,
    pub checkpoint_ref: Option<String>,
    pub lease_heartbeat_at: Option<i64>,
    pub attempt_overrun: u8,
    /// 已应用到投影的最新事件序号；用于判断事件是否比投影新。
    pub last_event_seq: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum EvidenceKind {
    Diff,
    Command,
    Verdict,
    Note,
}

impl EvidenceKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            EvidenceKind::Diff => "diff",
            EvidenceKind::Command => "command",
            EvidenceKind::Verdict => "verdict",
            EvidenceKind::Note => "note",
        }
    }

    pub(crate) fn from_wire(value: &str) -> Option<Self> {
        match value {
            "diff" => Some(EvidenceKind::Diff),
            "command" => Some(EvidenceKind::Command),
            "verdict" => Some(EvidenceKind::Verdict),
            "note" => Some(EvidenceKind::Note),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct EventRecord {
    pub seq: i64,
    pub kind: EventKind,
    pub node_key: Option<String>,
    pub attempt: Option<u8>,
    pub payload: serde_json::Value,
    pub at: String,
    pub transition_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct EventDraft {
    pub kind: EventKind,
    pub node_key: Option<String>,
    pub attempt: Option<u8>,
    pub payload: serde_json::Value,
    pub at: String,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct EvidenceRecord {
    pub id: String,
    pub orchestration_id: String,
    pub node_key: String,
    pub attempt: u8,
    pub kind: EvidenceKind,
    pub payload: serde_json::Value,
    pub at: String,
}

/// 到期队列行：每个活跃编排一行，指向下一次需要重新评估的时间。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct DueRecord {
    pub orchestration_id: String,
    pub next_wake_at: i64,
    pub wake_reasons: Vec<String>,
    pub updated_at: String,
}

impl DueRecord {
    pub(crate) fn new(
        orchestration_id: impl Into<String>,
        next_wake_at: i64,
        wake_reasons: Vec<String>,
        updated_at: impl Into<String>,
    ) -> Self {
        Self {
            orchestration_id: orchestration_id.into(),
            next_wake_at,
            wake_reasons,
            updated_at: updated_at.into(),
        }
    }
}

/// 写命令回执：同一 commandId 重放时返回原结果，不重复执行副作用。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct CommandReceipt {
    pub command_id: String,
    pub orchestration_id: String,
    pub kind: String,
    pub request_digest: String,
    pub status: String,
    pub result: Option<serde_json::Value>,
    pub error_code: Option<String>,
    pub at: String,
    pub finished_at: Option<String>,
}

/// 交互门控实体：一个 open gate 阻塞对应节点的后续派发。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct GateRecord {
    pub id: String,
    pub orchestration_id: String,
    pub node_key: String,
    pub attempt: u8,
    pub kind: String,
    pub questions: serde_json::Value,
    pub status: GateStatus,
    pub deadline_at: i64,
    pub decision: Option<serde_json::Value>,
    pub decided_by: Option<String>,
    pub created_at: String,
    pub decided_at: Option<String>,
    pub reply_command_id: Option<i64>,
    pub reply_state: Option<String>,
    pub reply_error: Option<String>,
    pub answer_digest: Option<String>,
}

/// Gate 决策审计：只增不改，记录用户放行与策略放行。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct GateAuditRecord {
    pub id: String,
    pub gate_id: String,
    pub orchestration_id: String,
    pub node_key: String,
    pub attempt: u8,
    pub kind: String,
    pub tool_name: Option<String>,
    pub request_digest: Option<String>,
    pub decision: String,
    pub policy: String,
    pub at: String,
}

/// 调度决策日志：只记录决策与输入摘要，不存原始输出正文。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct DecisionLogRecord {
    pub id: i64,
    pub orchestration_id: String,
    pub at: String,
    pub trigger: String,
    pub input_digest: String,
    pub action: String,
    pub reason: String,
    pub node_key: Option<String>,
}

/// 预算 / 超时限额变更审计。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct LimitsAuditRecord {
    pub id: i64,
    pub orchestration_id: String,
    pub at: String,
    pub dimension: String,
    pub scope: String,
    pub node_key: Option<String>,
    pub old_value: Option<String>,
    pub new_value: String,
    pub source: String,
}

/// 写集 lease：跨 tick 的并发写保护。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct LeaseRecord {
    pub id: String,
    pub orchestration_id: String,
    pub node_key: String,
    pub scopes: Vec<String>,
    pub holder_run_id: String,
    pub acquired_at: i64,
    pub heartbeat_at: i64,
    pub stale_at: i64,
}

/// 编排私有库端口（真源读写；排序 / 视图派生归 service 与前端）
pub(crate) trait OrchStore {
    fn ensure_schema(&self) -> Result<(), String>;
    fn list(&self, project_id: Option<&str>) -> Result<Vec<OrchestrationRecord>, String>;
    fn get(&self, id: &str) -> Result<Option<OrchestrationRecord>, String>;
    fn put(&self, record: &OrchestrationRecord) -> Result<(), String>;
    /// 删除编排及其全部派生行（节点 / 事件 / 证据 / 门控 / 审计 / 租约 / 到期）。
    ///
    /// 事件表是审计真源，删除即放弃该编排的审计轨迹；状态门禁由 service 负责。
    fn delete(&self, orchestration_id: &str) -> Result<(), String>;
    fn nodes(&self, orchestration_id: &str) -> Result<Vec<NodeRecord>, String>;
    fn get_node(
        &self,
        orchestration_id: &str,
        node_key: &str,
    ) -> Result<Option<NodeRecord>, String>;
    fn put_node(&self, node: &NodeRecord) -> Result<(), String>;
    /// 整组替换节点（计划改写时使用；调用方保证只发生在无活跃节点的状态）
    fn replace_nodes(&self, orchestration_id: &str, nodes: &[NodeRecord]) -> Result<(), String>;
    fn append_event(&self, orchestration_id: &str, event: EventDraft) -> Result<i64, String>;
    /// 派发占位：同一 `(node, attempt)` 只成功一次；`None` = 已被占用（幂等重放）
    /// 派发幂等占位；首次占位成功时把 `orchestrations.dispatches_used` 原子 +1。
    ///
    /// 返回 `None` 表示同一 `(node, attempt)` 已占位（重放 / 并发不重复计数）。
    fn claim_dispatch(
        &self,
        orchestration_id: &str,
        node_key: &str,
        attempt: u8,
        payload: serde_json::Value,
        at: &str,
    ) -> Result<Option<ClaimOutcome>, String>;
    /// 一次性授予超限 attempt：仅 `attempt_overrun=0` 时置 1。
    ///
    /// 返回 `false` 表示已授予过（或节点不存在），调用方必须显性拒绝。
    fn grant_attempt_overrun(
        &self,
        orchestration_id: &str,
        node_key: &str,
    ) -> Result<bool, String>;
    fn events(
        &self,
        orchestration_id: &str,
        after_seq: i64,
        limit: usize,
    ) -> Result<Vec<EventRecord>, String>;
    /// 证据按 id upsert：同 id 重采覆盖旧行（半套写后重采补齐，不产生重复行）
    fn append_evidence(&self, evidence: &EvidenceRecord) -> Result<(), String>;
    fn evidence(&self, orchestration_id: &str) -> Result<Vec<EvidenceRecord>, String>;
    /// 重规划时清空执行面：删全部证据 + 派发占位事件；其余事件（审批 / 状态
    /// 迁移等审计轨迹）保留。旧 attempt 的证据与占位不得污染新计划。
    fn reset_execution_plane(&self, orchestration_id: &str) -> Result<(), String>;
    fn last_event_seq(&self, orchestration_id: &str) -> Result<i64, String>;
    /// 幂等追加状态迁移事件：同一 transition_key 只写入一次。
    /// 返回事件序号；重放返回已存在的序号。
    fn append_transition_event(
        &self,
        orchestration_id: &str,
        kind: EventKind,
        node_key: Option<&str>,
        attempt: Option<u8>,
        transition_key: &str,
        payload: serde_json::Value,
        at: &str,
    ) -> Result<i64, String>;
    fn upsert_due(&self, due: &DueRecord) -> Result<(), String>;
    fn get_due(&self, orchestration_id: &str) -> Result<Option<DueRecord>, String>;
    fn list_due(&self, now_ms: i64, limit: usize) -> Result<Vec<DueRecord>, String>;
    fn delete_due(&self, orchestration_id: &str) -> Result<(), String>;
    /// 返回 true 表示首次写入；false 表示同一 commandId 已存在（调用方按幂等规则处理）。
    fn insert_receipt(&self, receipt: &CommandReceipt) -> Result<bool, String>;
    fn get_receipt(&self, command_id: &str) -> Result<Option<CommandReceipt>, String>;
    fn finish_receipt(
        &self,
        command_id: &str,
        status: &str,
        result: Option<&serde_json::Value>,
        error_code: Option<&str>,
        finished_at: &str,
    ) -> Result<(), String>;
    /// 返回 true 表示创建成功；false 表示同一节点同一 attempt 已有 open gate。
    fn open_gate(&self, gate: &GateRecord) -> Result<bool, String>;
    fn get_gate(&self, gate_id: &str) -> Result<Option<GateRecord>, String>;
    fn open_gates(&self, orchestration_id: &str) -> Result<Vec<GateRecord>, String>;
    fn inbox_gates(&self, limit: usize) -> Result<Vec<GateRecord>, String>;
    /// 条件更新：仅 open 且尚未答复的 gate 生效；返回 false 表示已答复（幂等）。
    fn answer_gate(
        &self,
        gate_id: &str,
        decision: &serde_json::Value,
        decided_by: &str,
        answer_digest: &str,
        at: &str,
    ) -> Result<bool, String>;
    fn set_gate_reply(
        &self,
        gate_id: &str,
        command_id: Option<i64>,
        state: &str,
        error: Option<&str>,
    ) -> Result<(), String>;
    /// 条件过期：仅 open gate 生效；返回 true 表示本次完成迁移。
    fn expire_gate(&self, gate_id: &str, at: &str) -> Result<bool, String>;
    /// 条件取消：open/expired 生效；返回 true 表示本次完成迁移。
    fn cancel_gate(&self, gate_id: &str, at: &str) -> Result<bool, String>;
    fn cancel_open_gates(&self, orchestration_id: &str, at: &str) -> Result<(), String>;
    fn insert_gate_audit(&self, audit: &GateAuditRecord) -> Result<(), String>;
    fn gate_audit(&self, orchestration_id: &str) -> Result<Vec<GateAuditRecord>, String>;
    fn append_decision(&self, decision: &DecisionLogRecord) -> Result<(), String>;
    fn decision_log(
        &self,
        orchestration_id: &str,
        limit: usize,
    ) -> Result<Vec<DecisionLogRecord>, String>;
    fn append_limits_audit(&self, audit: &LimitsAuditRecord) -> Result<(), String>;
    fn limits_audit(&self, orchestration_id: &str) -> Result<Vec<LimitsAuditRecord>, String>;
    fn upsert_lease(&self, lease: &LeaseRecord) -> Result<(), String>;
    fn get_lease(&self, lease_id: &str) -> Result<Option<LeaseRecord>, String>;
    fn stale_leases(&self, now_ms: i64, limit: usize) -> Result<Vec<LeaseRecord>, String>;
    fn delete_lease(&self, lease_id: &str) -> Result<(), String>;
    /// 按 run id 反查编排节点（单条索引查询；非编排 run 返回 None）。
    fn find_node_by_run(&self, run_id: &str) -> Result<Option<(String, String, u8)>, String>;
}

// ==================== native：内存实现（测试 / 纯逻辑闭环） ====================

#[cfg(not(target_arch = "wasm32"))]
#[derive(Default)]
pub(crate) struct MemoryStore {
    state: std::sync::Mutex<MemoryState>,
}

#[cfg(not(target_arch = "wasm32"))]
#[derive(Default)]
struct MemoryState {
    orchestrations: std::collections::BTreeMap<String, OrchestrationRecord>,
    nodes: std::collections::BTreeMap<String, Vec<NodeRecord>>,
    events: std::collections::BTreeMap<String, Vec<EventRecord>>,
    evidence: Vec<EvidenceRecord>,
    due: std::collections::BTreeMap<String, DueRecord>,
    receipts: std::collections::BTreeMap<String, CommandReceipt>,
    gates: Vec<GateRecord>,
    gate_audit: Vec<GateAuditRecord>,
    decisions: Vec<DecisionLogRecord>,
    limits_audit: Vec<LimitsAuditRecord>,
    leases: std::collections::BTreeMap<String, LeaseRecord>,
}

#[cfg(not(target_arch = "wasm32"))]
impl MemoryStore {
    fn with_state<T>(
        &self,
        f: impl FnOnce(&mut MemoryState) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut state = self
            .state
            .lock()
            .map_err(|e| format!("memory store lock poisoned: {e}"))?;
        f(&mut state)
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl OrchStore for MemoryStore {
    fn ensure_schema(&self) -> Result<(), String> {
        Ok(())
    }

    fn list(&self, project_id: Option<&str>) -> Result<Vec<OrchestrationRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .orchestrations
                .values()
                .filter(|record| project_id.is_none_or(|id| record.project_id == id))
                .cloned()
                .collect())
        })
    }

    fn get(&self, id: &str) -> Result<Option<OrchestrationRecord>, String> {
        self.with_state(|state| Ok(state.orchestrations.get(id).cloned()))
    }

    fn put(&self, record: &OrchestrationRecord) -> Result<(), String> {
        self.with_state(|state| {
            state
                .orchestrations
                .insert(record.id.clone(), record.clone());
            Ok(())
        })
    }

    fn delete(&self, orchestration_id: &str) -> Result<(), String> {
        self.with_state(|state| {
            state.orchestrations.remove(orchestration_id);
            state.nodes.remove(orchestration_id);
            state.events.remove(orchestration_id);
            state
                .evidence
                .retain(|row| row.orchestration_id != orchestration_id);
            state.due.remove(orchestration_id);
            state
                .receipts
                .retain(|_, row| row.orchestration_id != orchestration_id);
            state
                .gates
                .retain(|row| row.orchestration_id != orchestration_id);
            state
                .gate_audit
                .retain(|row| row.orchestration_id != orchestration_id);
            state
                .decisions
                .retain(|row| row.orchestration_id != orchestration_id);
            state
                .limits_audit
                .retain(|row| row.orchestration_id != orchestration_id);
            state
                .leases
                .retain(|_, row| row.orchestration_id != orchestration_id);
            Ok(())
        })
    }

    fn nodes(&self, orchestration_id: &str) -> Result<Vec<NodeRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .nodes
                .get(orchestration_id)
                .cloned()
                .unwrap_or_default())
        })
    }

    fn get_node(
        &self,
        orchestration_id: &str,
        node_key: &str,
    ) -> Result<Option<NodeRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .nodes
                .get(orchestration_id)
                .and_then(|nodes| nodes.iter().find(|node| node.key == node_key).cloned()))
        })
    }

    fn put_node(&self, node: &NodeRecord) -> Result<(), String> {
        self.with_state(|state| {
            let nodes = state
                .nodes
                .entry(node.orchestration_id.clone())
                .or_default();
            match nodes.iter_mut().find(|existing| existing.key == node.key) {
                Some(existing) => *existing = node.clone(),
                None => nodes.push(node.clone()),
            }
            Ok(())
        })
    }

    fn replace_nodes(&self, orchestration_id: &str, nodes: &[NodeRecord]) -> Result<(), String> {
        self.with_state(|state| {
            state
                .nodes
                .insert(orchestration_id.to_string(), nodes.to_vec());
            Ok(())
        })
    }

    fn append_event(&self, orchestration_id: &str, event: EventDraft) -> Result<i64, String> {
        self.with_state(|state| {
            let list = state
                .events
                .entry(orchestration_id.to_string())
                .or_default();
            let seq = list.last().map(|event| event.seq).unwrap_or(0) + 1;
            list.push(EventRecord {
                seq,
                kind: event.kind,
                node_key: event.node_key,
                attempt: event.attempt,
                payload: event.payload,
                at: event.at,
                transition_key: None,
            });
            Ok(seq)
        })
    }

    fn append_transition_event(
        &self,
        orchestration_id: &str,
        kind: EventKind,
        node_key: Option<&str>,
        attempt: Option<u8>,
        transition_key: &str,
        payload: serde_json::Value,
        at: &str,
    ) -> Result<i64, String> {
        self.with_state(|state| {
            let list = state
                .events
                .entry(orchestration_id.to_string())
                .or_default();
            if let Some(existing) = list
                .iter()
                .find(|event| event.transition_key.as_deref() == Some(transition_key))
            {
                return Ok(existing.seq);
            }
            let seq = list.last().map(|event| event.seq).unwrap_or(0) + 1;
            list.push(EventRecord {
                seq,
                kind,
                node_key: node_key.map(str::to_string),
                attempt,
                payload,
                at: at.to_string(),
                transition_key: Some(transition_key.to_string()),
            });
            Ok(seq)
        })
    }

    fn claim_dispatch(
        &self,
        orchestration_id: &str,
        node_key: &str,
        attempt: u8,
        payload: serde_json::Value,
        at: &str,
    ) -> Result<Option<ClaimOutcome>, String> {
        self.with_state(|state| {
            let list = state
                .events
                .entry(orchestration_id.to_string())
                .or_default();
            let occupied = list.iter().any(|event| {
                event.kind == EventKind::Dispatched
                    && event.node_key.as_deref() == Some(node_key)
                    && event.attempt == Some(attempt)
            });
            if occupied {
                return Ok(None);
            }
            let seq = list.last().map(|event| event.seq).unwrap_or(0) + 1;
            list.push(EventRecord {
                seq,
                kind: EventKind::Dispatched,
                node_key: Some(node_key.to_string()),
                attempt: Some(attempt),
                payload,
                at: at.to_string(),
                transition_key: None,
            });
            let used = match state.orchestrations.get_mut(orchestration_id) {
                Some(record) => {
                    record.dispatches_used = record.dispatches_used.saturating_add(1);
                    record.dispatches_used
                }
                None => 0,
            };
            Ok(Some(ClaimOutcome {
                seq,
                dispatches_used: used,
            }))
        })
    }

    fn grant_attempt_overrun(
        &self,
        orchestration_id: &str,
        node_key: &str,
    ) -> Result<bool, String> {
        self.with_state(|state| {
            let Some(nodes) = state.nodes.get_mut(orchestration_id) else {
                return Ok(false);
            };
            let Some(node) = nodes.iter_mut().find(|node| node.key == node_key) else {
                return Ok(false);
            };
            if node.attempt_overrun > 0 {
                return Ok(false);
            }
            node.attempt_overrun = 1;
            Ok(true)
        })
    }

    fn events(
        &self,
        orchestration_id: &str,
        after_seq: i64,
        limit: usize,
    ) -> Result<Vec<EventRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .events
                .get(orchestration_id)
                .map(|events| {
                    events
                        .iter()
                        .filter(|event| event.seq > after_seq)
                        .take(limit)
                        .cloned()
                        .collect()
                })
                .unwrap_or_default())
        })
    }

    fn append_evidence(&self, evidence: &EvidenceRecord) -> Result<(), String> {
        self.with_state(|state| {
            match state
                .evidence
                .iter_mut()
                .find(|existing| existing.id == evidence.id)
            {
                Some(existing) => *existing = evidence.clone(),
                None => state.evidence.push(evidence.clone()),
            }
            Ok(())
        })
    }

    fn evidence(&self, orchestration_id: &str) -> Result<Vec<EvidenceRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .evidence
                .iter()
                .filter(|evidence| evidence.orchestration_id == orchestration_id)
                .cloned()
                .collect())
        })
    }

    fn reset_execution_plane(&self, orchestration_id: &str) -> Result<(), String> {
        self.with_state(|state| {
            state
                .evidence
                .retain(|evidence| evidence.orchestration_id != orchestration_id);
            state.due.remove(orchestration_id);
            state
                .leases
                .retain(|_, lease| lease.orchestration_id != orchestration_id);
            for gate in state.gates.iter_mut().filter(|gate| {
                gate.orchestration_id == orchestration_id && gate.status == GateStatus::Open
            }) {
                gate.status = GateStatus::Cancelled;
            }
            if let Some(events) = state.events.get_mut(orchestration_id) {
                events.retain(|event| {
                    event.kind != EventKind::Dispatched && event.transition_key.is_none()
                });
            }
            // 重规划会让预算按新计划节点数重算，旧派发计数不得跨计划累积。
            if let Some(record) = state.orchestrations.get_mut(orchestration_id) {
                record.dispatches_used = 0;
            }
            Ok(())
        })
    }

    fn last_event_seq(&self, orchestration_id: &str) -> Result<i64, String> {
        self.with_state(|state| {
            Ok(state
                .events
                .get(orchestration_id)
                .and_then(|events| events.last())
                .map(|event| event.seq)
                .unwrap_or(0))
        })
    }

    fn upsert_due(&self, due: &DueRecord) -> Result<(), String> {
        self.with_state(|state| {
            state
                .due
                .insert(due.orchestration_id.clone(), due.clone());
            Ok(())
        })
    }

    fn get_due(&self, orchestration_id: &str) -> Result<Option<DueRecord>, String> {
        self.with_state(|state| Ok(state.due.get(orchestration_id).cloned()))
    }

    fn list_due(&self, now_ms: i64, limit: usize) -> Result<Vec<DueRecord>, String> {
        self.with_state(|state| {
            let mut rows: Vec<DueRecord> = state
                .due
                .values()
                .filter(|due| due.next_wake_at <= now_ms)
                .cloned()
                .collect();
            rows.sort_by_key(|due| due.next_wake_at);
            rows.truncate(limit);
            Ok(rows)
        })
    }

    fn delete_due(&self, orchestration_id: &str) -> Result<(), String> {
        self.with_state(|state| {
            state.due.remove(orchestration_id);
            Ok(())
        })
    }

    fn insert_receipt(&self, receipt: &CommandReceipt) -> Result<bool, String> {
        self.with_state(|state| {
            if state.receipts.contains_key(&receipt.command_id) {
                return Ok(false);
            }
            state
                .receipts
                .insert(receipt.command_id.clone(), receipt.clone());
            Ok(true)
        })
    }

    fn get_receipt(&self, command_id: &str) -> Result<Option<CommandReceipt>, String> {
        self.with_state(|state| Ok(state.receipts.get(command_id).cloned()))
    }

    fn finish_receipt(
        &self,
        command_id: &str,
        status: &str,
        result: Option<&serde_json::Value>,
        error_code: Option<&str>,
        finished_at: &str,
    ) -> Result<(), String> {
        self.with_state(|state| {
            let receipt = state
                .receipts
                .get_mut(command_id)
                .ok_or_else(|| format!("command receipt `{command_id}` not found"))?;
            receipt.status = status.to_string();
            receipt.result = result.cloned();
            receipt.error_code = error_code.map(str::to_string);
            receipt.finished_at = Some(finished_at.to_string());
            Ok(())
        })
    }

    fn open_gate(&self, gate: &GateRecord) -> Result<bool, String> {
        self.with_state(|state| {
            let occupied = state.gates.iter().any(|existing| {
                existing.status == GateStatus::Open
                    && existing.orchestration_id == gate.orchestration_id
                    && existing.node_key == gate.node_key
                    && existing.attempt == gate.attempt
            });
            let duplicated = state.gates.iter().any(|existing| {
                existing.orchestration_id == gate.orchestration_id
                    && existing.node_key == gate.node_key
                    && existing.attempt == gate.attempt
                    && existing.questions == gate.questions
            });
            if occupied || duplicated {
                return Ok(false);
            }
            state.gates.push(gate.clone());
            Ok(true)
        })
    }

    fn get_gate(&self, gate_id: &str) -> Result<Option<GateRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .gates
                .iter()
                .find(|gate| gate.id == gate_id)
                .cloned())
        })
    }

    fn open_gates(&self, orchestration_id: &str) -> Result<Vec<GateRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .gates
                .iter()
                .filter(|gate| {
                    gate.orchestration_id == orchestration_id
                        && matches!(gate.status, GateStatus::Open | GateStatus::Expired)
                })
                .cloned()
                .collect())
        })
    }

    fn inbox_gates(&self, limit: usize) -> Result<Vec<GateRecord>, String> {
        self.with_state(|state| {
            let mut rows: Vec<GateRecord> = state
                .gates
                .iter()
                .filter(|gate| matches!(gate.status, GateStatus::Open | GateStatus::Expired))
                .cloned()
                .collect();
            rows.sort_by_key(|gate| (gate.status != GateStatus::Open, gate.deadline_at));
            rows.truncate(limit);
            Ok(rows)
        })
    }

    fn answer_gate(
        &self,
        gate_id: &str,
        decision: &serde_json::Value,
        decided_by: &str,
        answer_digest: &str,
        at: &str,
    ) -> Result<bool, String> {
        self.with_state(|state| {
            let Some(gate) = state.gates.iter_mut().find(|gate| gate.id == gate_id) else {
                return Err(format!("gate `{gate_id}` not found"));
            };
            if !matches!(gate.status, GateStatus::Open | GateStatus::Expired)
                || gate.answer_digest.is_some()
            {
                return Ok(false);
            }
            gate.status = GateStatus::Answered;
            gate.decision = Some(decision.clone());
            gate.decided_by = Some(decided_by.to_string());
            gate.answer_digest = Some(answer_digest.to_string());
            gate.decided_at = Some(at.to_string());
            Ok(true)
        })
    }

    fn set_gate_reply(
        &self,
        gate_id: &str,
        command_id: Option<i64>,
        reply_state: &str,
        error: Option<&str>,
    ) -> Result<(), String> {
        self.with_state(|state| {
            let gate = state
                .gates
                .iter_mut()
                .find(|gate| gate.id == gate_id)
                .ok_or_else(|| format!("gate `{gate_id}` not found"))?;
            gate.reply_command_id = command_id;
            gate.reply_state = Some(reply_state.to_string());
            gate.reply_error = error.map(str::to_string);
            Ok(())
        })
    }

    fn expire_gate(&self, gate_id: &str, at: &str) -> Result<bool, String> {
        self.with_state(|state| {
            let Some(gate) = state.gates.iter_mut().find(|gate| gate.id == gate_id) else {
                return Err(format!("gate `{gate_id}` not found"));
            };
            if gate.status != GateStatus::Open {
                return Ok(false);
            }
            gate.status = GateStatus::Expired;
            gate.decided_at = Some(at.to_string());
            Ok(true)
        })
    }

    fn cancel_gate(&self, gate_id: &str, at: &str) -> Result<bool, String> {
        self.with_state(|state| {
            let Some(gate) = state.gates.iter_mut().find(|gate| gate.id == gate_id) else {
                return Err(format!("gate `{gate_id}` not found"));
            };
            if !matches!(gate.status, GateStatus::Open | GateStatus::Expired) {
                return Ok(false);
            }
            gate.status = GateStatus::Cancelled;
            gate.decided_at = Some(at.to_string());
            Ok(true)
        })
    }

    fn cancel_open_gates(&self, orchestration_id: &str, at: &str) -> Result<(), String> {
        self.with_state(|state| {
            for gate in state.gates.iter_mut().filter(|gate| {
                gate.orchestration_id == orchestration_id && gate.status == GateStatus::Open
            }) {
                gate.status = GateStatus::Cancelled;
                gate.decided_at = Some(at.to_string());
            }
            Ok(())
        })
    }

    fn insert_gate_audit(&self, audit: &GateAuditRecord) -> Result<(), String> {
        self.with_state(|state| {
            if state.gate_audit.iter().any(|row| row.id == audit.id) {
                return Ok(());
            }
            state.gate_audit.push(audit.clone());
            Ok(())
        })
    }

    fn gate_audit(&self, orchestration_id: &str) -> Result<Vec<GateAuditRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .gate_audit
                .iter()
                .filter(|row| row.orchestration_id == orchestration_id)
                .cloned()
                .collect())
        })
    }

    fn append_decision(&self, decision: &DecisionLogRecord) -> Result<(), String> {
        self.with_state(|state| {
            let id = state.decisions.last().map(|row| row.id).unwrap_or(0) + 1;
            let mut row = decision.clone();
            row.id = id;
            state.decisions.push(row);
            Ok(())
        })
    }

    fn decision_log(
        &self,
        orchestration_id: &str,
        limit: usize,
    ) -> Result<Vec<DecisionLogRecord>, String> {
        self.with_state(|state| {
            let mut rows: Vec<DecisionLogRecord> = state
                .decisions
                .iter()
                .filter(|row| row.orchestration_id == orchestration_id)
                .cloned()
                .collect();
            let keep = rows.len().saturating_sub(limit);
            rows.drain(..keep);
            rows.reverse();
            Ok(rows)
        })
    }

    fn append_limits_audit(&self, audit: &LimitsAuditRecord) -> Result<(), String> {
        self.with_state(|state| {
            let id = state.limits_audit.last().map(|row| row.id).unwrap_or(0) + 1;
            let mut row = audit.clone();
            row.id = id;
            state.limits_audit.push(row);
            Ok(())
        })
    }

    fn limits_audit(&self, orchestration_id: &str) -> Result<Vec<LimitsAuditRecord>, String> {
        self.with_state(|state| {
            Ok(state
                .limits_audit
                .iter()
                .filter(|row| row.orchestration_id == orchestration_id)
                .cloned()
                .collect())
        })
    }

    fn upsert_lease(&self, lease: &LeaseRecord) -> Result<(), String> {
        self.with_state(|state| {
            state.leases.insert(lease.id.clone(), lease.clone());
            Ok(())
        })
    }

    fn get_lease(&self, lease_id: &str) -> Result<Option<LeaseRecord>, String> {
        self.with_state(|state| Ok(state.leases.get(lease_id).cloned()))
    }

    fn stale_leases(&self, now_ms: i64, limit: usize) -> Result<Vec<LeaseRecord>, String> {
        self.with_state(|state| {
            let mut rows: Vec<LeaseRecord> = state
                .leases
                .values()
                .filter(|lease| lease.stale_at <= now_ms)
                .cloned()
                .collect();
            rows.sort_by_key(|lease| lease.stale_at);
            rows.truncate(limit);
            Ok(rows)
        })
    }

    fn delete_lease(&self, lease_id: &str) -> Result<(), String> {
        self.with_state(|state| {
            state.leases.remove(lease_id);
            Ok(())
        })
    }

    fn find_node_by_run(&self, run_id: &str) -> Result<Option<(String, String, u8)>, String> {
        self.with_state(|state| {
            Ok(state
                .nodes
                .values()
                .flatten()
                .find(|node| node.run_id.as_deref() == Some(run_id))
                .map(|node| {
                    (
                        node.orchestration_id.clone(),
                        node.key.clone(),
                        node.attempt,
                    )
                }))
        })
    }
}

// ==================== wasm：插件私有库实现 ====================

#[cfg(target_arch = "wasm32")]
mod wasm_impl {
    use super::*;
    use serde::de::DeserializeOwned;
    use serde_json::Value;
    use wasmnest_plugin_api::host::{HostLog, HostPluginDatabase};
    use wasmnest_plugin_api::sql_params;
    use wasmnest_plugin_api::wasm_host::WasmHost;

    /// 老库补列清单：初始建表之后新增的列（`CREATE TABLE IF NOT EXISTS`
    /// 对既有表不生效，缺列会让 upsert 在 prepare 期直接失败）
    const ORCHESTRATION_COLUMN_MIGRATIONS: &[(&str, &str)] = &[
        (
            "plan_json",
            "ALTER TABLE orchestrations ADD COLUMN plan_json TEXT",
        ),
        (
            "plan_error_json",
            "ALTER TABLE orchestrations ADD COLUMN plan_error_json TEXT",
        ),
        (
            "planner_output",
            "ALTER TABLE orchestrations ADD COLUMN planner_output TEXT",
        ),
        (
            "planner_run_id",
            "ALTER TABLE orchestrations ADD COLUMN planner_run_id TEXT",
        ),
        (
            "planner_agent_id",
            "ALTER TABLE orchestrations ADD COLUMN planner_agent_id TEXT",
        ),
        (
            "require_approval",
            "ALTER TABLE orchestrations ADD COLUMN require_approval \
             INTEGER NOT NULL DEFAULT 1",
        ),
        (
            "orchestrator_agent_id",
            "ALTER TABLE orchestrations ADD COLUMN orchestrator_agent_id TEXT",
        ),
        (
            "limits_json",
            "ALTER TABLE orchestrations ADD COLUMN limits_json TEXT",
        ),
        (
            "planner_agent_json",
            "ALTER TABLE orchestrations ADD COLUMN planner_agent_json TEXT",
        ),
        (
            "planner_control_command_id",
            "ALTER TABLE orchestrations ADD COLUMN planner_control_command_id INTEGER",
        ),
        (
            "planner_command_id",
            "ALTER TABLE orchestrations ADD COLUMN planner_command_id INTEGER",
        ),
        (
            "planner_dispatched_at",
            "ALTER TABLE orchestrations ADD COLUMN planner_dispatched_at TEXT",
        ),
        (
            "planner_task_row_created",
            "ALTER TABLE orchestrations ADD COLUMN planner_task_row_created \
             INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "approved_at",
            "ALTER TABLE orchestrations ADD COLUMN approved_at TEXT",
        ),
        (
            "approved_plan_rev",
            "ALTER TABLE orchestrations ADD COLUMN approved_plan_rev INTEGER",
        ),
        (
            "failure_reason",
            "ALTER TABLE orchestrations ADD COLUMN failure_reason TEXT",
        ),
        (
            "started_at",
            "ALTER TABLE orchestrations ADD COLUMN started_at TEXT",
        ),
        (
            "ended_at",
            "ALTER TABLE orchestrations ADD COLUMN ended_at TEXT",
        ),
        (
            "base_commit",
            "ALTER TABLE orchestrations ADD COLUMN base_commit TEXT",
        ),
        (
            "worktree_max_count",
            "ALTER TABLE orchestrations ADD COLUMN worktree_max_count \
             INTEGER NOT NULL DEFAULT 20",
        ),
        (
            "worktree_max_bytes",
            "ALTER TABLE orchestrations ADD COLUMN worktree_max_bytes \
             INTEGER NOT NULL DEFAULT 2147483648",
        ),
        (
            "gate_policy",
            "ALTER TABLE orchestrations ADD COLUMN gate_policy \
             TEXT NOT NULL DEFAULT 'off'",
        ),
        (
            "gate_policy_confirmed_at",
            "ALTER TABLE orchestrations ADD COLUMN gate_policy_confirmed_at TEXT",
        ),
        (
            "context_mode",
            "ALTER TABLE orchestrations ADD COLUMN context_mode \
             TEXT NOT NULL DEFAULT 'fresh'",
        ),
        (
            "fork_sessions_limit",
            "ALTER TABLE orchestrations ADD COLUMN fork_sessions_limit \
             INTEGER NOT NULL DEFAULT 1",
        ),
        (
            "fork_sessions_used",
            "ALTER TABLE orchestrations ADD COLUMN fork_sessions_used \
             INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "priority",
            "ALTER TABLE orchestrations ADD COLUMN priority \
             INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "weight",
            "ALTER TABLE orchestrations ADD COLUMN weight \
             INTEGER NOT NULL DEFAULT 1",
        ),
        (
            "dispatches_used",
            "ALTER TABLE orchestrations ADD COLUMN dispatches_used \
             INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "realtime_degraded",
            "ALTER TABLE orchestrations ADD COLUMN realtime_degraded \
             INTEGER NOT NULL DEFAULT 1",
        ),
    ];

    const NODE_COLUMN_MIGRATIONS: &[(&str, &str)] = &[
        (
            "run_id",
            "ALTER TABLE orchestration_nodes ADD COLUMN run_id TEXT",
        ),
        (
            "command_id",
            "ALTER TABLE orchestration_nodes ADD COLUMN command_id INTEGER",
        ),
        (
            "agent_ref",
            "ALTER TABLE orchestration_nodes ADD COLUMN agent_ref TEXT NOT NULL DEFAULT ''",
        ),
        (
            "agent_snapshot_json",
            "ALTER TABLE orchestration_nodes ADD COLUMN agent_snapshot_json TEXT",
        ),
        (
            "match_reason",
            "ALTER TABLE orchestration_nodes ADD COLUMN match_reason TEXT NOT NULL DEFAULT ''",
        ),
        (
            "control_command_id",
            "ALTER TABLE orchestration_nodes ADD COLUMN control_command_id INTEGER",
        ),
        (
            "lease_json",
            "ALTER TABLE orchestration_nodes ADD COLUMN lease_json TEXT",
        ),
        (
            "pre_snapshot_json",
            "ALTER TABLE orchestration_nodes ADD COLUMN pre_snapshot_json TEXT",
        ),
        (
            "task_row_created",
            "ALTER TABLE orchestration_nodes ADD COLUMN task_row_created \
             INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "retryable",
            "ALTER TABLE orchestration_nodes ADD COLUMN retryable \
             INTEGER NOT NULL DEFAULT 1",
        ),
        (
            "failure_reason",
            "ALTER TABLE orchestration_nodes ADD COLUMN failure_reason TEXT",
        ),
        (
            "dispatched_at",
            "ALTER TABLE orchestration_nodes ADD COLUMN dispatched_at TEXT",
        ),
        (
            "verifying_started_at",
            "ALTER TABLE orchestration_nodes ADD COLUMN verifying_started_at TEXT",
        ),
        (
            "cancel_requested_at",
            "ALTER TABLE orchestration_nodes ADD COLUMN cancel_requested_at TEXT",
        ),
        (
            "started_at",
            "ALTER TABLE orchestration_nodes ADD COLUMN started_at TEXT",
        ),
        (
            "ended_at",
            "ALTER TABLE orchestration_nodes ADD COLUMN ended_at TEXT",
        ),
        (
            "worktree_path",
            "ALTER TABLE orchestration_nodes ADD COLUMN worktree_path TEXT",
        ),
        (
            "worktree_branch",
            "ALTER TABLE orchestration_nodes ADD COLUMN worktree_branch TEXT",
        ),
        (
            "worktree_state",
            "ALTER TABLE orchestration_nodes ADD COLUMN worktree_state TEXT",
        ),
        (
            "worktree_base",
            "ALTER TABLE orchestration_nodes ADD COLUMN worktree_base TEXT",
        ),
        (
            "next_due_at",
            "ALTER TABLE orchestration_nodes ADD COLUMN next_due_at INTEGER",
        ),
        (
            "wait_reason",
            "ALTER TABLE orchestration_nodes ADD COLUMN wait_reason TEXT",
        ),
        (
            "retry_class",
            "ALTER TABLE orchestration_nodes ADD COLUMN retry_class TEXT",
        ),
        (
            "session_ref",
            "ALTER TABLE orchestration_nodes ADD COLUMN session_ref TEXT",
        ),
        (
            "context_mode",
            "ALTER TABLE orchestration_nodes ADD COLUMN context_mode TEXT",
        ),
        (
            "fork_of",
            "ALTER TABLE orchestration_nodes ADD COLUMN fork_of TEXT",
        ),
        (
            "checkpoint_ref",
            "ALTER TABLE orchestration_nodes ADD COLUMN checkpoint_ref TEXT",
        ),
        (
            "lease_heartbeat_at",
            "ALTER TABLE orchestration_nodes ADD COLUMN lease_heartbeat_at INTEGER",
        ),
        (
            "attempt_overrun",
            "ALTER TABLE orchestration_nodes ADD COLUMN attempt_overrun \
             INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "last_event_seq",
            "ALTER TABLE orchestration_nodes ADD COLUMN last_event_seq INTEGER",
        ),
    ];

    const EVENT_COLUMN_MIGRATIONS: &[(&str, &str)] = &[(
        "transition_key",
        "ALTER TABLE orchestration_events ADD COLUMN transition_key TEXT",
    )];

    /// 表列名（`PRAGMA table_info`；老库补列前的现状快照）
    fn table_columns(host: &WasmHost, table: &str) -> Result<Vec<String>, String> {
        let rows = host
            .plugin_db_query(&format!("PRAGMA table_info({table})"))
            .map_err(|e| format!("{table} pragma failed: {}", e.message))?
            .unwrap_or_else(|| serde_json::json!([]));
        Ok(rows
            .as_array()
            .map(|array| {
                array
                    .iter()
                    .filter_map(|row| {
                        row.get("name")
                            .and_then(|value| value.as_str())
                            .map(str::to_string)
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// 老库补列（只补 nullable / 带默认值列；主键与非空无默认列属于建表初始集）
    fn ensure_columns(
        host: &WasmHost,
        table: &str,
        migrations: &[(&str, &str)],
    ) -> Result<(), String> {
        let existing = table_columns(host, table)?;
        for (column, ddl) in migrations {
            if existing.iter().any(|name| name == column) {
                continue;
            }
            host.plugin_db_execute(ddl)
                .map_err(|e| format!("{table} {column} add failed: {}", e.message))?;
            host.log_warn(&format!(
                "{table}: added {column} column (legacy schema repaired at activate)"
            ));
        }
        Ok(())
    }

    fn required_str(row: &serde_json::Value, key: &str) -> Result<String, String> {
        row.get(key)
            .and_then(|value| value.as_str())
            .map(str::to_string)
            .ok_or_else(|| format!("orchestration row missing column '{key}': {row}"))
    }

    fn optional_str(row: &serde_json::Value, key: &str) -> Option<String> {
        row.get(key)
            .and_then(|value| value.as_str())
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    }

    fn required_i64(row: &serde_json::Value, key: &str) -> Result<i64, String> {
        row.get(key)
            .and_then(|value| value.as_i64())
            .ok_or_else(|| format!("orchestration row missing integer column '{key}': {row}"))
    }

    fn optional_i64(row: &serde_json::Value, key: &str) -> Option<i64> {
        row.get(key).and_then(|value| value.as_i64())
    }

    fn required_u32(row: &serde_json::Value, key: &str) -> Result<u32, String> {
        let value = required_i64(row, key)?;
        u32::try_from(value)
            .map_err(|_| format!("orchestration column '{key}' is out of u32 range: {value}"))
    }

    fn required_u64(row: &serde_json::Value, key: &str) -> Result<u64, String> {
        let value = required_i64(row, key)?;
        u64::try_from(value)
            .map_err(|_| format!("orchestration column '{key}' is out of u64 range: {value}"))
    }

    fn required_u8(row: &serde_json::Value, key: &str) -> Result<u8, String> {
        let value = required_i64(row, key)?;
        u8::try_from(value)
            .map_err(|_| format!("orchestration column '{key}' is out of u8 range: {value}"))
    }

    fn optional_u8(row: &serde_json::Value, key: &str) -> Result<Option<u8>, String> {
        optional_i64(row, key)
            .map(|value| {
                u8::try_from(value).map_err(|_| {
                    format!("orchestration column '{key}' is out of u8 range: {value}")
                })
            })
            .transpose()
    }

    fn required_bool(row: &serde_json::Value, key: &str) -> Result<bool, String> {
        match required_i64(row, key)? {
            0 => Ok(false),
            1 => Ok(true),
            other => Err(format!(
                "orchestration column '{key}' is not a boolean (0/1): {other}"
            )),
        }
    }

    fn json_column<T: DeserializeOwned>(
        row: &serde_json::Value,
        key: &str,
    ) -> Result<Option<T>, String> {
        match optional_str(row, key) {
            Some(raw) => serde_json::from_str(&raw)
                .map(Some)
                .map_err(|e| format!("orchestration column '{key}' is not valid JSON: {e}")),
            None => Ok(None),
        }
    }

    fn required_json<T: DeserializeOwned>(row: &serde_json::Value, key: &str) -> Result<T, String> {
        json_column::<T>(row, key)?
            .ok_or_else(|| format!("orchestration row missing JSON column '{key}': {row}"))
    }

    fn enum_column<T>(
        row: &serde_json::Value,
        key: &str,
        parse: impl Fn(&str) -> Option<T>,
    ) -> Result<T, String> {
        let raw = required_str(row, key)?;
        parse(&raw).ok_or_else(|| format!("orchestration column '{key}' has unknown value '{raw}'"))
    }

    fn optional_enum<T>(
        row: &serde_json::Value,
        key: &str,
        parse: impl Fn(&str) -> Option<T>,
    ) -> Result<Option<T>, String> {
        match optional_str(row, key) {
            Some(raw) => parse(&raw)
                .map(Some)
                .ok_or_else(|| format!("orchestration column '{key}' has unknown value '{raw}'")),
            None => Ok(None),
        }
    }

    fn parse_rows(value: Option<serde_json::Value>) -> Result<Vec<serde_json::Value>, String> {
        let value = value.unwrap_or_else(|| serde_json::json!([]));
        value
            .as_array()
            .cloned()
            .ok_or_else(|| format!("plugin db query did not return an array: {value}"))
    }

    fn row_to_orchestration(row: &serde_json::Value) -> Result<OrchestrationRecord, String> {
        Ok(OrchestrationRecord {
            id: required_str(row, "id")?,
            project_id: required_str(row, "project_id")?,
            title: required_str(row, "title")?,
            goal: required_str(row, "goal")?,
            mode: enum_column(row, "mode", PlanMode::from_wire)?,
            require_approval: required_bool(row, "require_approval")?,
            orchestrator_agent_id: optional_str(row, "orchestrator_agent_id"),
            status: enum_column(row, "status", OrchestrationStatus::from_wire)?,
            plan: json_column(row, "plan_json")?,
            plan_rev: required_i64(row, "plan_rev")?,
            plan_error: json_column(row, "plan_error_json")?,
            planner_output: optional_str(row, "planner_output"),
            max_parallel: required_u8(row, "max_parallel")?,
            budget: required_json(row, "budget_json")?,
            planner_run_id: optional_str(row, "planner_run_id"),
            planner_agent_id: optional_str(row, "planner_agent_id"),
            planner_agent: json_column(row, "planner_agent_json")?,
            planner_command_id: optional_i64(row, "planner_command_id"),
            planner_control_command_id: optional_i64(row, "planner_control_command_id"),
            planner_dispatched_at: optional_str(row, "planner_dispatched_at"),
            planner_task_row_created: required_bool(row, "planner_task_row_created")?,
            approved_at: optional_str(row, "approved_at"),
            approved_plan_rev: optional_i64(row, "approved_plan_rev"),
            failure_reason: optional_enum(row, "failure_reason", ReasonCode::from_wire)?,
            created_at: required_str(row, "created_at")?,
            updated_at: required_str(row, "updated_at")?,
            started_at: optional_str(row, "started_at"),
            ended_at: optional_str(row, "ended_at"),
            base_commit: optional_str(row, "base_commit"),
            worktree_max_count: required_u32(row, "worktree_max_count")?,
            worktree_max_bytes: required_u64(row, "worktree_max_bytes")?,
            gate_policy: enum_column(row, "gate_policy", GatePolicy::from_wire)?,
            gate_policy_confirmed_at: optional_str(row, "gate_policy_confirmed_at"),
            limits: json_column(row, "limits_json")?,
            context_mode: enum_column(row, "context_mode", ContextMode::from_wire)?,
            fork_sessions_limit: required_u32(row, "fork_sessions_limit")?,
            fork_sessions_used: required_u32(row, "fork_sessions_used")?,
            priority: i32::try_from(required_i64(row, "priority")?)
                .map_err(|value| format!("column 'priority' is out of i32 range: {value}"))?,
            weight: required_u32(row, "weight")?,
            dispatches_used: required_u32(row, "dispatches_used")?,
            realtime_degraded: required_bool(row, "realtime_degraded")?,
        })
    }

    fn row_to_node(row: &serde_json::Value) -> Result<NodeRecord, String> {
        Ok(NodeRecord {
            id: required_str(row, "id")?,
            orchestration_id: required_str(row, "orchestration_id")?,
            key: required_str(row, "node_key")?,
            title: required_str(row, "title")?,
            role: enum_column(row, "role", Role::from_wire)?,
            agent_id: required_str(row, "agent_id")?,
            agent_ref: optional_str(row, "agent_ref").unwrap_or_default(),
            agent_snapshot: json_column(row, "agent_snapshot_json")?,
            match_reason: optional_str(row, "match_reason").unwrap_or_default(),
            prompt: required_str(row, "prompt")?,
            depends_on: required_json(row, "deps_json")?,
            write_scope: required_json(row, "write_scope_json")?,
            acceptance: required_json(row, "acceptance_json")?,
            status: enum_column(row, "status", NodeStatus::from_wire)?,
            attempt: required_u8(row, "attempt")?,
            max_attempts: required_u8(row, "max_attempts")?,
            run_id: optional_str(row, "run_id"),
            command_id: optional_i64(row, "command_id"),
            control_command_id: optional_i64(row, "control_command_id"),
            lease: json_column(row, "lease_json")?,
            pre_snapshot: json_column(row, "pre_snapshot_json")?,
            task_row_created: required_bool(row, "task_row_created")?,
            retryable: required_bool(row, "retryable")?,
            failure_reason: optional_enum(row, "failure_reason", ReasonCode::from_wire)?,
            dispatched_at: optional_str(row, "dispatched_at"),
            verifying_started_at: optional_str(row, "verifying_started_at"),
            cancel_requested_at: optional_str(row, "cancel_requested_at"),
            started_at: optional_str(row, "started_at"),
            ended_at: optional_str(row, "ended_at"),
            worktree_path: optional_str(row, "worktree_path"),
            worktree_branch: optional_str(row, "worktree_branch"),
            worktree_state: optional_enum(row, "worktree_state", WorktreeState::from_wire)?,
            worktree_base: optional_str(row, "worktree_base"),
            next_due_at: optional_i64(row, "next_due_at"),
            wait_reason: optional_enum(row, "wait_reason", WaitReason::from_wire)?,
            retry_class: optional_enum(row, "retry_class", RetryClass::from_wire)?,
            session_ref: optional_str(row, "session_ref"),
            context_mode: optional_enum(row, "context_mode", ContextMode::from_wire)?,
            fork_of: optional_str(row, "fork_of"),
            checkpoint_ref: optional_str(row, "checkpoint_ref"),
            lease_heartbeat_at: optional_i64(row, "lease_heartbeat_at"),
            attempt_overrun: required_u8(row, "attempt_overrun")?,
            last_event_seq: optional_i64(row, "last_event_seq"),
        })
    }

    fn row_to_event(row: &serde_json::Value) -> Result<EventRecord, String> {
        Ok(EventRecord {
            seq: required_i64(row, "seq")?,
            kind: enum_column(row, "kind", EventKind::from_wire)?,
            node_key: optional_str(row, "node_key"),
            attempt: optional_u8(row, "attempt")?,
            payload: required_json(row, "payload_json")?,
            at: required_str(row, "at")?,
            transition_key: optional_str(row, "transition_key"),
        })
    }

    fn row_to_evidence(row: &serde_json::Value) -> Result<EvidenceRecord, String> {
        Ok(EvidenceRecord {
            id: required_str(row, "id")?,
            orchestration_id: required_str(row, "orchestration_id")?,
            node_key: required_str(row, "node_key")?,
            attempt: required_u8(row, "attempt")?,
            kind: enum_column(row, "kind", EvidenceKind::from_wire)?,
            payload: required_json(row, "payload_json")?,
            at: required_str(row, "at")?,
        })
    }

    fn row_to_due(row: &serde_json::Value) -> Result<DueRecord, String> {
        Ok(DueRecord {
            orchestration_id: required_str(row, "orchestration_id")?,
            next_wake_at: required_i64(row, "next_wake_at")?,
            wake_reasons: required_json(row, "wake_reasons")?,
            updated_at: required_str(row, "updated_at")?,
        })
    }

    fn row_to_receipt(row: &serde_json::Value) -> Result<CommandReceipt, String> {
        Ok(CommandReceipt {
            command_id: required_str(row, "command_id")?,
            orchestration_id: required_str(row, "orchestration_id")?,
            kind: required_str(row, "kind")?,
            request_digest: required_str(row, "request_digest")?,
            status: required_str(row, "status")?,
            result: json_column(row, "result_json")?,
            error_code: optional_str(row, "error_code"),
            at: required_str(row, "at")?,
            finished_at: optional_str(row, "finished_at"),
        })
    }

    fn row_to_gate(row: &serde_json::Value) -> Result<GateRecord, String> {
        Ok(GateRecord {
            id: required_str(row, "id")?,
            orchestration_id: required_str(row, "orchestration_id")?,
            node_key: required_str(row, "node_key")?,
            attempt: required_u8(row, "attempt")?,
            kind: required_str(row, "kind")?,
            questions: required_json(row, "questions_json")?,
            status: enum_column(row, "status", GateStatus::from_wire)?,
            deadline_at: required_i64(row, "deadline_at")?,
            decision: json_column(row, "decision_json")?,
            decided_by: optional_str(row, "decided_by"),
            created_at: required_str(row, "created_at")?,
            decided_at: optional_str(row, "decided_at"),
            reply_command_id: optional_i64(row, "reply_command_id"),
            reply_state: optional_str(row, "reply_state"),
            reply_error: optional_str(row, "reply_error"),
            answer_digest: optional_str(row, "answer_digest"),
        })
    }

    fn row_to_gate_audit(row: &serde_json::Value) -> Result<GateAuditRecord, String> {
        Ok(GateAuditRecord {
            id: required_str(row, "id")?,
            gate_id: required_str(row, "gate_id")?,
            orchestration_id: required_str(row, "orchestration_id")?,
            node_key: required_str(row, "node_key")?,
            attempt: required_u8(row, "attempt")?,
            kind: required_str(row, "kind")?,
            tool_name: optional_str(row, "tool_name"),
            request_digest: optional_str(row, "request_digest"),
            decision: required_str(row, "decision")?,
            policy: required_str(row, "policy")?,
            at: required_str(row, "at")?,
        })
    }

    fn row_to_decision_log(row: &serde_json::Value) -> Result<DecisionLogRecord, String> {
        Ok(DecisionLogRecord {
            id: required_i64(row, "id")?,
            orchestration_id: required_str(row, "orchestration_id")?,
            at: required_str(row, "at")?,
            trigger: required_str(row, "trigger")?,
            input_digest: required_str(row, "input_digest")?,
            action: required_str(row, "action")?,
            reason: required_str(row, "reason")?,
            node_key: optional_str(row, "node_key"),
        })
    }

    fn row_to_limits_audit(row: &serde_json::Value) -> Result<LimitsAuditRecord, String> {
        Ok(LimitsAuditRecord {
            id: required_i64(row, "id")?,
            orchestration_id: required_str(row, "orchestration_id")?,
            at: required_str(row, "at")?,
            dimension: required_str(row, "dimension")?,
            scope: required_str(row, "scope")?,
            node_key: optional_str(row, "node_key"),
            old_value: optional_str(row, "old_value"),
            new_value: required_str(row, "new_value")?,
            source: required_str(row, "source")?,
        })
    }

    fn row_to_lease(row: &serde_json::Value) -> Result<LeaseRecord, String> {
        Ok(LeaseRecord {
            id: required_str(row, "id")?,
            orchestration_id: required_str(row, "orchestration_id")?,
            node_key: required_str(row, "node_key")?,
            scopes: required_json(row, "scopes_json")?,
            holder_run_id: required_str(row, "holder_run_id")?,
            acquired_at: required_i64(row, "acquired_at")?,
            heartbeat_at: required_i64(row, "heartbeat_at")?,
            stale_at: required_i64(row, "stale_at")?,
        })
    }

    fn json_text<T: serde::Serialize>(value: &T) -> Result<String, String> {
        serde_json::to_string(value)
            .map_err(|e| format!("serialize orchestration JSON failed: {e}"))
    }

    fn insert_node(host: &WasmHost, node: &NodeRecord) -> Result<(), String> {
        host.plugin_db_execute_params(
            "INSERT INTO orchestration_nodes \
             (id, orchestration_id, node_key, title, role, agent_id, agent_ref, \
              agent_snapshot_json, match_reason, prompt, deps_json, write_scope_json, \
              acceptance_json, status, attempt, max_attempts, run_id, command_id, \
              control_command_id, lease_json, pre_snapshot_json, task_row_created, retryable, \
              failure_reason, dispatched_at, verifying_started_at, cancel_requested_at, \
              started_at, ended_at, worktree_path, worktree_branch, worktree_state, \
              worktree_base, next_due_at, wait_reason, retry_class, session_ref, context_mode, \
              fork_of, checkpoint_ref, lease_heartbeat_at, attempt_overrun, last_event_seq) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, \
                     ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, \
                     ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37, ?38, ?39, ?40, ?41, ?42, ?43) \
             ON CONFLICT(id) DO UPDATE SET \
              title = excluded.title, role = excluded.role, agent_id = excluded.agent_id, \
              agent_ref = excluded.agent_ref, \
              agent_snapshot_json = excluded.agent_snapshot_json, \
              match_reason = excluded.match_reason, \
              prompt = excluded.prompt, deps_json = excluded.deps_json, \
              write_scope_json = excluded.write_scope_json, \
              acceptance_json = excluded.acceptance_json, status = excluded.status, \
              attempt = excluded.attempt, max_attempts = excluded.max_attempts, \
              run_id = excluded.run_id, command_id = excluded.command_id, \
              control_command_id = excluded.control_command_id, \
              lease_json = excluded.lease_json, \
              pre_snapshot_json = excluded.pre_snapshot_json, \
              task_row_created = excluded.task_row_created, \
              retryable = excluded.retryable, \
              failure_reason = excluded.failure_reason, dispatched_at = excluded.dispatched_at, \
              verifying_started_at = excluded.verifying_started_at, \
              cancel_requested_at = excluded.cancel_requested_at, \
              started_at = excluded.started_at, ended_at = excluded.ended_at, \
              worktree_path = excluded.worktree_path, \
              worktree_branch = excluded.worktree_branch, \
              worktree_state = excluded.worktree_state, \
              worktree_base = excluded.worktree_base, \
              next_due_at = excluded.next_due_at, \
              wait_reason = excluded.wait_reason, \
              retry_class = excluded.retry_class, session_ref = excluded.session_ref, \
              context_mode = excluded.context_mode, fork_of = excluded.fork_of, \
              checkpoint_ref = excluded.checkpoint_ref, \
              lease_heartbeat_at = excluded.lease_heartbeat_at, \
              attempt_overrun = excluded.attempt_overrun, \
              last_event_seq = excluded.last_event_seq",
            &sql_params![
                node.id,
                node.orchestration_id,
                node.key,
                node.title,
                node.role.as_str(),
                node.agent_id,
                node.agent_ref,
                node.agent_snapshot.as_ref().map(json_text).transpose()?,
                node.match_reason,
                node.prompt,
                json_text(&node.depends_on)?,
                json_text(&node.write_scope)?,
                json_text(&node.acceptance)?,
                node.status.as_str(),
                node.attempt as i64,
                node.max_attempts as i64,
                node.run_id,
                node.command_id,
                node.control_command_id,
                node.lease.as_ref().map(json_text).transpose()?,
                node.pre_snapshot.as_ref().map(json_text).transpose()?,
                node.task_row_created as i64,
                node.retryable as i64,
                node.failure_reason.map(|reason| reason.as_str()),
                node.dispatched_at,
                node.verifying_started_at,
                node.cancel_requested_at,
                node.started_at,
                node.ended_at,
                node.worktree_path,
                node.worktree_branch,
                node.worktree_state.map(|state| state.as_str()),
                node.worktree_base,
                node.next_due_at,
                node.wait_reason.map(|reason| reason.as_str()),
                node.retry_class.map(|class| class.as_str()),
                node.session_ref,
                node.context_mode.map(|mode| mode.as_str()),
                node.fork_of,
                node.checkpoint_ref,
                node.lease_heartbeat_at,
                node.attempt_overrun as i64,
                node.last_event_seq,
            ],
        )
        .map_err(|e| format!("insert orchestration node failed: {}", e.message))?;
        Ok(())
    }

    impl OrchStore for WasmHost {
        fn ensure_schema(&self) -> Result<(), String> {
            // Indexes must wait for column migration because CREATE TABLE IF NOT EXISTS leaves existing tables unchanged.
            for statement in SCHEMA
                .iter()
                .filter(|statement| !statement.contains(" INDEX "))
            {
                self.plugin_db_execute(statement)
                    .map_err(|e| format!("orchestration schema init failed: {}", e.message))?;
            }
            ensure_columns(self, "orchestrations", ORCHESTRATION_COLUMN_MIGRATIONS)?;
            ensure_columns(self, "orchestration_nodes", NODE_COLUMN_MIGRATIONS)?;
            ensure_columns(self, "orchestration_events", EVENT_COLUMN_MIGRATIONS)?;
            for statement in SCHEMA
                .iter()
                .filter(|statement| statement.contains(" INDEX "))
            {
                self.plugin_db_execute(statement)
                    .map_err(|e| format!("orchestration schema init failed: {}", e.message))?;
            }
            self.plugin_db_execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_orchestration_transition \
                 ON orchestration_events(orchestration_id, transition_key) \
                 WHERE transition_key IS NOT NULL",
            )
            .map_err(|e| format!("orchestration transition index failed: {}", e.message))?;
            Ok(())
        }

        fn list(&self, project_id: Option<&str>) -> Result<Vec<OrchestrationRecord>, String> {
            let rows = match project_id {
                Some(project_id) => self.plugin_db_query_params(
                    "SELECT * FROM orchestrations WHERE project_id = ?1",
                    &sql_params![project_id],
                ),
                None => self.plugin_db_query("SELECT * FROM orchestrations"),
            }
            .map_err(|e| format!("query orchestrations failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_orchestration).collect()
        }

        fn get(&self, id: &str) -> Result<Option<OrchestrationRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestrations WHERE id = ?1",
                    &sql_params![id],
                )
                .map_err(|e| format!("query orchestration failed: {}", e.message))?;
            parse_rows(rows)?
                .first()
                .map(row_to_orchestration)
                .transpose()
        }

        fn delete(&self, orchestration_id: &str) -> Result<(), String> {
            // 派生表都以 orchestration_id 归属；逐表删除（宿主 DB 端口是单语句版）。
            // 删编排主行放最后：中途失败时编排仍在，可重试删除而不是留下孤儿节点。
            const DERIVED_TABLES: &[&str] = &[
                "orchestration_leases",
                "orchestration_limits_audit",
                "orchestration_decision_log",
                "orchestration_gate_audit",
                "orchestration_gates",
                "orchestration_command_receipts",
                "orchestration_due",
                "orchestration_evidence",
                "orchestration_events",
                "orchestration_nodes",
            ];
            for table in DERIVED_TABLES {
                self.plugin_db_execute_params(
                    &format!("DELETE FROM {table} WHERE orchestration_id = ?1"),
                    &sql_params![orchestration_id],
                )
                .map_err(|e| format!("delete {table} failed: {}", e.message))?;
            }
            self.plugin_db_execute_params(
                "DELETE FROM orchestrations WHERE id = ?1",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("delete orchestration failed: {}", e.message))?;
            Ok(())
        }

        fn put(&self, record: &OrchestrationRecord) -> Result<(), String> {
            self.plugin_db_execute_params(
                "INSERT INTO orchestrations \
                 (id, project_id, title, goal, mode, require_approval, \
                  orchestrator_agent_id, status, plan_json, plan_rev, plan_error_json, \
                  planner_output, max_parallel, budget_json, planner_run_id, planner_agent_id, \
                  planner_agent_json, planner_command_id, planner_control_command_id, \
                  planner_dispatched_at, planner_task_row_created, approved_at, \
                  approved_plan_rev, failure_reason, created_at, updated_at, started_at, \
                  ended_at, base_commit, worktree_max_count, worktree_max_bytes, gate_policy, \
                  gate_policy_confirmed_at, context_mode, fork_sessions_limit, \
                  fork_sessions_used, priority, weight, dispatches_used, realtime_degraded, \
                  limits_json) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, \
                         ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, \
                         ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37, ?38, ?39, ?40, ?41) \
                 ON CONFLICT(id) DO UPDATE SET \
                  project_id = excluded.project_id, title = excluded.title, \
                  goal = excluded.goal, mode = excluded.mode, \
                  require_approval = excluded.require_approval, \
                  orchestrator_agent_id = excluded.orchestrator_agent_id, \
                  status = excluded.status, \
                  plan_json = excluded.plan_json, plan_rev = excluded.plan_rev, \
                  plan_error_json = excluded.plan_error_json, \
                  planner_output = excluded.planner_output, \
                  max_parallel = excluded.max_parallel, budget_json = excluded.budget_json, \
                  planner_run_id = excluded.planner_run_id, \
                  planner_agent_id = excluded.planner_agent_id, \
                  planner_agent_json = excluded.planner_agent_json, \
                  planner_command_id = excluded.planner_command_id, \
                  planner_control_command_id = excluded.planner_control_command_id, \
                  planner_dispatched_at = excluded.planner_dispatched_at, \
                  planner_task_row_created = excluded.planner_task_row_created, \
                  approved_at = excluded.approved_at, \
                  approved_plan_rev = excluded.approved_plan_rev, \
                  failure_reason = excluded.failure_reason, updated_at = excluded.updated_at, \
                  started_at = excluded.started_at, ended_at = excluded.ended_at, \
                  base_commit = excluded.base_commit, \
                  worktree_max_count = excluded.worktree_max_count, \
                  worktree_max_bytes = excluded.worktree_max_bytes, \
                  gate_policy = excluded.gate_policy, \
                  gate_policy_confirmed_at = excluded.gate_policy_confirmed_at, \
                  context_mode = excluded.context_mode, \
                  fork_sessions_limit = excluded.fork_sessions_limit, \
                  fork_sessions_used = excluded.fork_sessions_used, \
                  priority = excluded.priority, weight = excluded.weight, \
                  dispatches_used = excluded.dispatches_used, \
                  realtime_degraded = excluded.realtime_degraded, \
                  limits_json = excluded.limits_json",
                &sql_params![
                    record.id,
                    record.project_id,
                    record.title,
                    record.goal,
                    record.mode.as_str(),
                    record.require_approval as i64,
                    record.orchestrator_agent_id,
                    record.status.as_str(),
                    record.plan.as_ref().map(json_text).transpose()?,
                    record.plan_rev,
                    record.plan_error.as_ref().map(json_text).transpose()?,
                    record.planner_output,
                    record.max_parallel as i64,
                    json_text(&record.budget)?,
                    record.planner_run_id,
                    record.planner_agent_id,
                    record.planner_agent.as_ref().map(json_text).transpose()?,
                    record.planner_command_id,
                    record.planner_control_command_id,
                    record.planner_dispatched_at,
                    record.planner_task_row_created as i64,
                    record.approved_at,
                    record.approved_plan_rev,
                    record.failure_reason.map(|reason| reason.as_str()),
                    record.created_at,
                    record.updated_at,
                    record.started_at,
                    record.ended_at,
                    record.base_commit,
                    record.worktree_max_count as i64,
                    record.worktree_max_bytes as i64,
                    record.gate_policy.as_str(),
                    record.gate_policy_confirmed_at,
                    record.context_mode.as_str(),
                    record.fork_sessions_limit as i64,
                    record.fork_sessions_used as i64,
                    record.priority as i64,
                    record.weight as i64,
                    record.dispatches_used as i64,
                    record.realtime_degraded as i64,
                    record.limits.as_ref().map(json_text).transpose()?,
                ],
            )
            .map_err(|e| format!("upsert orchestration failed: {}", e.message))?;
            Ok(())
        }

        fn nodes(&self, orchestration_id: &str) -> Result<Vec<NodeRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_nodes WHERE orchestration_id = ?1 \
                     ORDER BY rowid ASC",
                    &sql_params![orchestration_id],
                )
                .map_err(|e| format!("query orchestration nodes failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_node).collect()
        }

        fn get_node(
            &self,
            orchestration_id: &str,
            node_key: &str,
        ) -> Result<Option<NodeRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_nodes \
                     WHERE orchestration_id = ?1 AND node_key = ?2",
                    &sql_params![orchestration_id, node_key],
                )
                .map_err(|e| format!("query orchestration node failed: {}", e.message))?;
            parse_rows(rows)?.first().map(row_to_node).transpose()
        }

        fn put_node(&self, node: &NodeRecord) -> Result<(), String> {
            insert_node(self, node)
        }

        fn replace_nodes(
            &self,
            orchestration_id: &str,
            nodes: &[NodeRecord],
        ) -> Result<(), String> {
            self.plugin_db_execute_params(
                "DELETE FROM orchestration_nodes WHERE orchestration_id = ?1",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("delete orchestration nodes failed: {}", e.message))?;
            for node in nodes {
                insert_node(self, node)?;
            }
            Ok(())
        }

        fn append_event(&self, orchestration_id: &str, event: EventDraft) -> Result<i64, String> {
            let seq = next_event_seq(self, orchestration_id)?;
            self.plugin_db_execute_params(
                "INSERT INTO orchestration_events \
                 (orchestration_id, seq, kind, node_key, attempt, payload_json, at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                &sql_params![
                    orchestration_id,
                    seq,
                    event.kind.as_str(),
                    event.node_key,
                    event.attempt.map(|attempt| attempt as i64),
                    json_text(&event.payload)?,
                    event.at,
                ],
            )
            .map_err(|e| format!("append orchestration event failed: {}", e.message))?;
            Ok(seq)
        }

        fn append_transition_event(
            &self,
            orchestration_id: &str,
            kind: EventKind,
            node_key: Option<&str>,
            attempt: Option<u8>,
            transition_key: &str,
            payload: serde_json::Value,
            at: &str,
        ) -> Result<i64, String> {
            let seq = next_event_seq(self, orchestration_id)?;
            let affected = self
                .plugin_db_execute_params(
                    "INSERT OR IGNORE INTO orchestration_events \
                     (orchestration_id, seq, kind, node_key, attempt, payload_json, at, \
                      transition_key) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    &sql_params![
                        orchestration_id,
                        seq,
                        kind.as_str(),
                        node_key,
                        attempt.map(|attempt| attempt as i64),
                        json_text(&payload)?,
                        at,
                        transition_key,
                    ],
                )
                .map_err(|e| format!("append transition event failed: {}", e.message))?;
            if affected > 0 {
                return Ok(seq);
            }
            let rows = self
                .plugin_db_query_params(
                    "SELECT seq FROM orchestration_events \
                     WHERE orchestration_id = ?1 AND transition_key = ?2",
                    &sql_params![orchestration_id, transition_key],
                )
                .map_err(|e| format!("read transition event seq failed: {}", e.message))?;
            parse_rows(rows)?
                .first()
                .and_then(|row| row.get("seq").and_then(Value::as_i64))
                .ok_or_else(|| {
                    format!("transition event `{transition_key}` missing after conflict")
                })
        }

        fn claim_dispatch(
            &self,
            orchestration_id: &str,
            node_key: &str,
            attempt: u8,
            payload: serde_json::Value,
            at: &str,
        ) -> Result<Option<ClaimOutcome>, String> {
            let seq = next_event_seq(self, orchestration_id)?;
            let result = self.plugin_db_execute_params(
                "INSERT INTO orchestration_events \
                 (orchestration_id, seq, kind, node_key, attempt, payload_json, at) \
                 SELECT ?1, ?2, 'dispatched', ?3, ?4, ?5, ?6 \
                 WHERE NOT EXISTS ( \
                   SELECT 1 FROM orchestration_events \
                   WHERE orchestration_id = ?1 AND kind = 'dispatched' \
                     AND node_key = ?3 AND attempt = ?4)",
                &sql_params![
                    orchestration_id,
                    seq,
                    node_key,
                    attempt as i64,
                    json_text(&payload)?,
                    at,
                ],
            );
            match result {
                Ok(affected) if affected > 0 => {
                    self.plugin_db_execute_params(
                        "UPDATE orchestrations SET dispatches_used = dispatches_used + 1 \
                         WHERE id = ?1",
                        &sql_params![orchestration_id],
                    )
                    .map_err(|e| {
                        format!("bump orchestration dispatches failed: {}", e.message)
                    })?;
                    let used = self
                        .plugin_db_query_params(
                            "SELECT dispatches_used FROM orchestrations WHERE id = ?1",
                            &sql_params![orchestration_id],
                        )
                        .ok()
                        .flatten()
                        .and_then(|value| {
                            value
                                .as_array()
                                .and_then(|rows| rows.first().cloned())
                        })
                        .and_then(|row| {
                            row.get("dispatches_used")
                                .and_then(|value| value.as_u64())
                        })
                        .unwrap_or(0) as u32;
                    Ok(Some(ClaimOutcome {
                        seq,
                        dispatches_used: used,
                    }))
                }
                Ok(_) => Ok(None),
                Err(error) => {
                    // 唯一索引兜底：并发/重放撞上约束时按“已占用”处理
                    let occupied = self
                        .plugin_db_query_params(
                            "SELECT seq FROM orchestration_events \
                             WHERE orchestration_id = ?1 AND kind = 'dispatched' \
                               AND node_key = ?2 AND attempt = ?3",
                            &sql_params![orchestration_id, node_key, attempt as i64],
                        )
                        .ok()
                        .flatten()
                        .and_then(|value| value.as_array().map(|rows| !rows.is_empty()))
                        .unwrap_or(false);
                    if occupied {
                        Ok(None)
                    } else {
                        Err(format!(
                            "claim orchestration dispatch failed: {}",
                            error.message
                        ))
                    }
                }
            }
        }

        fn grant_attempt_overrun(
            &self,
            orchestration_id: &str,
            node_key: &str,
        ) -> Result<bool, String> {
            let affected = self
                .plugin_db_execute_params(
                    "UPDATE orchestration_nodes SET attempt_overrun = 1 \
                     WHERE orchestration_id = ?1 AND node_key = ?2 AND attempt_overrun = 0",
                    &sql_params![orchestration_id, node_key],
                )
                .map_err(|e| format!("grant attempt overrun failed: {}", e.message))?;
            Ok(affected > 0)
        }

        fn events(
            &self,
            orchestration_id: &str,
            after_seq: i64,
            limit: usize,
        ) -> Result<Vec<EventRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_events \
                     WHERE orchestration_id = ?1 AND seq > ?2 ORDER BY seq ASC LIMIT ?3",
                    &sql_params![orchestration_id, after_seq, limit as i64],
                )
                .map_err(|e| format!("query orchestration events failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_event).collect()
        }

        fn append_evidence(&self, evidence: &EvidenceRecord) -> Result<(), String> {
            self.plugin_db_execute_params(
                "INSERT OR REPLACE INTO orchestration_evidence \
                 (id, orchestration_id, node_key, attempt, kind, payload_json, at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                &sql_params![
                    evidence.id,
                    evidence.orchestration_id,
                    evidence.node_key,
                    evidence.attempt as i64,
                    evidence.kind.as_str(),
                    json_text(&evidence.payload)?,
                    evidence.at,
                ],
            )
            .map_err(|e| format!("append orchestration evidence failed: {}", e.message))?;
            Ok(())
        }

        fn evidence(&self, orchestration_id: &str) -> Result<Vec<EvidenceRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_evidence WHERE orchestration_id = ?1 \
                     ORDER BY rowid ASC",
                    &sql_params![orchestration_id],
                )
                .map_err(|e| format!("query orchestration evidence failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_evidence).collect()
        }

        fn reset_execution_plane(&self, orchestration_id: &str) -> Result<(), String> {
            self.plugin_db_execute_params(
                "UPDATE orchestration_gates SET status = 'cancelled' \
                 WHERE orchestration_id = ?1 AND status IN ('open', 'expired')",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("reset orchestration gates failed: {}", e.message))?;
            self.plugin_db_execute_params(
                "UPDATE orchestrations SET dispatches_used = 0 WHERE id = ?1",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("reset orchestration dispatches failed: {}", e.message))?;
            self.plugin_db_execute_params(
                "DELETE FROM orchestration_due WHERE orchestration_id = ?1",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("reset orchestration due failed: {}", e.message))?;
            self.plugin_db_execute_params(
                "DELETE FROM orchestration_leases WHERE orchestration_id = ?1",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("reset orchestration leases failed: {}", e.message))?;
            self.plugin_db_execute_params(
                "DELETE FROM orchestration_evidence WHERE orchestration_id = ?1",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("reset orchestration evidence failed: {}", e.message))?;
            self.plugin_db_execute_params(
                "DELETE FROM orchestration_events \
                 WHERE orchestration_id = ?1 \
                   AND (kind = 'dispatched' OR transition_key IS NOT NULL)",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("reset orchestration dispatch markers failed: {}", e.message))?;
            Ok(())
        }

        fn last_event_seq(&self, orchestration_id: &str) -> Result<i64, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT COALESCE(MAX(seq), 0) AS seq FROM orchestration_events \
                     WHERE orchestration_id = ?1",
                    &sql_params![orchestration_id],
                )
                .map_err(|e| format!("query orchestration event seq failed: {}", e.message))?;
            parse_rows(rows)?
                .first()
                .and_then(|row| row.get("seq").and_then(|value| value.as_i64()))
                .ok_or_else(|| "orchestration event seq query returned no row".to_string())
        }

        fn upsert_due(&self, due: &DueRecord) -> Result<(), String> {
            self.plugin_db_execute_params(
                "INSERT INTO orchestration_due \
                 (orchestration_id, next_wake_at, wake_reasons, updated_at) \
                 VALUES (?1, ?2, ?3, ?4) \
                 ON CONFLICT(orchestration_id) DO UPDATE SET \
                  next_wake_at = excluded.next_wake_at, \
                  wake_reasons = excluded.wake_reasons, \
                  updated_at = excluded.updated_at",
                &sql_params![
                    due.orchestration_id,
                    due.next_wake_at,
                    json_text(&due.wake_reasons)?,
                    due.updated_at,
                ],
            )
            .map_err(|e| format!("upsert orchestration due failed: {}", e.message))?;
            Ok(())
        }

        fn get_due(&self, orchestration_id: &str) -> Result<Option<DueRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_due WHERE orchestration_id = ?1",
                    &sql_params![orchestration_id],
                )
                .map_err(|e| format!("query orchestration due failed: {}", e.message))?;
            parse_rows(rows)?.first().map(row_to_due).transpose()
        }

        fn list_due(&self, now_ms: i64, limit: usize) -> Result<Vec<DueRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_due WHERE next_wake_at <= ?1 \
                     ORDER BY next_wake_at ASC LIMIT ?2",
                    &sql_params![now_ms, limit as i64],
                )
                .map_err(|e| format!("query orchestration due list failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_due).collect()
        }

        fn delete_due(&self, orchestration_id: &str) -> Result<(), String> {
            self.plugin_db_execute_params(
                "DELETE FROM orchestration_due WHERE orchestration_id = ?1",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("delete orchestration due failed: {}", e.message))?;
            Ok(())
        }

        fn insert_receipt(&self, receipt: &CommandReceipt) -> Result<bool, String> {
            let affected = self
                .plugin_db_execute_params(
                    "INSERT OR IGNORE INTO orchestration_command_receipts \
                     (command_id, orchestration_id, kind, request_digest, status, result_json, \
                      error_code, at, finished_at) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    &sql_params![
                        receipt.command_id,
                        receipt.orchestration_id,
                        receipt.kind,
                        receipt.request_digest,
                        receipt.status,
                        receipt.result.as_ref().map(json_text).transpose()?,
                        receipt.error_code,
                        receipt.at,
                        receipt.finished_at,
                    ],
                )
                .map_err(|e| format!("insert command receipt failed: {}", e.message))?;
            Ok(affected > 0)
        }

        fn get_receipt(&self, command_id: &str) -> Result<Option<CommandReceipt>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_command_receipts WHERE command_id = ?1",
                    &sql_params![command_id],
                )
                .map_err(|e| format!("query command receipt failed: {}", e.message))?;
            parse_rows(rows)?.first().map(row_to_receipt).transpose()
        }

        fn finish_receipt(
            &self,
            command_id: &str,
            status: &str,
            result: Option<&serde_json::Value>,
            error_code: Option<&str>,
            finished_at: &str,
        ) -> Result<(), String> {
            self.plugin_db_execute_params(
                "UPDATE orchestration_command_receipts SET \
                 status = ?2, result_json = ?3, error_code = ?4, finished_at = ?5 \
                 WHERE command_id = ?1",
                &sql_params![
                    command_id,
                    status,
                    result.map(json_text).transpose()?,
                    error_code,
                    finished_at,
                ],
            )
            .map_err(|e| format!("finish command receipt failed: {}", e.message))?;
            Ok(())
        }

        fn open_gate(&self, gate: &GateRecord) -> Result<bool, String> {
            let affected = self
                .plugin_db_execute_params(
                    "INSERT INTO orchestration_gates \
                     (id, orchestration_id, node_key, attempt, kind, questions_json, status, \
                      deadline_at, decision_json, decided_by, created_at, decided_at, \
                      reply_command_id, reply_state, reply_error, answer_digest) \
                     SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'open', ?7, NULL, NULL, ?8, NULL, \
                            NULL, NULL, NULL, NULL \
                     WHERE NOT EXISTS ( \
                       SELECT 1 FROM orchestration_gates \
                       WHERE orchestration_id = ?2 AND node_key = ?3 AND attempt = ?4 \
                         AND status = 'open')",
                    &sql_params![
                        gate.id,
                        gate.orchestration_id,
                        gate.node_key,
                        gate.attempt as i64,
                        gate.kind,
                        json_text(&gate.questions)?,
                        gate.deadline_at,
                        gate.created_at,
                    ],
                )
                .map_err(|e| format!("open orchestration gate failed: {}", e.message))?;
            Ok(affected > 0)
        }

        fn get_gate(&self, gate_id: &str) -> Result<Option<GateRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_gates WHERE id = ?1",
                    &sql_params![gate_id],
                )
                .map_err(|e| format!("query orchestration gate failed: {}", e.message))?;
            parse_rows(rows)?.first().map(row_to_gate).transpose()
        }

        fn open_gates(&self, orchestration_id: &str) -> Result<Vec<GateRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_gates \
                     WHERE orchestration_id = ?1 AND status IN ('open', 'expired') \
                     ORDER BY deadline_at ASC",
                    &sql_params![orchestration_id],
                )
                .map_err(|e| format!("query open gates failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_gate).collect()
        }

        fn inbox_gates(&self, limit: usize) -> Result<Vec<GateRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_gates \
                     WHERE status IN ('open', 'expired') \
                     ORDER BY (status = 'open') DESC, deadline_at ASC LIMIT ?1",
                    &sql_params![limit as i64],
                )
                .map_err(|e| format!("query gate inbox failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_gate).collect()
        }

        fn answer_gate(
            &self,
            gate_id: &str,
            decision: &serde_json::Value,
            decided_by: &str,
            answer_digest: &str,
            at: &str,
        ) -> Result<bool, String> {
            let affected = self
                .plugin_db_execute_params(
                    "UPDATE orchestration_gates SET status = 'answered', \
                     decision_json = ?2, decided_by = ?3, answer_digest = ?4, decided_at = ?5 \
                     WHERE id = ?1 AND status IN ('open', 'expired') AND answer_digest IS NULL",
                    &sql_params![
                        gate_id,
                        json_text(decision)?,
                        decided_by,
                        answer_digest,
                        at,
                    ],
                )
                .map_err(|e| format!("answer orchestration gate failed: {}", e.message))?;
            Ok(affected > 0)
        }

        fn set_gate_reply(
            &self,
            gate_id: &str,
            command_id: Option<i64>,
            state: &str,
            error: Option<&str>,
        ) -> Result<(), String> {
            self.plugin_db_execute_params(
                "UPDATE orchestration_gates SET reply_command_id = ?2, reply_state = ?3, \
                 reply_error = ?4 WHERE id = ?1",
                &sql_params![gate_id, command_id, state, error],
            )
            .map_err(|e| format!("update gate reply state failed: {}", e.message))?;
            Ok(())
        }

        fn expire_gate(&self, gate_id: &str, at: &str) -> Result<bool, String> {
            let affected = self
                .plugin_db_execute_params(
                    "UPDATE orchestration_gates SET status = 'expired', decided_at = ?2 \
                     WHERE id = ?1 AND status = 'open'",
                    &sql_params![gate_id, at],
                )
                .map_err(|e| format!("expire orchestration gate failed: {}", e.message))?;
            Ok(affected > 0)
        }

        fn cancel_gate(&self, gate_id: &str, at: &str) -> Result<bool, String> {
            let affected = self
                .plugin_db_execute_params(
                    "UPDATE orchestration_gates SET status = 'cancelled', decided_at = ?2 \
                     WHERE id = ?1 AND status IN ('open', 'expired')",
                    &sql_params![gate_id, at],
                )
                .map_err(|e| format!("cancel orchestration gate failed: {}", e.message))?;
            Ok(affected > 0)
        }

        fn cancel_open_gates(&self, orchestration_id: &str, at: &str) -> Result<(), String> {
            self.plugin_db_execute_params(
                "UPDATE orchestration_gates SET status = 'cancelled', decided_at = ?2 \
                 WHERE orchestration_id = ?1 AND status IN ('open', 'expired')",
                &sql_params![orchestration_id, at],
            )
            .map_err(|e| format!("cancel open gates failed: {}", e.message))?;
            Ok(())
        }

        fn insert_gate_audit(&self, audit: &GateAuditRecord) -> Result<(), String> {
            self.plugin_db_execute_params(
                "INSERT OR IGNORE INTO orchestration_gate_audit \
                 (id, gate_id, orchestration_id, node_key, attempt, kind, tool_name, \
                  request_digest, decision, policy, at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                &sql_params![
                    audit.id,
                    audit.gate_id,
                    audit.orchestration_id,
                    audit.node_key,
                    audit.attempt as i64,
                    audit.kind,
                    audit.tool_name,
                    audit.request_digest,
                    audit.decision,
                    audit.policy,
                    audit.at,
                ],
            )
            .map_err(|e| format!("insert gate audit failed: {}", e.message))?;
            Ok(())
        }

        fn gate_audit(&self, orchestration_id: &str) -> Result<Vec<GateAuditRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_gate_audit WHERE orchestration_id = ?1 \
                     ORDER BY rowid ASC",
                    &sql_params![orchestration_id],
                )
                .map_err(|e| format!("query gate audit failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_gate_audit).collect()
        }

        fn append_decision(&self, decision: &DecisionLogRecord) -> Result<(), String> {
            self.plugin_db_execute_params(
                "INSERT INTO orchestration_decision_log \
                 (orchestration_id, at, trigger, input_digest, action, reason, node_key) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                &sql_params![
                    decision.orchestration_id,
                    decision.at,
                    decision.trigger,
                    decision.input_digest,
                    decision.action,
                    decision.reason,
                    decision.node_key,
                ],
            )
            .map_err(|e| format!("append decision log failed: {}", e.message))?;
            Ok(())
        }

        fn decision_log(
            &self,
            orchestration_id: &str,
            limit: usize,
        ) -> Result<Vec<DecisionLogRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_decision_log WHERE orchestration_id = ?1 \
                     ORDER BY id DESC LIMIT ?2",
                    &sql_params![orchestration_id, limit as i64],
                )
                .map_err(|e| format!("query decision log failed: {}", e.message))?;
            let mut parsed = parse_rows(rows)?
                .iter()
                .map(row_to_decision_log)
                .collect::<Result<Vec<_>, String>>()?;
            parsed.reverse();
            Ok(parsed)
        }

        fn append_limits_audit(&self, audit: &LimitsAuditRecord) -> Result<(), String> {
            self.plugin_db_execute_params(
                "INSERT INTO orchestration_limits_audit \
                 (orchestration_id, at, dimension, scope, node_key, old_value, new_value, source) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                &sql_params![
                    audit.orchestration_id,
                    audit.at,
                    audit.dimension,
                    audit.scope,
                    audit.node_key,
                    audit.old_value,
                    audit.new_value,
                    audit.source,
                ],
            )
            .map_err(|e| format!("append limits audit failed: {}", e.message))?;
            Ok(())
        }

        fn limits_audit(&self, orchestration_id: &str) -> Result<Vec<LimitsAuditRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_limits_audit WHERE orchestration_id = ?1 \
                     ORDER BY id ASC",
                    &sql_params![orchestration_id],
                )
                .map_err(|e| format!("query limits audit failed: {}", e.message))?;
            parse_rows(rows)?
                .iter()
                .map(row_to_limits_audit)
                .collect()
        }

        fn upsert_lease(&self, lease: &LeaseRecord) -> Result<(), String> {
            self.plugin_db_execute_params(
                "INSERT INTO orchestration_leases \
                 (id, orchestration_id, node_key, scopes_json, holder_run_id, acquired_at, \
                  heartbeat_at, stale_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
                 ON CONFLICT(id) DO UPDATE SET \
                  scopes_json = excluded.scopes_json, \
                  holder_run_id = excluded.holder_run_id, \
                  heartbeat_at = excluded.heartbeat_at, \
                  stale_at = excluded.stale_at",
                &sql_params![
                    lease.id,
                    lease.orchestration_id,
                    lease.node_key,
                    json_text(&lease.scopes)?,
                    lease.holder_run_id,
                    lease.acquired_at,
                    lease.heartbeat_at,
                    lease.stale_at,
                ],
            )
            .map_err(|e| format!("upsert orchestration lease failed: {}", e.message))?;
            Ok(())
        }

        fn get_lease(&self, lease_id: &str) -> Result<Option<LeaseRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_leases WHERE id = ?1",
                    &sql_params![lease_id],
                )
                .map_err(|e| format!("query orchestration lease failed: {}", e.message))?;
            parse_rows(rows)?.first().map(row_to_lease).transpose()
        }

        fn stale_leases(&self, now_ms: i64, limit: usize) -> Result<Vec<LeaseRecord>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT * FROM orchestration_leases WHERE stale_at <= ?1 \
                     ORDER BY stale_at ASC LIMIT ?2",
                    &sql_params![now_ms, limit as i64],
                )
                .map_err(|e| format!("query stale leases failed: {}", e.message))?;
            parse_rows(rows)?.iter().map(row_to_lease).collect()
        }

        fn delete_lease(&self, lease_id: &str) -> Result<(), String> {
            self.plugin_db_execute_params(
                "DELETE FROM orchestration_leases WHERE id = ?1",
                &sql_params![lease_id],
            )
            .map_err(|e| format!("delete orchestration lease failed: {}", e.message))?;
            Ok(())
        }

        fn find_node_by_run(&self, run_id: &str) -> Result<Option<(String, String, u8)>, String> {
            let rows = self
                .plugin_db_query_params(
                    "SELECT orchestration_id, node_key, attempt FROM orchestration_nodes \
                     WHERE run_id = ?1 LIMIT 1",
                    &sql_params![run_id],
                )
                .map_err(|e| format!("query orchestration node by run failed: {}", e.message))?;
            parse_rows(rows)?
                .first()
                .map(|row| {
                    Ok((
                        required_str(row, "orchestration_id")?,
                        required_str(row, "node_key")?,
                        required_u8(row, "attempt")?,
                    ))
                })
                .transpose()
        }
    }

    fn next_event_seq(host: &WasmHost, orchestration_id: &str) -> Result<i64, String> {
        let rows = host
            .plugin_db_query_params(
                "SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM orchestration_events \
                 WHERE orchestration_id = ?1",
                &sql_params![orchestration_id],
            )
            .map_err(|e| format!("query orchestration event seq failed: {}", e.message))?;
        parse_rows(rows)?
            .first()
            .and_then(|row| row.get("seq").and_then(|value| value.as_i64()))
            .ok_or_else(|| "orchestration event seq query returned no row".to_string())
    }
}

#[cfg(test)]
mod tests;
