//! 命令与 tick 状态机：事件落到投影、动作投影、派发 / 证据 / 取消的闭环。
//!
//! 本模块只依赖 [`OrchStore`] 与 [`RuntimePort`]；wasm 适配与命令路由在 `mod.rs`。

use std::collections::HashMap;

use serde_json::{json, Value};

use super::actions::{self, ActionFacts, NodeActionFacts};
use super::dispatch::{
    self, CancelOutcome, DispatchError, DispatchOutcome, DispatchPort, DispatchRequest,
};
use super::evidence::{
    self, AcceptanceEvidence, CommandResult, EvidencePort, EvidenceRequest, ReviewVerdict, Verdict,
    GIT_SNAPSHOT_TIMEOUT_SECS,
};
use super::handoff::{
    compose_work_order, redact_sensitive_paths, AcceptanceOutcome, BlockedBy, HandoffAudit,
    HandoffPayload, WorkOrder, UPSTREAM_LIMIT_MAX_BYTES,
};
use super::model::{
    Acceptance, AgentSnapshot, ContextMode, EventKind, GatePolicy, GateStatus, NodeStatus,
    OrchestrationStatus, Plan, PlanError, PlanErrorCode, PlanLimits, PlanMode, ReasonCode, Role,
    Scheduling, TaskStatus, WaitReason, WorktreeState, DEFAULT_MAX_ATTEMPTS,
};
use super::plan;
use super::recover::{self, RecoveryDecision, RecoveryNode, RecoverySnapshot, RunState};
use super::sched::{self, Decision, NodeFacts, TickSnapshot, WorktreeIsolation};
use super::store::{
    Budget, CommandReceipt, DecisionLogRecord, DueRecord, EventDraft, EvidenceKind, EvidenceRecord,
    GateAuditRecord, GateRecord, LeaseRecord, LimitsAuditRecord, NodeRecord, OrchStore,
    OrchestrationRecord,
};
use super::worktree::{self, WorktreeSpec};
use crate::agent_pool::model::AgentProfile;

/// 节点墙钟默认值；计划 / 运行期可覆盖。
pub(crate) const NODE_TIMEOUT_SECS: u64 = super::model::DEFAULT_NODE_TIMEOUT_SECS;
/// 桥接等待默认上限。
pub(crate) const BRIDGE_TIMEOUT_MS: i64 = super::model::DEFAULT_BRIDGE_TIMEOUT_SECS as i64 * 1000;
/// 默认编排墙钟。
pub(crate) const DEFAULT_MAX_WALL_SECS: u64 = super::model::DEFAULT_MAX_WALL_SECS;
/// planner 默认回退（无池成员时的显性错误文案；v2 不再默认 pi）
const PLANNER_ORCHESTRATOR_REQUIRED: &str =
    "orchestration requires an orchestrator agent from the pool";
/// planner run 墙钟
const PLANNER_TIMEOUT_SECS: u64 = 1800;
/// planner 原文保留上限
const PLANNER_OUTPUT_MAX_BYTES: usize = 16 * 1024;
/// 事件增量默认 / 上限
const EVENTS_LIMIT: usize = 500;
const EVENTS_MAX_LIMIT: usize = 1000;
/// agent 集成目录：工作树干净检查的排除项（§7.5）
const INTEGRATION_PREFIXES: [&str; 5] = [".pi/", ".opencode/", ".claude/", ".codex/", ".bedcode/"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ProjectInfo {
    pub name: String,
    pub working_dir: String,
}

/// 写集 lease 的过期窗口：90 s 无心跳即允许清扫。
const LEASE_TTL_MS: i64 = 90_000;
/// checkpoint 默认关闭：关闭时不写任何隐藏 ref。
pub(crate) const CHECKPOINT_ENABLED: bool = false;

/// 运行期生效上限：计划 / `set-limits` 覆盖默认常量后的唯一读取面。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct EffectiveLimits {
    pub wall_secs: u64,
    pub dispatches: u32,
    pub node_timeout_secs: u64,
    pub bridge_timeout_secs: u64,
    pub verify_window_secs: u64,
    pub backoff_ms: Vec<i64>,
    pub max_parallel: u8,
    pub fork_sessions: u32,
    pub gate_timeout_secs: u64,
}

pub(crate) fn effective_limits(record: &OrchestrationRecord) -> EffectiveLimits {
    let limits = record.limits.clone().unwrap_or_default();
    EffectiveLimits {
        wall_secs: record.budget.max_wall_seconds,
        dispatches: record.budget.max_dispatches,
        node_timeout_secs: limits
            .node_timeout_secs
            .unwrap_or(super::model::DEFAULT_NODE_TIMEOUT_SECS),
        bridge_timeout_secs: limits
            .bridge_timeout_secs
            .unwrap_or(super::model::DEFAULT_BRIDGE_TIMEOUT_SECS),
        verify_window_secs: limits
            .verify_window_secs
            .unwrap_or(super::model::DEFAULT_VERIFY_WINDOW_SECS),
        backoff_ms: limits
            .backoff_ms
            .unwrap_or_else(|| super::clock::RETRY_BACKOFF_MS.to_vec()),
        max_parallel: record.max_parallel,
        fork_sessions: record.fork_sessions_limit,
        gate_timeout_secs: limits
            .gate_timeout_secs
            .unwrap_or(super::model::DEFAULT_GATE_TIMEOUT_SECS),
    }
}

/// 编排运行时端口：项目 / 运行观察 + 派发 + 证据 + worktree。
pub(crate) trait RuntimePort:
    DispatchPort + EvidencePort + super::worktree::WorktreePort
{
    fn project(&self, project_id: &str) -> Result<Option<ProjectInfo>, String>;
    fn is_git_repo(&self, working_dir: &str) -> Result<bool, String>;
    /// 返回被 git 跟踪的文件（`git ls-files -- <path>`）；用于拒绝 `.bedcode` 入库。
    fn tracked_files(&self, working_dir: &str, path: &str) -> Result<Vec<String>, String>;
    fn task_status(&self, run_id: &str) -> Result<Option<TaskStatus>, String>;
    /// 任务注解槽里的原始 questions JSON；解析归 `gate` 纯逻辑。
    fn task_questions(&self, run_id: &str) -> Result<Option<Value>, String>;
    fn run_active(&self, run_id: &str) -> Result<bool, String>;
    fn run_state(&self, run_id: &str) -> Result<RunState, String>;
    fn agent_ready(&self, agent_id: &str) -> Result<bool, String>;
    /// Agent 池快照（校验 / planner roster 用；服务端权威，不读前端入参）
    fn agent_profiles(&self) -> Result<Vec<AgentProfile>, String>;
    /// 本插件当前还能接受的新派发数（`ptyQuota - 保留 2 - 活跃 run`）
    fn pty_slots(&self) -> Result<u8, String>;
    /// 项目主树当前 HEAD commit；启动时钉为编排 base。
    fn head_commit(&self, working_dir: &str) -> Result<String, String>;
}

#[derive(Debug, Clone)]
pub(crate) struct CreateInput {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub goal: String,
    pub mode: PlanMode,
    /// 自动模式必填：池里的编排 Agent
    pub orchestrator_agent_id: Option<String>,
    /// 自动计划完成后是否必须人工批准（默认 true）
    pub require_approval: bool,
    pub plan: Option<Plan>,
}

/// 任务创建：复用一条已有编排的计划（工作流模板），替换任务目标后执行。
///
/// 任务沿用模板的项目与模式，模板计划里的节点、依赖、写集与验收原样保留；
/// 只需要把「这是哪一个具体任务」写进计划标题 / 目标与节点工作单。
#[derive(Debug, Clone)]
pub(crate) struct CreateTaskInput {
    pub id: String,
    /// 工作流模板（已有编排 id）
    pub template_id: String,
    pub title: String,
    /// 任务输入：写入计划 goal，并替换节点 prompt 里的模板目标
    pub goal: String,
}

#[derive(Debug, Default)]
pub(crate) struct TickReport {
    pub ticked: usize,
    pub errors: Vec<(String, String)>,
}

fn fail(reason: ReasonCode, detail: impl std::fmt::Display) -> String {
    format!("{}: {}", reason.as_str(), detail)
}

fn receipt(record: &OrchestrationRecord) -> Value {
    json!({
        "id": record.id,
        "status": record.status.as_str(),
        "planError": record.plan_error,
    })
}

fn ms(timestamp: Option<&str>) -> Option<i64> {
    timestamp
        .and_then(crate::config::model::unix_from_rfc3339)
        .map(|seconds| seconds as i64 * 1000)
}

/// tick 的墙钟基准：解析失败必须显性失败，绝不能折成 0（会让所有超时 / 预算
/// 判断与取消宽限静默失效，M16）。
fn now_ms(now: &str) -> Result<i64, String> {
    ms(Some(now)).ok_or_else(|| {
        fail(
            ReasonCode::StatusUnknown,
            format!("invalid orchestration timestamp `{now}`"),
        )
    })
}

/// 派发预算：默认给每个节点留出 `DEFAULT_MAX_ATTEMPTS` 次派发额度，
/// 否则默认配置下自动重试永远会被预算拦下（与 R3-02 默认开启冲突）。
///
/// 计数独立于节点 attempt 总和；人工重试 / fork 同样消耗额度。
fn max_dispatches(plan: &Plan) -> u32 {
    (plan.nodes.len() as u32).saturating_mul(u32::from(DEFAULT_MAX_ATTEMPTS))
}

fn plan_error_is_empty(record: &OrchestrationRecord) -> bool {
    record.plan_error.as_ref().is_none_or(Vec::is_empty)
}

fn node_id(orchestration_id: &str, node_key: &str) -> String {
    format!("{orchestration_id}:{node_key}")
}

fn nodes_from_plan(orchestration_id: &str, plan: &Plan) -> Vec<NodeRecord> {
    plan.nodes
        .iter()
        .map(|node| NodeRecord {
            id: node_id(orchestration_id, &node.key),
            orchestration_id: orchestration_id.to_string(),
            key: node.key.clone(),
            title: node.title.clone(),
            role: node.role,
            agent_id: node
                .agent
                .as_ref()
                .map(|agent| agent.cli.clone())
                .unwrap_or_default(),
            agent_ref: node.agent_ref.clone(),
            agent_snapshot: node.agent.clone(),
            match_reason: node.match_reason.clone(),
            prompt: node.prompt.clone(),
            depends_on: node.depends_on.clone(),
            // 写集在投影里统一归一口径（校验器只校验归一化结果，不改计划原文）；
            // 少这一步，带尾斜杠的写集会同时破坏租约重叠判断与越界归属。
            write_scope: node
                .write_scope
                .iter()
                .map(|scope| plan::normalize_scope(scope).unwrap_or_else(|_| scope.clone()))
                .collect(),
            acceptance: node.acceptance.clone(),
            status: NodeStatus::Pending,
            attempt: 0,
            max_attempts: node.max_attempts,
            run_id: None,
            command_id: None,
            control_command_id: None,
            lease: None,
            pre_snapshot: None,
            task_row_created: false,
            retryable: true,
            failure_reason: None,
            dispatched_at: None,
            verifying_started_at: None,
            cancel_requested_at: None,
            started_at: None,
            ended_at: None,
            worktree_path: None,
            worktree_branch: None,
            worktree_state: None,
            worktree_base: None,
            next_due_at: None,
            wait_reason: None,
            retry_class: None,
            session_ref: None,
            context_mode: node.context_mode,
            fork_of: None,
            checkpoint_ref: None,
            lease_heartbeat_at: None,
            attempt_overrun: 0,
            last_event_seq: None,
        })
        .collect()
}

/// 计划落库 + 校验：先按当前池子绑定 `agentRef` → 快照，再做结构校验。
///
/// 绑定失败时仍保存计划（前端要能继续编辑 / 看错误），但节点投影清空——未解析
/// 的计划绝不进入可执行状态。
fn apply_plan(
    store: &impl OrchStore,
    record: &mut OrchestrationRecord,
    plan: Plan,
    mode: PlanMode,
    profiles: &[AgentProfile],
    now: &str,
) -> Result<Result<(), Vec<PlanError>>, String> {
    let mut plan = plan;
    let bind_errors = plan::bind_agents(&mut plan, profiles);
    record.max_parallel = plan.max_parallel;
    record.budget.max_dispatches = max_dispatches(&plan);
    if let Some(context_mode) = plan.context_mode {
        record.context_mode = context_mode;
    }
    if let Some(gate_policy) = plan.gate_policy {
        record.gate_policy = gate_policy;
    }
    record.limits = plan.limits.clone();
    if let Some(limits) = &plan.limits {
        if let Some(wall) = limits.wall_secs {
            record.budget.max_wall_seconds = wall;
        }
        if let Some(dispatches) = limits.dispatches {
            record.budget.max_dispatches = dispatches;
        }
        if let Some(parallel) = limits.max_parallel {
            record.max_parallel = parallel;
        }
        if let Some(fork_sessions) = limits.fork_sessions {
            record.fork_sessions_limit = fork_sessions;
        }
    }
    if let Some(scheduling) = &plan.scheduling {
        if let Some(priority) = scheduling.priority {
            record.priority = priority;
        }
        if let Some(weight) = scheduling.weight {
            record.weight = weight;
        }
    }
    let validation = if bind_errors.is_empty() {
        plan::validate(&plan, mode)
    } else {
        Err(bind_errors)
    };
    record.plan = Some(plan.clone());
    // 节点投影整组重建：旧 attempt 的证据与派发占位一并清除，否则复用节点键
    // 的新计划会撞上旧幂等占位、读到旧证据。
    store.reset_execution_plane(&record.id)?;
    append_event(
        store,
        &record.id,
        EventKind::Note,
        None,
        None,
        json!({ "reason": "execution-plane-reset" }),
        now,
    )?;
    match &validation {
        Ok(()) => {
            record.plan_error = None;
            record.status = OrchestrationStatus::AwaitingApproval;
            store.replace_nodes(&record.id, &nodes_from_plan(&record.id, &plan))?;
        }
        Err(errors) => {
            record.plan_error = Some(errors.clone());
            record.status = OrchestrationStatus::Draft;
            store.replace_nodes(&record.id, &[])?;
        }
    }
    Ok(validation)
}

fn append_event(
    store: &impl OrchStore,
    orchestration_id: &str,
    kind: EventKind,
    node_key: Option<&str>,
    attempt: Option<u8>,
    payload: Value,
    now: &str,
) -> Result<i64, String> {
    store.append_event(
        orchestration_id,
        EventDraft {
            kind,
            node_key: node_key.map(str::to_string),
            attempt,
            payload,
            at: now.to_string(),
        },
    )
}

mod admission;
mod commands;
mod events;
mod evidence_build;
mod execution;
mod planner;
mod queries;
mod recovery;
mod settings;
mod tick;
mod worktree_exec;
mod worktree_query;

pub(crate) use admission::*;
pub(crate) use commands::*;
pub(crate) use events::*;
pub(crate) use evidence_build::*;
pub(crate) use execution::*;
pub(crate) use planner::*;
pub(crate) use queries::*;
pub(crate) use recovery::*;
pub(crate) use settings::*;
pub(crate) use tick::*;
pub(crate) use worktree_exec::*;
pub(crate) use worktree_query::*;

#[cfg(test)]
mod tests;
