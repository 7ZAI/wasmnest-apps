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
    Acceptance, AgentSnapshot, ContextMode, EventKind, GatePolicy, NodeStatus, OrchestrationStatus,
    Plan, PlanError, PlanErrorCode, PlanMode, ReasonCode, Role, TaskStatus, WaitReason,
    WorktreeState, DEFAULT_MAX_ATTEMPTS,
};
use super::plan;
use super::recover::{self, RecoveryDecision, RecoveryNode, RecoverySnapshot, RunState};
use super::sched::{self, Decision, NodeFacts, TickSnapshot, WorktreeIsolation};
use super::store::{
    Budget, CommandReceipt, DueRecord, EventDraft, EvidenceKind, EvidenceRecord, NodeRecord,
    OrchStore, OrchestrationRecord,
};
use super::worktree::{self, WorktreeSpec};
use crate::agent_pool::model::AgentProfile;

/// 节点墙钟（§7.4 默认值；计划级覆盖留待后续版本）
pub(crate) const NODE_TIMEOUT_SECS: u64 = 1800;
/// 桥接等待上限（§6.3）
pub(crate) const BRIDGE_TIMEOUT_MS: i64 = 20_000;
/// 默认编排墙钟
pub(crate) const DEFAULT_MAX_WALL_SECS: u64 = 7200;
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

/// 编排运行时端口：项目 / 运行观察 + 派发 + 证据 + worktree。
pub(crate) trait RuntimePort: DispatchPort + EvidencePort + super::worktree::WorktreePort {
    fn project(&self, project_id: &str) -> Result<Option<ProjectInfo>, String>;
    fn is_git_repo(&self, working_dir: &str) -> Result<bool, String>;
    /// 返回被 git 跟踪的文件（`git ls-files -- <path>`）；用于拒绝 `.bedcode` 入库。
    fn tracked_files(&self, working_dir: &str, path: &str) -> Result<Vec<String>, String>;
    fn task_status(&self, run_id: &str) -> Result<Option<TaskStatus>, String>;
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
            context_mode: None,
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

// ==================== 命令 ====================

/// 解析编排 Agent：必须是池里启用的、声明可编排的、桥接可用的成员。
/// 自动模式缺省不可用（不再回退 pi）；手动模式可以不指定。
fn resolve_orchestrator(
    ports: &impl RuntimePort,
    id: Option<&str>,
    required: bool,
) -> Result<Option<AgentProfile>, String> {
    let id = id.map(str::trim).filter(|value| !value.is_empty());
    let Some(id) = id else {
        if required {
            return Err(fail(
                ReasonCode::AgentNotReady,
                PLANNER_ORCHESTRATOR_REQUIRED,
            ));
        }
        return Ok(None);
    };
    let profile = ports
        .agent_profiles()?
        .into_iter()
        .find(|profile| profile.id == id)
        .ok_or_else(|| {
            fail(
                ReasonCode::AgentUnsupported,
                format!("orchestrator `{id}` is not in the agent pool"),
            )
        })?;
    if !profile.enabled {
        return Err(fail(
            ReasonCode::AgentNotReady,
            format!("orchestrator `{}` is disabled", profile.name),
        ));
    }
    if !crate::run::bridge::supports_bridge(&profile.cli) {
        return Err(fail(
            ReasonCode::AgentUnsupported,
            format!(
                "orchestrator `{}` uses `{}`, which has no bridge",
                profile.name, profile.cli
            ),
        ));
    }
    if !ports.agent_ready(&profile.cli)? {
        return Err(fail(
            ReasonCode::AgentNotReady,
            format!("agent CLI `{}` is not installed", profile.cli),
        ));
    }
    Ok(Some(profile))
}

pub(crate) fn create(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    input: CreateInput,
    now: &str,
) -> Result<Value, String> {
    let title = input.title.trim();
    let goal = input.goal.trim();
    if title.is_empty() {
        return Err(fail(ReasonCode::PlanInvalid, "title must not be empty"));
    }
    if goal.is_empty() {
        return Err(fail(ReasonCode::PlanInvalid, "goal must not be empty"));
    }
    if ports.project(&input.project_id)?.is_none() {
        return Err(fail(
            ReasonCode::RunStartFailed,
            format!("project `{}` does not exist", input.project_id),
        ));
    }
    let orchestrator = resolve_orchestrator(
        ports,
        input.orchestrator_agent_id.as_deref(),
        input.mode == PlanMode::Auto,
    )?;

    let mut record = OrchestrationRecord {
        id: input.id,
        project_id: input.project_id,
        title: title.to_string(),
        goal: goal.to_string(),
        mode: input.mode,
        require_approval: input.require_approval,
        orchestrator_agent_id: orchestrator.as_ref().map(|profile| profile.id.clone()),
        status: OrchestrationStatus::Draft,
        plan: None,
        plan_rev: 1,
        plan_error: None,
        planner_output: None,
        max_parallel: 2,
        budget: Budget {
            max_wall_seconds: DEFAULT_MAX_WALL_SECS,
            max_dispatches: 0,
        },
        planner_run_id: None,
        planner_agent_id: None,
        planner_agent: None,
        planner_command_id: None,
        planner_control_command_id: None,
        planner_dispatched_at: None,
        planner_task_row_created: false,
        approved_at: None,
        approved_plan_rev: None,
        failure_reason: None,
        created_at: now.to_string(),
        updated_at: now.to_string(),
        started_at: None,
        ended_at: None,
        base_commit: None,
        worktree_max_count: 20,
        worktree_max_bytes: 2 * 1024 * 1024 * 1024,
        gate_policy: GatePolicy::Off,
        gate_policy_confirmed_at: None,
        context_mode: ContextMode::Fresh,
        fork_sessions_limit: 1,
        fork_sessions_used: 0,
        priority: 0,
        weight: 1,
        dispatches_used: 0,
        realtime_degraded: true,
    };
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Created,
        None,
        None,
        json!({}),
        now,
    )?;

    if let Some(plan) = input.plan {
        let mode = record.mode;
        let profiles = ports.agent_profiles()?;
        let validation = apply_plan(store, &mut record, plan, mode, &profiles, now)?;
        record.updated_at = now.to_string();
        store.put(&record)?;
        match validation {
            Ok(()) => append_event(
                store,
                &record.id,
                EventKind::PlanSaved,
                None,
                None,
                json!({ "planRev": record.plan_rev }),
                now,
            )?,
            Err(errors) => append_event(
                store,
                &record.id,
                EventKind::PlanInvalid,
                None,
                None,
                json!({ "planRev": record.plan_rev, "errors": errors }),
                now,
            )?,
        };
    }
    Ok(receipt(&record))
}

/// 自动计划：启动 planner run（Draft / AwaitingApproval → Planning）。
///
/// 计划产出由 tick 消费：task status completed → 取最后一条 assistant.text →
/// 解析 + 校验 → `awaiting_approval`（合法）或 `draft + plan_error`（不合法）。
/// 本命令只负责起 run / 建任务行 / 记录 planner 状态，不等待模型输出。
pub(crate) fn start_planning(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    agent_profile_id: Option<&str>,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if record.mode != PlanMode::Auto {
        return Err(fail(
            ReasonCode::PlanInvalid,
            "orchestration is manual; auto planning is not available",
        ));
    }
    if !matches!(
        record.status,
        OrchestrationStatus::Draft
            | OrchestrationStatus::AwaitingApproval
            | OrchestrationStatus::Paused
    ) {
        return Err(fail(
            ReasonCode::PlanInvalid,
            format!("orchestration is {}", record.status.as_str()),
        ));
    }
    if let Some(profile_id) = agent_profile_id
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        record.orchestrator_agent_id = Some(profile_id.to_string());
    }
    let orchestrator = resolve_orchestrator(ports, record.orchestrator_agent_id.as_deref(), true)?
        .ok_or_else(|| fail(ReasonCode::AgentNotReady, PLANNER_ORCHESTRATOR_REQUIRED))?;
    let agent = orchestrator.cli.clone();
    if ports.project(&record.project_id)?.is_none() {
        return Err(fail(ReasonCode::RunStartFailed, "project does not exist"));
    }
    let profiles = ports.agent_profiles()?;

    let run_id = ports
        .start_run(&record.project_id, &agent)
        .map_err(|error| fail(ReasonCode::RunStartFailed, error))?;
    let prompt = planner_prompt(&record, &profiles);
    if let Err(error) = ports.create_task_row(&run_id, &prompt, &agent, "orchestration-planner") {
        let _ = ports.close(&run_id);
        return Err(fail(ReasonCode::StatusUnknown, error));
    }

    record.status = OrchestrationStatus::Planning;
    record.plan_rev += 1;
    record.approved_at = None;
    record.approved_plan_rev = None;
    record.plan_error = None;
    record.planner_output = None;
    record.failure_reason = None;
    record.planner_run_id = Some(run_id.clone());
    record.planner_agent_id = Some(agent.clone());
    record.planner_agent = Some(orchestrator.snapshot());
    record.planner_command_id = None;
    record.planner_control_command_id = None;
    record.planner_dispatched_at = Some(now.to_string());
    record.planner_task_row_created = true;
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Note,
        None,
        None,
        json!({
            "status": "planning",
            "agentId": agent,
            "agentRef": record.orchestrator_agent_id,
            "runId": run_id,
        }),
        now,
    )?;
    Ok(receipt(&record))
}

pub(crate) fn update_plan(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    plan: &Plan,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if !matches!(
        record.status,
        OrchestrationStatus::Draft | OrchestrationStatus::AwaitingApproval
    ) {
        return Err(fail(
            ReasonCode::PlanInvalid,
            "plan can only be edited in draft / awaiting-approval",
        ));
    }
    record.plan_rev += 1;
    record.approved_at = None;
    record.approved_plan_rev = None;
    let mode = record.mode;
    let profiles = ports.agent_profiles()?;
    let validation = apply_plan(store, &mut record, plan.clone(), mode, &profiles, now)?;
    record.updated_at = now.to_string();
    store.put(&record)?;
    match validation {
        Ok(()) => append_event(
            store,
            &record.id,
            EventKind::PlanSaved,
            None,
            None,
            json!({ "planRev": record.plan_rev }),
            now,
        )?,
        Err(errors) => append_event(
            store,
            &record.id,
            EventKind::PlanInvalid,
            None,
            None,
            json!({ "planRev": record.plan_rev, "errors": errors }),
            now,
        )?,
    };
    Ok(receipt(&record))
}

pub(crate) fn approve(store: &impl OrchStore, id: &str, now: &str) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if record.status != OrchestrationStatus::AwaitingApproval {
        return Err(fail(
            ReasonCode::ApprovalRequired,
            format!(
                "orchestration is {}; plan must be awaiting approval",
                record.status.as_str()
            ),
        ));
    }
    let plan = record
        .plan
        .clone()
        .ok_or_else(|| fail(ReasonCode::PlanInvalid, "plan is missing"))?;
    if !plan_error_is_empty(&record) {
        return Err(fail(ReasonCode::PlanInvalid, "plan has validation errors"));
    }
    plan::validate(&plan, record.mode).map_err(|errors| {
        fail(
            ReasonCode::PlanInvalid,
            format!("plan validation failed: {} error(s)", errors.len()),
        )
    })?;
    if record.approved() {
        return Ok(receipt(&record));
    }
    record.approved_at = Some(now.to_string());
    record.approved_plan_rev = Some(record.plan_rev);
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Approved,
        None,
        None,
        json!({ "planRev": record.plan_rev }),
        now,
    )?;
    Ok(receipt(&record))
}

pub(crate) fn start(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if record.status != OrchestrationStatus::AwaitingApproval {
        return Err(fail(
            ReasonCode::PlanInvalid,
            format!("orchestration is {}", record.status.as_str()),
        ));
    }
    let plan = record
        .plan
        .clone()
        .ok_or_else(|| fail(ReasonCode::PlanInvalid, "plan is missing"))?;
    if !record.approved() {
        return Err(fail(
            ReasonCode::ApprovalRequired,
            "plan revision is not approved",
        ));
    }
    plan::validate(&plan, record.mode).map_err(|errors| {
        fail(
            ReasonCode::PlanInvalid,
            format!("plan validation failed: {} error(s)", errors.len()),
        )
    })?;
    begin_execution(store, ports, &mut record, &plan, now)?;
    Ok(receipt(&record))
}

/// 把已批准计划推进到 Running（工程 / git / CLI 就绪检查 + Started 事件）。
///
/// 自动批准路径也复用这里：检查失败时调用方可以退回 AwaitingApproval，
/// 让用户修好工作树后手动开始，而不是把计划丢掉。
fn begin_execution(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    plan: &Plan,
    now: &str,
) -> Result<(), String> {
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    if !ports.is_git_repo(&project.working_dir)? {
        return Err(fail(
            ReasonCode::ProjectNotGit,
            format!("`{}` is not a git repository", project.working_dir),
        ));
    }
    // `.bedcode/` 是编排产物目录：被 git 跟踪会把 worktree / 证据污染进用户仓库。
    let tracked = ports.tracked_files(&project.working_dir, ".bedcode")?;
    if !tracked.is_empty() {
        return Err(fail(
            ReasonCode::WorktreeProjectDirty,
            format!(
                "`.bedcode` is tracked by git ({} file(s)); ignore it before starting",
                tracked.len()
            ),
        ));
    }
    let snapshot = ports
        .git_status(&project.working_dir, GIT_SNAPSHOT_TIMEOUT_SECS)
        .map_err(|error| fail(ReasonCode::WorkingTreeDirty, error))?;
    let dirty: Vec<String> = snapshot
        .files
        .keys()
        .filter(|path| !is_integration_path(path))
        .cloned()
        .collect();
    if !dirty.is_empty() {
        return Err(fail(
            ReasonCode::WorkingTreeDirty,
            format!("working tree is dirty: {}", dirty.join(", ")),
        ));
    }

    let mut checked: Vec<String> = Vec::new();
    for node in &plan.nodes {
        let agent = node.agent.as_ref().ok_or_else(|| {
            fail(
                ReasonCode::PlanInvalid,
                format!("node `{}` has no resolved agent snapshot", node.key),
            )
        })?;
        if checked.contains(&agent.cli) {
            continue;
        }
        if !ports.agent_ready(&agent.cli)? {
            return Err(fail(
                ReasonCode::AgentNotReady,
                format!("agent `{}` is not ready", agent.cli),
            ));
        }
        checked.push(agent.cli.clone());
    }

    record.base_commit = Some(ports.head_commit(&project.working_dir).map_err(|error| {
        fail(
            ReasonCode::RunStartFailed,
            format!("resolve base commit failed: {error}"),
        )
    })?);
    record.status = OrchestrationStatus::Running;
    record.started_at = Some(now.to_string());
    record.ended_at = None;
    record.failure_reason = None;
    record.budget.max_dispatches = max_dispatches(plan);
    record.updated_at = now.to_string();
    store.put(record)?;
    append_event(
        store,
        &record.id,
        EventKind::Started,
        None,
        None,
        json!({ "planRev": record.plan_rev }),
        now,
    )?;
    Ok(())
}

pub(crate) fn pause(store: &impl OrchStore, id: &str, now: &str) -> Result<Value, String> {
    let mut record = load(store, id)?;
    match record.status {
        OrchestrationStatus::Running => {
            record.status = OrchestrationStatus::Pausing;
            record.updated_at = now.to_string();
            store.put(&record)?;
            append_event(
                store,
                &record.id,
                EventKind::Pausing,
                None,
                None,
                json!({}),
                now,
            )?;
        }
        OrchestrationStatus::Pausing | OrchestrationStatus::Paused => {}
        other => {
            return Err(fail(
                ReasonCode::PlanInvalid,
                format!("cannot pause orchestration in status {}", other.as_str()),
            ))
        }
    }
    Ok(receipt(&record))
}

pub(crate) fn resume(store: &impl OrchStore, id: &str, now: &str) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if record.status != OrchestrationStatus::Paused {
        return Err(fail(
            ReasonCode::PlanInvalid,
            format!(
                "orchestration is {}; only paused can resume",
                record.status.as_str()
            ),
        ));
    }
    record.status = OrchestrationStatus::Running;
    record.failure_reason = None;
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Resumed,
        None,
        None,
        json!({}),
        now,
    )?;
    Ok(receipt(&record))
}

pub(crate) fn cancel(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    now: &str,
) -> Result<Value, String> {
    let mut record = load(store, id)?;
    if is_terminal(record.status) {
        return Ok(receipt(&record));
    }
    // Planning 的 planner run 不归 tick 收敛（tick_one 只对 Planning 跑
    // tick_planner）；取消时必须在这里收敛任务行并关闭 CLI 会话，否则它一直
    // 占着 PTY 槽直到用户重启宿主（M1）。
    if record.status == OrchestrationStatus::Planning {
        if let Some(run_id) = record.planner_run_id.clone() {
            let _ = ports.converge_task(&run_id, "orchestration-cancelled");
        }
        close_planner_run(ports, &mut record);
    }
    record.status = OrchestrationStatus::Cancelling;
    record.updated_at = now.to_string();
    store.put(&record)?;
    append_event(
        store,
        &record.id,
        EventKind::Cancelling,
        None,
        None,
        json!({}),
        now,
    )?;
    Ok(receipt(&record))
}

pub(crate) fn retry_node(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    node_key: &str,
    force: bool,
    acknowledge: Option<&str>,
    now: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    if record.status != OrchestrationStatus::Paused {
        return Err(fail(
            ReasonCode::NodeFailed,
            "orchestration must be paused before retrying a node",
        ));
    }
    let mut node = store.get_node(id, node_key)?.ok_or_else(|| {
        fail(
            ReasonCode::StatusUnknown,
            format!("node `{node_key}` not found"),
        )
    })?;
    if node.status != NodeStatus::Failed {
        return Err(fail(
            ReasonCode::NodeFailed,
            format!("node `{node_key}` is not failed"),
        ));
    }

    let normal_retry = node.retryable && node.attempt < node.max_attempts;
    if !normal_retry {
        // 一次性超限：只允许再跑一次，不改 maxAttempts、不绕过预算。
        if node.attempt_overrun > 0 {
            return Err(fail(
                ReasonCode::ForceAttemptFailed,
                format!("node `{node_key}` already used its overrun attempt"),
            ));
        }
        if !force {
            let reason = if !node.retryable {
                ReasonCode::NotRetryable
            } else {
                ReasonCode::AttemptsExhausted
            };
            return Err(fail(
                reason,
                format!(
                    "node `{node_key}` needs force + acknowledge to retry (attempt {}/{} )",
                    node.attempt, node.max_attempts
                ),
            ));
        }
        let expected = node
            .failure_reason
            .map(|reason| format!("retry-despite-{}", reason.as_str()));
        if acknowledge != expected.as_deref() {
            return Err(fail(
                ReasonCode::NotRetryable,
                format!(
                    "force requires acknowledge `{}`",
                    expected
                        .as_deref()
                        .unwrap_or("retry-despite-<reason-code>")
                ),
            ));
        }
        if record.dispatches_used >= record.budget.max_dispatches {
            return Err(fail(
                ReasonCode::BudgetExceeded,
                format!(
                    "dispatch budget exhausted ({}/{})",
                    record.dispatches_used, record.budget.max_dispatches
                ),
            ));
        }
        if !store.grant_attempt_overrun(id, node_key)? {
            return Err(fail(
                ReasonCode::ForceAttemptFailed,
                format!("node `{node_key}` already used its overrun attempt"),
            ));
        }
        node.attempt_overrun = 1;
        append_event(
            store,
            &record.id,
            EventKind::AttemptsExceededByUser,
            Some(&node.key),
            Some(node.attempt.saturating_add(1)),
            json!({
                "nodeKey": node.key,
                "fromAttempt": node.attempt,
                "maxAttempts": node.max_attempts,
                "reason": node.failure_reason.map(|reason| reason.as_str()),
                "overrun": 1,
            }),
            now,
        )?;
    }
    if let Some(run_id) = node.run_id.clone() {
        if ports.run_active(&run_id)? {
            // 正常路径下 fail_node 已收敛旧 run；这里兜底，避免「旧进程还在写、
            // 新 attempt 又派发」的并发窗口。
            let _ = ports.converge_task(&run_id, "node-retry");
            let _ = ports.interrupt(&run_id);
            if let Err(detail) = ports.close(&run_id) {
                // close 失败不挡重试，但必须可见：旧进程可能仍在写。
                append_event(
                    store,
                    &record.id,
                    EventKind::Note,
                    Some(&node.key),
                    None,
                    json!({ "reason": "retry-close-degraded", "runId": run_id, "detail": detail }),
                    now,
                )?;
            }
        }
        // 旧 run 已收敛（或已执行收敛兜底）：重试必须换新 run。保留 run_id
        // 会让新 attempt 复用已关闭的 run，prompt 发进死进程。
        node.run_id = None;
    }
    // 每次重试都重新入队 profile 命令：保留上一次已 Failed 的 control id
    // 会让重试反复命中同一条失败命令。
    node.control_command_id = None;
    node.status = NodeStatus::Ready;
    node.failure_reason = None;
    node.retryable = true;
    node.command_id = None;
    node.task_row_created = false;
    node.pre_snapshot = None;
    node.lease = None;
    node.dispatched_at = None;
    node.verifying_started_at = None;
    node.cancel_requested_at = None;
    node.started_at = None;
    node.ended_at = None;
    // 人工重试立即允许派发：清掉自动退避留下的到期点与等待原因。
    node.next_due_at = None;
    node.wait_reason = None;
    node.retry_class = None;
    store.put_node(&node)?;
    append_event(
        store,
        &record.id,
        EventKind::Retried,
        Some(&node.key),
        Some(node.attempt + 1),
        json!({ "nextAttempt": node.attempt + 1 }),
        now,
    )?;

    // 上游失败时被 Blocked 的整条下游链都要恢复可派发：只放直接子节点，
    // 孙节点仍停在 Blocked（吸收态），retry 成功后编排依旧不收敛。
    let mut nodes = store.nodes(id)?;
    let released = release_blocked_downstream(&mut nodes, node_key);
    for blocked in nodes
        .iter()
        .filter(|candidate| released.contains(&candidate.key))
    {
        store.put_node(blocked)?;
        append_event(
            store,
            &record.id,
            EventKind::NodeReady,
            Some(&blocked.key),
            Some(blocked.attempt),
            json!({ "reason": "dependency-retried", "upstream": node_key }),
            now,
        )?;
    }
    Ok(receipt(&record))
}

pub(crate) fn skip_node(
    store: &impl OrchStore,
    id: &str,
    node_key: &str,
    now: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    if !matches!(
        record.status,
        OrchestrationStatus::Running | OrchestrationStatus::Pausing | OrchestrationStatus::Paused
    ) {
        return Err(fail(
            ReasonCode::PlanInvalid,
            format!("cannot skip nodes while {}", record.status.as_str()),
        ));
    }
    let mut nodes = store.nodes(id)?;
    let target = nodes
        .iter()
        .find(|candidate| candidate.key == node_key)
        .ok_or_else(|| {
            fail(
                ReasonCode::StatusUnknown,
                format!("node `{node_key}` not found"),
            )
        })?;
    if !matches!(
        target.status,
        NodeStatus::Pending | NodeStatus::Ready | NodeStatus::Failed | NodeStatus::Blocked
    ) {
        return Err(fail(
            ReasonCode::NodeFailed,
            format!("node `{node_key}` is {}", target.status.as_str()),
        ));
    }

    // 依赖被 skip 节点的整条下游链已经没有可独立执行的输入，一并 Skipped：
    // 只把下游留在 Blocked（吸收态）会让编排永远停在 Running、1Hz 空转（H1）。
    let mut skipped_keys: Vec<String> = vec![node_key.to_string()];
    loop {
        let before = skipped_keys.len();
        for candidate in &nodes {
            if skipped_keys.contains(&candidate.key) {
                continue;
            }
            if candidate
                .depends_on
                .iter()
                .any(|dep| skipped_keys.contains(dep))
            {
                skipped_keys.push(candidate.key.clone());
            }
        }
        if skipped_keys.len() == before {
            break;
        }
    }

    for candidate in nodes.iter_mut() {
        let is_target = candidate.key == node_key;
        if !skipped_keys.contains(&candidate.key) {
            continue;
        }
        // 已经跑出结果的下游（Succeeded / Failed / Cancelled）保留事实，不抹历史。
        if !is_target
            && !matches!(
                candidate.status,
                NodeStatus::Pending | NodeStatus::Ready | NodeStatus::Blocked
            )
        {
            continue;
        }
        candidate.status = NodeStatus::Skipped;
        candidate.ended_at = Some(now.to_string());
        candidate.lease = None;
        candidate.failure_reason = None;
        store.put_node(candidate)?;
        append_event(
            store,
            &record.id,
            EventKind::NodeSkipped,
            Some(&candidate.key),
            Some(candidate.attempt),
            json!({
                "reason": if is_target { "user-skip" } else { "upstream-skipped" },
                "upstream": node_key,
            }),
            now,
        )?;
    }
    Ok(receipt(&record))
}

// ==================== 查询 ====================

fn load(store: &impl OrchStore, id: &str) -> Result<OrchestrationRecord, String> {
    store
        .get(id)?
        .ok_or_else(|| format!("orchestration-not-found: `{id}`"))
}

fn project_name(ports: &impl RuntimePort, project_id: &str) -> String {
    ports
        .project(project_id)
        .ok()
        .flatten()
        .map(|project| project.name)
        .unwrap_or_default()
}

pub(crate) fn list(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    project_id: Option<&str>,
) -> Result<Value, String> {
    let records = store.list(project_id)?;
    let mut items = Vec::with_capacity(records.len());
    for record in &records {
        let nodes = store.nodes(&record.id)?;
        let count = |status: NodeStatus| nodes.iter().filter(|node| node.status == status).count();
        let running = nodes
            .iter()
            .filter(|node| {
                matches!(
                    node.status,
                    NodeStatus::Dispatching
                        | NodeStatus::Running
                        | NodeStatus::AwaitingInput
                        | NodeStatus::Verifying
                )
            })
            .count();
        let mut agents: Vec<String> = Vec::new();
        for node in &nodes {
            if !agents.contains(&node.agent_id) {
                agents.push(node.agent_id.clone());
            }
        }
        items.push(json!({
            "id": record.id,
            "projectId": record.project_id,
            "projectName": project_name(ports, &record.project_id),
            "title": record.title,
            "mode": record.mode.as_str(),
            "status": record.status.as_str(),
            "approved": record.approved(),
            "nodeCount": nodes.len(),
            "succeededCount": count(NodeStatus::Succeeded),
            "failedCount": count(NodeStatus::Failed),
            "runningCount": running,
            "agents": agents,
            "updatedAt": record.updated_at,
            "startedAt": record.started_at,
            "endedAt": record.ended_at,
        }));
    }
    Ok(json!({ "orchestrations": items }))
}

fn node_view(node: &NodeRecord) -> Value {
    json!({
        "key": node.key,
        "title": node.title,
        "role": node.role.as_str(),
        "agentId": node.agent_id,
        "agentRef": node.agent_ref,
        "agent": node.agent_snapshot,
        "matchReason": node.match_reason,
        "status": node.status.as_str(),
        "attempt": node.attempt,
        "maxAttempts": node.max_attempts,
        "dependsOn": node.depends_on,
        "writeScope": node.write_scope,
        "acceptance": node.acceptance,
        "runId": node.run_id,
        "retryable": node.retryable,
        "failureReason": node.failure_reason.map(|reason| reason.as_str()),
        "dispatchedAt": node.dispatched_at,
        "startedAt": node.started_at,
        "endedAt": node.ended_at,
        "worktreeState": node.worktree_state.map(|state| state.as_str()),
        "worktreePath": node.worktree_path,
        "worktreeBranch": node.worktree_branch,
        "worktreeBase": node.worktree_base,
        "waitReason": node.wait_reason.map(|reason| reason.as_str()),
    })
}

pub(crate) fn get(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    let nodes = store.nodes(id)?;
    let evidence = store.evidence(id)?;
    let action_facts = ActionFacts {
        status: record.status,
        mode: record.mode,
        approved: record.approved(),
        plan_present: record.plan.is_some(),
        nodes: nodes
            .iter()
            .map(|node| NodeActionFacts {
                key: node.key.clone(),
                status: node.status,
                attempt: node.attempt,
                max_attempts: node.max_attempts,
                retryable: node.retryable,
                failure_reason: node.failure_reason,
                attempt_overrun: node.attempt_overrun > 0,
            })
            .collect(),
    };
    let offered = actions::allowed(&action_facts);
    let node_actions: Vec<Value> = offered
        .nodes
        .iter()
        .map(|entry| json!({ "nodeKey": entry.node_key, "actions": entry.actions }))
        .collect();
    let evidence: Vec<Value> = evidence
        .iter()
        .map(|evidence| {
            json!({
                "nodeKey": evidence.node_key,
                "attempt": evidence.attempt,
                "kind": evidence.kind.as_str(),
                "payload": evidence.payload,
                "at": evidence.at,
            })
        })
        .collect();
    let wake_health = super::wake::health();
    let degraded_reason = wake_health.last_error.clone().or_else(|| {
        if wake_health.saturated {
            Some("wake-saturated".to_string())
        } else {
            None
        }
    });
    Ok(json!({
        "orchestration": {
            "id": record.id,
            "projectId": record.project_id,
            "projectName": project_name(ports, &record.project_id),
            "title": record.title,
            "goal": record.goal,
            "mode": record.mode.as_str(),
            "requireApproval": record.require_approval,
            "orchestratorAgentId": record.orchestrator_agent_id,
            "status": record.status.as_str(),
            "planRev": record.plan_rev,
            "approved": record.approved(),
            "maxParallel": record.max_parallel,
            "budget": record.budget,
            "plannerRunId": record.planner_run_id,
            "plannerAgent": record.planner_agent,
            "planError": record.plan_error,
            "plannerOutput": record.planner_output,
            "failureReason": record.failure_reason.map(|reason| reason.as_str()),
            "createdAt": record.created_at,
            "updatedAt": record.updated_at,
            "startedAt": record.started_at,
            "endedAt": record.ended_at,
        },
        "plan": record.plan,
        "nodes": nodes.iter().map(node_view).collect::<Vec<_>>(),
        "actions": {
            "orchestration": offered.orchestration,
            "nodes": node_actions,
        },
        "evidence": evidence,
        "eventSeq": store.last_event_seq(id)?,
        "degraded": wake_health.saturated || wake_health.consecutive_errors > 0,
        "degradedReason": degraded_reason,
    }))
}

/// 只读 worktree 清单：节点记录里的 worktree 投影。
pub(crate) fn worktree_list(store: &impl OrchStore, id: &str) -> Result<Value, String> {
    let record = load(store, id)?;
    let nodes = store.nodes(id)?;
    let worktrees: Vec<Value> = nodes
        .iter()
        .filter(|node| node.worktree_path.is_some() || node.worktree_state.is_some())
        .map(|node| {
            json!({
                "nodeKey": node.key,
                "path": node.worktree_path,
                "branch": node.worktree_branch,
                "state": node.worktree_state.map(|state| state.as_str()),
                "base": node.worktree_base,
            })
        })
        .collect();
    Ok(json!({
        "orchestrationId": id,
        "maxCount": record.worktree_max_count,
        "maxBytes": record.worktree_max_bytes,
        "worktrees": worktrees,
    }))
}

fn truncate_lines(text: &str, max_lines: usize) -> String {
    let mut lines = text.lines();
    let mut kept: Vec<&str> = Vec::new();
    for line in &mut lines {
        if kept.len() >= max_lines {
            break;
        }
        kept.push(line);
    }
    let mut out = kept.join("\n");
    if lines.next().is_some() {
        out.push_str("\n…[truncated]");
    }
    out
}

/// 只读 diff：worktree 相对其 base 的变更摘要（截断 200 行）。
pub(crate) fn worktree_diff(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    node_key: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    let node = store
        .get_node(id, node_key)?
        .ok_or_else(|| format!("worktree-not-found: node `{node_key}` does not exist"))?;
    let Some(path) = node.worktree_path.as_deref() else {
        return Err(fail(
            ReasonCode::WorktreeBaseUnsupported,
            format!("node `{node_key}` has no worktree"),
        ));
    };
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    let absolute = worktree::join_project(&project.working_dir, path);
    let diff = ports
        .diff_stat(&absolute)
        .map_err(|detail| format!("worktree-not-found: {detail}"))?;
    Ok(json!({
        "nodeKey": node.key,
        "path": path,
        "diff": truncate_lines(&diff, 200),
    }))
}

/// 手动清理：只收敛后的终态允许删除；失败置 `cleanup-pending` 并显性报错。
pub(crate) fn worktree_clean(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    node_key: &str,
    force: bool,
    now: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    let mut node = store
        .get_node(id, node_key)?
        .ok_or_else(|| format!("worktree-not-found: node `{node_key}` does not exist"))?;
    let Some(path) = node.worktree_path.clone() else {
        return Err(fail(
            ReasonCode::WorktreeBaseUnsupported,
            format!("node `{node_key}` has no worktree"),
        ));
    };
    if node_is_active(node.status) {
        return Err(format!("worktree-busy: node `{node_key}` is still active"));
    }
    let warnings = converge_failed_run(ports, &node);
    if !warnings.is_empty() {
        return Err(format!(
            "worktree-busy: failed to converge run ({})",
            warnings.join("; ")
        ));
    }
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    let absolute = worktree::join_project(&project.working_dir, &path);
    match ports.remove(&absolute, force) {
        Ok(()) => {
            if let Some(branch) = node.worktree_branch.clone() {
                // 分支删除失败不改变「工作树已移除」的结论，但保持可见。
                let _ = ports.delete_branch(&project.working_dir, &branch);
            }
            node.worktree_path = None;
            node.worktree_branch = None;
            node.worktree_base = None;
            node.worktree_state = None;
            store.put_node(&node)?;
            append_event(
                store,
                id,
                EventKind::WorktreeCleaned,
                Some(node_key),
                Some(node.attempt),
                json!({ "path": path }),
                now,
            )?;
            Ok(json!({ "nodeKey": node_key, "path": path, "cleaned": true }))
        }
        Err(detail) => {
            node.worktree_state = Some(WorktreeState::CleanupPending);
            store.put_node(&node)?;
            append_event(
                store,
                id,
                EventKind::WorktreeCleanupPending,
                Some(node_key),
                Some(node.attempt),
                json!({ "detail": detail }),
                now,
            )?;
            Err(format!("worktree-clean-failed: {detail}"))
        }
    }
}

/// 显式合并：需二次确认 + 主树干净；冲突中止且不自动 resolve。
pub(crate) fn worktree_merge(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    node_key: &str,
    confirm: bool,
    now: &str,
) -> Result<Value, String> {
    if !confirm {
        return Err("merge-confirmation-required: `confirm` must be true".to_string());
    }
    let record = load(store, id)?;
    let node = store
        .get_node(id, node_key)?
        .ok_or_else(|| format!("worktree-not-found: node `{node_key}` does not exist"))?;
    let Some(branch) = node.worktree_branch.clone() else {
        return Err(fail(
            ReasonCode::WorktreeBaseUnsupported,
            format!("node `{node_key}` has no writer branch"),
        ));
    };
    let Some(path) = node.worktree_path.as_deref() else {
        return Err(fail(
            ReasonCode::WorktreeBaseUnsupported,
            format!("node `{node_key}` has no worktree"),
        ));
    };
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    let snapshot = ports
        .git_status(&project.working_dir, GIT_SNAPSHOT_TIMEOUT_SECS)
        .map_err(|detail| format!("working-tree-dirty: {detail}"))?;
    let dirty: Vec<String> = snapshot
        .files
        .keys()
        .filter(|path| !is_integration_path(path))
        .cloned()
        .collect();
    if !dirty.is_empty() {
        return Err(format!(
            "working-tree-dirty: {}",
            dirty.join(", ")
        ));
    }
    let absolute = worktree::join_project(&project.working_dir, path);
    let message = format!("bedcode: merge {node_key}");
    let commit = ports
        .commit_all(&absolute, &message)
        .map_err(|detail| format!("worktree-clean-failed: {detail}"))?;
    match ports.merge_branch(&project.working_dir, &branch, &message) {
        Ok(merged) => Ok(json!({
            "nodeKey": node_key,
            "branch": branch,
            "commit": commit,
            "merged": merged,
        })),
        Err(detail) => {
            append_event(
                store,
                id,
                EventKind::WorktreeMergeBlocked,
                Some(node_key),
                Some(node.attempt),
                json!({
                    "reason": "merge-conflict",
                    "conflicts": truncate_lines(&detail, 200),
                }),
                now,
            )?;
            Err(format!("merge-conflict: {detail}"))
        }
    }
}

pub(crate) fn events(
    store: &impl OrchStore,
    id: &str,
    after_seq: i64,
    limit: Option<usize>,
) -> Result<Value, String> {
    let limit = limit.unwrap_or(EVENTS_LIMIT).min(EVENTS_MAX_LIMIT);
    let events = store.events(id, after_seq, limit)?;
    let next_seq = events.last().map(|event| event.seq).unwrap_or(after_seq);
    Ok(json!({
        "events": events.iter().map(|event| json!({
            "seq": event.seq,
            "kind": event.kind.as_str(),
            "nodeKey": event.node_key,
            "attempt": event.attempt,
            "payload": event.payload,
            "at": event.at,
        })).collect::<Vec<_>>(),
        "nextSeq": next_seq,
    }))
}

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

fn attach_receipt(mut result: Value, receipt: Value) -> Value {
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
    clock: &impl super::clock::Clock,
) -> Result<TickReport, String> {
    tick(store, ports, &clock.now_rfc3339())
}

/// 到期队列兜底心跳：没有明确到期点时 5 秒重评估一次。
const DUE_HEARTBEAT_MS: i64 = 5_000;
/// Verifying 证据重采间隔。
const VERIFY_RETRY_MS: i64 = 5_000;
/// 单轮到期的编排上限。
const DUE_BATCH_LIMIT: usize = 64;

fn is_due_active(status: OrchestrationStatus) -> bool {
    matches!(
        status,
        OrchestrationStatus::Planning
            | OrchestrationStatus::Running
            | OrchestrationStatus::Pausing
            | OrchestrationStatus::Cancelling
            | OrchestrationStatus::BudgetExhausted
    )
}

fn node_is_active(status: NodeStatus) -> bool {
    matches!(
        status,
        NodeStatus::Dispatching
            | NodeStatus::Running
            | NodeStatus::AwaitingInput
            | NodeStatus::Verifying
    )
}

fn timestamp_ms(timestamp: Option<&str>) -> Option<i64> {
    timestamp
        .and_then(crate::config::model::unix_from_rfc3339)
        .map(|seconds| seconds as i64 * 1000)
}

/// 汇总编排所有到期维度，返回下一次重新评估的时间与原因。
fn compute_next_due(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    nodes: &[NodeRecord],
    now_ms: i64,
) -> Result<(i64, Vec<String>), String> {
    fn consider(next: &mut Option<i64>, reasons: &mut Vec<String>, at: i64, reason: &str) {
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

fn reschedule_due(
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
    let mut candidates: Vec<String> = Vec::new();
    let mut woke: Vec<String> = Vec::new();
    super::wake::drain_with(super::wake::WAKE_SIGNAL_LIMIT, now_ms_value, |batch| {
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
    });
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
                Ok(()) => super::wake::record_drain_success(),
                Err(error) => {
                    super::wake::record_drain_error(&error);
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
    let outcomes = admit_all(&pending, &mut jitter);
    for (mut facts, outcome) in pending.into_iter().zip(outcomes) {
        let id = facts.record.id.clone();
        report.ticked += 1;
        match apply_decisions(store, ports, &mut facts, outcome, now) {
            Ok(()) => {
                super::wake::record_drain_success();
                if super::wake::saturated() {
                    store.append_transition_event(
                        &id,
                        EventKind::WakeSaturated,
                        None,
                        None,
                        &format!("wake_saturated:{id}:{now_ms_value}"),
                        json!({ "pending": super::wake::pending_len() }),
                        now,
                    )?;
                }
            }
            Err(error) => {
                super::wake::record_drain_error(&error);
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

/// 事件先行的投影修复：以最新迁移事件为准修节点行，不重跑副作用。
fn rebuild_projection_if_needed(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    nodes: &mut [NodeRecord],
    now: &str,
) -> Result<(), String> {
    let events = store.events(&record.id, 0, 500)?;
    let mut latest: HashMap<String, (NodeStatus, String, i64)> = HashMap::new();
    for event in events.iter().rev() {
        let Some(node_key) = event.node_key.as_ref() else {
            continue;
        };
        if latest.contains_key(node_key) {
            continue;
        }
        let Some(to) = event.payload.get("to").and_then(Value::as_str) else {
            continue;
        };
        let Some(status) = NodeStatus::from_wire(to) else {
            continue;
        };
        latest.insert(
            node_key.clone(),
            (status, event.kind.as_str().to_string(), event.seq),
        );
    }
    for node in nodes.iter_mut() {
        let Some((to, source_event, event_seq)) = latest.get(&node.key) else {
            continue;
        };
        if *event_seq <= node.last_event_seq.unwrap_or(0) {
            continue;
        }
        if node.status == *to {
            node.last_event_seq = Some(*event_seq);
            continue;
        }
        let from = node.status;
        let transition_key = format!(
            "projection_rebuilt:{}:{}:{}",
            node.key,
            node.attempt,
            to.as_str()
        );
        let projection_seq = store.append_transition_event(
            &record.id,
            EventKind::ProjectionRebuilt,
            Some(&node.key),
            Some(node.attempt),
            &transition_key,
            json!({
                "nodeKey": node.key,
                "attempt": node.attempt,
                "from": from.as_str(),
                "to": to.as_str(),
                "sourceEvent": source_event,
                "sourceSeq": event_seq,
            }),
            now,
        )?;
        node.last_event_seq = Some(projection_seq);
        node.status = *to;
        if matches!(
            *to,
            NodeStatus::Succeeded
                | NodeStatus::Failed
                | NodeStatus::Cancelled
                | NodeStatus::Skipped
        ) && node.ended_at.is_none()
        {
            node.ended_at = Some(now.to_string());
        }
        store.put_node(node)?;
    }
    Ok(())
}

/// collect 阶段的事实包：节点行 + 本轮探测结果。
struct OrchFacts {
    record: OrchestrationRecord,
    nodes: Vec<NodeRecord>,
    snapshot: TickSnapshot,
    probe_errors: Vec<(String, String)>,
}

/// admit 阶段的输出：决策 + 需要落可见 note 的探测降级。
struct AdmitOutcome {
    decisions: Vec<Decision>,
    degraded: Vec<(String, String)>,
}

/// 投影修复是写操作，放在 collect 之前：collect 只读，不因探测失败固化裁决。
fn prepare_projection(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    now: &str,
) -> Result<(), String> {
    let mut nodes = store.nodes(&record.id)?;
    rebuild_projection_if_needed(store, record, &mut nodes, now)
}

/// 只读采集：节点行 + 宿主探测。补发与采证照旧是到期决策，由 apply 落地。
///
/// `force_due` 表示本编排由事件唤醒（hook / ack / 命令）驱动：唤醒本身就说明
/// 有状态变化，这次准入允许立即补发 / 重采，而不必等到节点 `next_due_at`。
fn collect_facts(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: OrchestrationRecord,
    now: &str,
    pty_slots: u8,
    force_due: bool,
) -> Result<OrchFacts, String> {
    let nodes = store.nodes(&record.id)?;
    let (snapshot, probe_errors) =
        build_snapshot(store, &record, &nodes, ports, now, pty_slots, force_due)?;
    Ok(OrchFacts {
        record,
        nodes,
        snapshot,
        probe_errors,
    })
}

fn admit(facts: &OrchFacts, jitter: &mut impl FnMut(i64) -> i64) -> AdmitOutcome {
    let mut decisions = sched::plan_tick_with_jitter(&facts.snapshot, jitter);
    // 单节点探测失败：落一条可见 note，只把该节点降级为 StatusUnknown（可重试），
    // 同轮其它节点照常决策（M6）。同一节点的两个探测失败只处理一次。
    let mut degraded: Vec<(String, String)> = Vec::new();
    for (node_key, detail) in &facts.probe_errors {
        if degraded.iter().any(|(key, _)| key == node_key) {
            continue;
        }
        degraded.push((node_key.clone(), detail.clone()));
        if decisions.iter().any(|decision| {
            matches!(
                decision,
                Decision::Fail { node_key: key, .. } | Decision::Retry { node_key: key, .. }
                    if key == node_key
            )
        }) {
            continue;
        }
        let node = facts
            .snapshot
            .nodes
            .iter()
            .find(|node| node.key == *node_key);
        if let Some(node) = node {
            sched::push_failure(
                &mut decisions,
                &facts.snapshot,
                node,
                ReasonCode::StatusUnknown,
                true,
                jitter,
            );
        } else {
            decisions.push(Decision::Fail {
                node_key: node_key.clone(),
                reason: ReasonCode::StatusUnknown,
                retryable: true,
            });
        }
    }
    AdmitOutcome {
        decisions,
        degraded,
    }
}

/// 全局准入的单一入口：本轮所有候选的事实一次转成决策。
///
/// 跨编排的优先级与配额排序在调度层扩展；tick 不再逐编排各自准入。
fn admit_all(facts: &[OrchFacts], jitter: &mut impl FnMut(i64) -> i64) -> Vec<AdmitOutcome> {
    facts.iter().map(|facts| admit(facts, jitter)).collect()
}

fn apply_decisions(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    facts: &mut OrchFacts,
    outcome: AdmitOutcome,
    now: &str,
) -> Result<(), String> {
    for (node_key, detail) in &outcome.degraded {
        append_event(
            store,
            &facts.record.id,
            EventKind::Note,
            Some(node_key),
            None,
            json!({ "reason": ReasonCode::StatusUnknown.as_str(), "detail": detail }),
            now,
        )?;
    }
    if outcome.decisions.is_empty() {
        return Ok(());
    }

    let mut index: HashMap<String, usize> = HashMap::new();
    for (position, node) in facts.nodes.iter().enumerate() {
        index.insert(node.key.clone(), position);
    }
    // 快照与决策之间键漂移（新增节点键 / 存储行变化）不应让 wasm tick trap。
    let position_of = |node_key: &str| -> Result<usize, String> {
        index.get(node_key).copied().ok_or_else(|| {
            fail(
                ReasonCode::StatusUnknown,
                format!("node `{node_key}` is missing from the tick snapshot"),
            )
        })
    };
    let mut touched = false;

    for decision in outcome.decisions {
        match decision {
            Decision::Dispatch { node_key, attempt } => {
                touched = true;
                let position = position_of(&node_key)?;
                dispatch_node(
                    store,
                    ports,
                    &facts.record,
                    &mut facts.nodes[position],
                    attempt,
                    now,
                )?;
            }
            Decision::Transition {
                node_key,
                to,
                reason,
            } => {
                touched = true;
                let position = position_of(&node_key)?;
                apply_node_transition(
                    store,
                    &facts.record.id,
                    &mut facts.nodes[position],
                    to,
                    reason,
                    now,
                )?;
            }
            Decision::Fail {
                node_key,
                reason,
                retryable,
            } => {
                touched = true;
                let position = position_of(&node_key)?;
                fail_node(
                    store,
                    ports,
                    &facts.record.id,
                    &mut facts.nodes[position],
                    reason,
                    retryable,
                    now,
                )?;
            }
            Decision::Retry {
                node_key,
                attempt,
                delay_ms,
                reason,
            } => {
                touched = true;
                let position = position_of(&node_key)?;
                // 失败事实必须照常落库（含旧 run 收敛），再把节点放回 Ready；
                // 直接置 Ready 会让旧进程与新 attempt 并发写。
                fail_node(
                    store,
                    ports,
                    &facts.record.id,
                    &mut facts.nodes[position],
                    reason,
                    true,
                    now,
                )?;
                apply_retry(
                    store,
                    &facts.record,
                    &mut facts.nodes[position],
                    attempt,
                    delay_ms,
                    reason,
                    now,
                )?;
            }
            Decision::Wait {
                node_key,
                reason,
                until_ms,
            } => {
                let position = position_of(&node_key)?;
                let node = &mut facts.nodes[position];
                if node.wait_reason != Some(reason) || node.next_due_at != until_ms {
                    node.wait_reason = Some(reason);
                    node.next_due_at = until_ms;
                    touched = true;
                    store.put_node(node)?;
                }
            }
            Decision::Orchestration { to, reason } => {
                apply_orchestration_transition(store, &mut facts.record, to, reason, now)?;
                touched = true;
            }
            Decision::CancelNode { node_key } => {
                touched = true;
                let position = position_of(&node_key)?;
                cancel_node(
                    store,
                    ports,
                    &facts.record,
                    &mut facts.nodes[position],
                    now,
                )?;
            }
            Decision::ResumeDispatch { node_key } => {
                touched = true;
                let position = position_of(&node_key)?;
                resume_dispatch(
                    store,
                    ports,
                    &facts.record,
                    &mut facts.nodes[position],
                    now,
                )?;
            }
            Decision::EnsureEvidence { node_key } => {
                touched = true;
                let position = position_of(&node_key)?;
                // worktree 隔离节点的改动必然归属本节点：不再扣除同编排其他写集。
                // legacy 共享树节点仍需要扣除，否则并行节点写入会被误判为越界。
                let worktree_isolated = matches!(
                    facts.nodes[position].worktree_state,
                    Some(
                        WorktreeState::Ready
                            | WorktreeState::Retained
                            | WorktreeState::CleanupPending
                    )
                );
                let concurrent: Vec<String> = if worktree_isolated {
                    Vec::new()
                } else {
                    facts
                        .nodes
                        .iter()
                        .filter(|node| node.key != node_key)
                        .flat_map(|node| node.write_scope.iter().cloned())
                        .collect()
                };
                let OrchFacts { record, nodes, .. } = &mut *facts;
                let node = &mut nodes[position];
                if let Err(detail) = ensure_evidence(store, ports, record, node, &concurrent, now) {
                    // 证据端口瞬时失败只降级本节点：落可见 note，下一到期点重采；
                    // 持续失败由 Verifying 超时判证据缺失（可重试），不冻结整轮 tick。
                    append_event(
                        store,
                        &record.id,
                        EventKind::Note,
                        Some(&node.key),
                        None,
                        json!({ "reason": ReasonCode::EvidenceMissing.as_str(), "detail": detail }),
                        now,
                    )?;
                }
                node.next_due_at = Some(now_ms(now)? + VERIFY_RETRY_MS);
                store.put_node(node)?;
            }
        }
    }

    if touched {
        // claim_dispatch 已把派发计数写进存储；facts.record 是 tick 开头的快照，
        // 直接用旧值回写会吞掉本轮的 +1，必须先取回最新计数。
        if let Some(latest) = store.get(&facts.record.id)? {
            facts.record.dispatches_used = latest.dispatches_used;
        }
        facts.record.updated_at = now.to_string();
        store.put(&facts.record)?;
    }
    Ok(())
}

fn tick_one(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    mut record: OrchestrationRecord,
    now: &str,
    pty_slots: u8,
) -> Result<(), String> {
    if record.status == OrchestrationStatus::Planning {
        return tick_planner(store, ports, &mut record, now);
    }
    prepare_projection(store, &record, now)?;
    // 全量 tick 是兼容入口：它本身就是一次强制轮询，保留即时补发 / 采证语义。
    let mut facts = collect_facts(store, ports, record, now, pty_slots, true)?;
    let mut jitter = random_jitter;
    let outcome = admit(&facts, &mut jitter);
    apply_decisions(store, ports, &mut facts, outcome, now)
}

/// equal jitter 的上界随机数：失败时回退中点，避免退避归零造成重试风暴。
fn random_jitter(upper: i64) -> i64 {
    if upper <= 0 {
        return 0;
    }
    let mut bytes = [0u8; 8];
    let Ok(()) = getrandom::fill(&mut bytes) else {
        return upper / 2;
    };
    (u64::from_le_bytes(bytes) % (upper as u64 + 1)) as i64
}

fn is_terminal(status: OrchestrationStatus) -> bool {
    matches!(
        status,
        OrchestrationStatus::Cancelled
            | OrchestrationStatus::Completed
            | OrchestrationStatus::Failed
            | OrchestrationStatus::BudgetExhausted
    )
}

fn is_integration_path(path: &str) -> bool {
    INTEGRATION_PREFIXES
        .iter()
        .any(|prefix| path.starts_with(prefix))
}

/// 返回（调度快照，单节点探测错误）。探测错误不再 `?` 上抛：一个节点的 IPC
/// 失败不能丢掉整轮 tick，也不能让编排每秒报错却不前进（M6）。
fn build_snapshot(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    nodes: &[NodeRecord],
    ports: &impl RuntimePort,
    now: &str,
    pty_slots: u8,
    force_due: bool,
) -> Result<(TickSnapshot, Vec<(String, String)>), String> {
    let now_ms = now_ms(now)?;
    let mut facts = Vec::with_capacity(nodes.len());
    let mut probe_errors = Vec::new();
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
        let evidence = if node.status == NodeStatus::Verifying {
            let evidence = evidence_for_attempt(store, record, node)?;
            verdict_from_evidence(node, &evidence)
        } else {
            None
        };
        // legacy 共享树节点上，并发写者存在时的越界结论仍有归属歧义；
        // 新节点进入 worktree 后恒为确定性越界。
        let isolation = match node.worktree_state {
            Some(WorktreeState::Ready | WorktreeState::Retained | WorktreeState::CleanupPending) => {
                WorktreeIsolation::Worktree
            }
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
            timeout_secs: NODE_TIMEOUT_SECS,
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
            nodes: facts,
        },
        probe_errors,
    ))
}

fn evidence_for_attempt(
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

fn payload_string_array(payload: &Value, key: &str) -> Vec<String> {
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
fn evidence_complete(acceptance: &Acceptance, evidence: &[EvidenceRecord]) -> bool {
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
fn verdict_from_evidence(node: &NodeRecord, evidence: &[EvidenceRecord]) -> Option<Verdict> {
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

fn append_evidence(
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

fn ensure_evidence(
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

fn summarize_acceptance(acceptance: &Acceptance, evidence: &[EvidenceRecord]) -> String {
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

struct WorkOrderBundle {
    text: String,
    audits: Vec<HandoffAudit>,
}

fn truncate_summary(value: &str, max_bytes: usize) -> String {
    if value.len() <= max_bytes {
        return value.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !value.is_char_boundary(end) {
        end -= 1;
    }
    value[..end].to_string()
}

fn build_work_order(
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
fn append_handoff_event(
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
fn acceptance_outcome(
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

fn dispatch_error_reason(error: &DispatchError) -> ReasonCode {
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

fn dispatch_error_detail(error: &DispatchError) -> String {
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

/// 节点证据的工作目录：worktree 节点用自己的树，legacy 节点用项目主树。
fn node_working_dir(project_root: &str, node: &NodeRecord) -> String {
    node.worktree_path
        .as_deref()
        .map(|path| worktree::join_project(project_root, path))
        .unwrap_or_else(|| project_root.to_string())
}

/// worktree 资源闸：数量硬闸拒绝派发；磁盘记账失败只做一次可见降级。
fn worktree_resource_gate(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &NodeRecord,
    project_root: &str,
    now: &str,
) -> Result<Option<WaitReason>, String> {
    let peers = store.nodes(&record.id)?;
    let active = peers
        .iter()
        .filter(|peer| {
            peer.key != node.key && peer.worktree_state.is_some_and(worktree::is_active_state)
        })
        .count() as u32;
    if worktree::count_limit_reached(active, record.worktree_max_count) {
        return Ok(Some(WaitReason::WorktreeLimit));
    }

    let mut total: u64 = 0;
    let mut unavailable = false;
    for peer in &peers {
        let Some(path) = peer.worktree_path.as_deref() else {
            continue;
        };
        let absolute = worktree::join_project(project_root, path);
        match ports.bytes_used(&absolute) {
            Ok(Some(bytes)) => total = total.saturating_add(bytes),
            Ok(None) | Err(_) => unavailable = true,
        }
    }
    if unavailable {
        // 磁盘记账不可用不是硬闸；只发一次事件，避免每轮重复刷 timeline。
        store.append_transition_event(
            &record.id,
            EventKind::Note,
            Some(&node.key),
            None,
            &format!("disk-usage-unavailable:{}", record.id),
            json!({ "reason": "disk-usage-unavailable", "detail": "worktree bytes are not measurable" }),
            now,
        )?;
    } else if worktree::bytes_limit_reached(Some(total), record.worktree_max_bytes) {
        return Ok(Some(WaitReason::WorktreeLimit));
    }
    Ok(None)
}

/// 派发前确保节点 worktree 就绪。
///
/// 返回 `true` 表示节点有独立 worktree，`false` 表示 legacy 共享树。
/// 创建 / 基线组装失败一律 fail-visible（`Err`），类型上不提供共享树回退。
fn ensure_node_worktree(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    project_root: &str,
    now: &str,
) -> Result<bool, (ReasonCode, String)> {
    if node.worktree_state == Some(WorktreeState::LegacySharedTree) {
        return Ok(false);
    }
    if matches!(
        node.worktree_state,
        Some(WorktreeState::Ready | WorktreeState::Retained)
    ) {
        return Ok(true);
    }
    let Some(base) = record.base_commit.as_deref().filter(|value| !value.is_empty()) else {
        // 老编排没有钉 base，只能沿用共享树；这是迁移兼容，不是新节点的回退路径。
        node.worktree_state = Some(WorktreeState::LegacySharedTree);
        store.put_node(node).map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
        append_event(
            store,
            &record.id,
            EventKind::Note,
            Some(&node.key),
            Some(node.attempt),
            json!({
                "reason": "worktree-legacy",
                "detail": "orchestration has no base commit",
            }),
            now,
        )
        .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
        return Ok(false);
    };
    let relative =
        worktree::worktree_path(&record.id, &node.key)
            .map_err(|detail| (ReasonCode::WorktreeCreateFailed, detail))?;
    let readonly = matches!(node.role, Role::Reviewer | Role::Observer);
    let listed = ports
        .list(project_root)
        .map_err(|detail| (ReasonCode::WorktreeCreateFailed, detail))?;
    if listed
        .iter()
        .any(|path| path.trim_end_matches('/').ends_with(&relative))
    {
        // 幂等认领：上一轮已经建过（或宿主重启后残留），直接复用。
        node.worktree_path = Some(relative);
        node.worktree_branch = worktree::branch_name(&record.id, &node.key, readonly);
        node.worktree_base = Some(base.to_string());
        node.worktree_state = Some(WorktreeState::Ready);
        store
            .put_node(node)
            .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
        return Ok(true);
    }

    let base_commit = if readonly {
        let mut snapshots = Vec::new();
        for dependency in &node.depends_on {
            let snapshot = match store.get_node(&record.id, dependency) {
                Ok(Some(dep)) if dep.status == NodeStatus::Succeeded => match dep
                    .worktree_path
                    .as_deref()
                {
                    Some(path) => ports
                        .snapshot_commit(&worktree::join_project(project_root, path))
                        .map_err(|detail| (ReasonCode::WorktreeCreateFailed, detail))?,
                    None => None,
                },
                Ok(_) => None,
                Err(detail) => return Err((ReasonCode::WorktreeCreateFailed, detail)),
            };
            snapshots.push(snapshot);
        }
        let merge_tree_supported = if snapshots.len() > 1 {
            let version = ports
                .git_version(project_root)
                .map_err(|detail| (ReasonCode::WorktreeBaseUnsupported, detail))?;
            worktree::supports_merge_tree(version)
        } else {
            true
        };
        match worktree::plan_readonly_base(&snapshots, base, merge_tree_supported) {
            Ok(worktree::ReadonlyBasePlan::Direct(commit)) => commit,
            Ok(worktree::ReadonlyBasePlan::Merge(commits)) => ports
                .merge_snapshot(project_root, &commits)
                .map_err(|detail| (ReasonCode::UpstreamConflict, detail))?,
            Err(reason) => {
                return Err((
                    reason,
                    "readonly base has multiple upstreams; upgrade git to >= 2.38 or use a single upstream"
                        .to_string(),
                ))
            }
        }
    } else {
        base.to_string()
    };

    let created = ports
        .create(&WorktreeSpec {
            project_root,
            orchestration_id: &record.id,
            node_key: &node.key,
            base_commit: &base_commit,
            readonly,
        })
        .map_err(|detail| (ReasonCode::WorktreeCreateFailed, detail))?;
    node.worktree_path = Some(created.path.clone());
    node.worktree_branch = created.branch.clone();
    node.worktree_base = Some(created.base.clone());
    node.worktree_state = Some(WorktreeState::Ready);
    store
        .put_node(node)
        .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
    append_event(
        store,
        &record.id,
        EventKind::WorktreeCreated,
        Some(&node.key),
        Some(node.attempt),
        json!({
            "path": created.path,
            "branch": created.branch,
            "base": created.base,
            "readonly": readonly,
        }),
        now,
    )
    .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
    Ok(true)
}

fn dispatch_node(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    attempt: u8,
    now: &str,
) -> Result<(), String> {
    if !matches!(node.status, NodeStatus::Pending | NodeStatus::Ready) {
        return Ok(());
    }
    let project = match ports.project(&record.project_id)? {
        Some(project) => project,
        None => {
            return fail_node(
                store,
                ports,
                &record.id,
                node,
                ReasonCode::RunStartFailed,
                false,
                now,
            )
        }
    };
    // worktree 数量/磁盘硬闸：只对新创建 worktree 的节点生效；
    // legacy 共享树与复用已建 worktree 的节点不占新增额度。
    if matches!(
        node.worktree_state,
        None | Some(WorktreeState::CleanupPending)
    ) {
        if let Some(reason) =
            worktree_resource_gate(store, ports, record, node, &project.working_dir, now)?
        {
            node.wait_reason = Some(reason);
            node.next_due_at = Some(now_ms(now)? + DUE_HEARTBEAT_MS);
            store.put_node(node)?;
            return Ok(());
        }
    }
    let use_worktree = match ensure_node_worktree(
        store,
        ports,
        record,
        node,
        &project.working_dir,
        now,
    ) {
        Ok(use_worktree) => use_worktree,
        Err((reason, detail)) => {
            append_event(
                store,
                &record.id,
                EventKind::Note,
                Some(&node.key),
                Some(node.attempt),
                json!({ "reason": reason.as_str(), "detail": detail }),
                now,
            )?;
            return fail_node(store, ports, &record.id, node, reason, true, now);
        }
    };
    let working_dir = if use_worktree {
        node_working_dir(&project.working_dir, node)
    } else {
        project.working_dir.clone()
    };
    if node.pre_snapshot.is_none() {
        match ports.git_status(&working_dir, GIT_SNAPSHOT_TIMEOUT_SECS) {
            Ok(snapshot) => node.pre_snapshot = Some(snapshot),
            Err(error) => {
                append_evidence(
                    store,
                    record,
                    node,
                    "note",
                    EvidenceKind::Note,
                    json!({ "reason": ReasonCode::EvidenceMissing.as_str(), "detail": error }),
                    now,
                )?;
                return fail_node(
                    store,
                    ports,
                    &record.id,
                    node,
                    ReasonCode::EvidenceMissing,
                    true,
                    now,
                );
            }
        }
    }

    node.status = NodeStatus::Dispatching;
    node.attempt = attempt;
    node.dispatched_at = Some(now.to_string());
    node.lease = if node.write_scope.is_empty() {
        None
    } else {
        Some(node.write_scope.clone())
    };
    node.task_row_created = false;
    node.command_id = None;
    node.failure_reason = None;
    node.retryable = true;
    node.verifying_started_at = None;
    node.cancel_requested_at = None;
    node.started_at = None;
    node.ended_at = None;
    store.put_node(node)?;

    let bundle = build_work_order(store, ports, record, node)?;
    let claimed = store.claim_dispatch(
        &record.id,
        &node.key,
        attempt,
        json!({ "attempt": attempt, "runId": node.run_id }),
        now,
    )?;
    let Some(claim) = claimed else {
        return Ok(());
    };
    append_handoff_event(store, record, node, &bundle.audits, now)?;
    let work_order = bundle.text;
    // 到限只发一次：幂等键绑定 `(dimension, used)`，重放不重复记事件。
    if claim.dispatches_used >= record.budget.max_dispatches {
        store.append_transition_event(
            &record.id,
            EventKind::BudgetDimension,
            None,
            None,
            &format!("budget_dimension:dispatches:{}", claim.dispatches_used),
            json!({
                "dimension": "dispatches",
                "used": claim.dispatches_used,
                "limit": record.budget.max_dispatches,
                "scope": "orchestration",
            }),
            now,
        )?;
    }

    if node.run_id.is_none() {
        node.control_command_id = None;
    }
    let request = DispatchRequest {
        project_id: &record.project_id,
        agent_id: &node.agent_id,
        profile: node.agent_snapshot.as_ref(),
        control_command_id: node.control_command_id,
        work_order: &work_order,
        run_id: node.run_id.as_deref(),
        task_row_created: node.task_row_created,
        command_id: node.command_id,
        dispatched_at_ms: ms(node.dispatched_at.as_deref()),
        now_ms: now_ms(now)?,
        bridge_timeout_ms: BRIDGE_TIMEOUT_MS,
    };
    let retry_at = now_ms(now)? + BRIDGE_TIMEOUT_MS;
    match dispatch::dispatch(ports, &request) {
        Ok(DispatchOutcome::WaitingForBridge { run_id }) => {
            node.run_id = Some(run_id);
            node.task_row_created = true;
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Ok(DispatchOutcome::WaitingForProfile { run_id, command_id }) => {
            node.run_id = Some(run_id);
            node.task_row_created = true;
            node.control_command_id = Some(command_id);
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Ok(DispatchOutcome::Sent { run_id, command_id })
        | Ok(DispatchOutcome::AlreadySent { run_id, command_id }) => {
            node.run_id = Some(run_id);
            node.command_id = Some(command_id);
            node.task_row_created = true;
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Err(error) => {
            fail_node(
                store,
                ports,
                &record.id,
                node,
                dispatch_error_reason(&error),
                true,
                now,
            )?;
        }
    }
    Ok(())
}

fn resume_dispatch(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    now: &str,
) -> Result<(), String> {
    if node.command_id.is_some() {
        return Ok(());
    }
    let bundle = build_work_order(store, ports, record, node)?;
    append_handoff_event(store, record, node, &bundle.audits, now)?;
    let work_order = bundle.text;
    let request = DispatchRequest {
        project_id: &record.project_id,
        agent_id: &node.agent_id,
        profile: node.agent_snapshot.as_ref(),
        control_command_id: node.control_command_id,
        work_order: &work_order,
        run_id: node.run_id.as_deref(),
        task_row_created: node.task_row_created,
        command_id: None,
        dispatched_at_ms: ms(node.dispatched_at.as_deref()),
        now_ms: now_ms(now)?,
        bridge_timeout_ms: BRIDGE_TIMEOUT_MS,
    };
    let retry_at = now_ms(now)? + BRIDGE_TIMEOUT_MS;
    match dispatch::dispatch(ports, &request) {
        Ok(DispatchOutcome::WaitingForBridge { run_id }) => {
            node.run_id = Some(run_id);
            node.task_row_created = true;
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Ok(DispatchOutcome::WaitingForProfile { run_id, command_id }) => {
            node.run_id = Some(run_id);
            node.task_row_created = true;
            node.control_command_id = Some(command_id);
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Ok(DispatchOutcome::Sent { run_id, command_id })
        | Ok(DispatchOutcome::AlreadySent { run_id, command_id }) => {
            node.run_id = Some(run_id);
            node.command_id = Some(command_id);
            node.task_row_created = true;
            // 已发出：下一到期点只做回执对账，不重发同一 work order。
            node.next_due_at = Some(retry_at);
            store.put_node(node)?;
        }
        Err(error) => {
            fail_node(
                store,
                ports,
                &record.id,
                node,
                dispatch_error_reason(&error),
                true,
                now,
            )?;
        }
    }
    Ok(())
}

fn apply_node_transition(
    store: &impl OrchStore,
    orchestration_id: &str,
    node: &mut NodeRecord,
    to: NodeStatus,
    reason: Option<ReasonCode>,
    now: &str,
) -> Result<(), String> {
    let kind = match to {
        NodeStatus::Ready => EventKind::NodeReady,
        NodeStatus::Running => EventKind::NodeRunning,
        NodeStatus::AwaitingInput => EventKind::AwaitingInput,
        NodeStatus::Verifying => EventKind::Verifying,
        NodeStatus::Succeeded => EventKind::NodeSucceeded,
        NodeStatus::Cancelled => EventKind::NodeCancelled,
        NodeStatus::Skipped => EventKind::NodeSkipped,
        NodeStatus::Blocked => EventKind::NodeBlocked,
        NodeStatus::Pending | NodeStatus::Dispatching | NodeStatus::Failed => EventKind::Note,
    };
    let transition_key = format!(
        "{}:{}:{}:{}",
        kind.as_str(),
        node.key,
        node.attempt,
        to.as_str()
    );
    let transition_seq = store.append_transition_event(
        orchestration_id,
        kind,
        Some(&node.key),
        Some(node.attempt),
        &transition_key,
        json!({
            "attempt": node.attempt,
            "to": to.as_str(),
            "reason": reason.map(|reason| reason.as_str()),
        }),
        now,
    )?;

    node.last_event_seq = Some(transition_seq);
    node.status = to;
    if to == NodeStatus::Running && node.started_at.is_none() {
        node.started_at = Some(now.to_string());
    }
    if to == NodeStatus::Verifying {
        node.verifying_started_at = Some(now.to_string());
    }
    if matches!(
        to,
        NodeStatus::Succeeded | NodeStatus::Cancelled | NodeStatus::Skipped
    ) {
        node.ended_at = Some(now.to_string());
        node.lease = None;
        node.failure_reason = None;
        if node.worktree_state == Some(WorktreeState::Ready) {
            node.worktree_state = Some(WorktreeState::Retained);
        }
    }
    if to == NodeStatus::Blocked {
        node.failure_reason = reason;
    }
    store.put_node(node)?;
    // 成功迁移（含自动重试成功）才释放下游：安排 Retry 时上游还没成功，
    // 提前释放会让下游拿到空 handoff。
    if to == NodeStatus::Succeeded {
        let mut nodes = store.nodes(orchestration_id)?;
        let released = release_blocked_downstream(&mut nodes, &node.key);
        for blocked in nodes
            .iter()
            .filter(|candidate| released.contains(&candidate.key))
        {
            store.put_node(blocked)?;
            append_event(
                store,
                orchestration_id,
                EventKind::NodeReady,
                Some(&blocked.key),
                Some(blocked.attempt),
                json!({ "reason": "dependency-retried", "upstream": node.key }),
                now,
            )?;
        }
    }
    Ok(())
}

/// 释放因上游失败而阻塞的整条下游链。
///
/// 返回被释放的节点键（不含 `upstream` 自身）。只处理
/// `Blocked && failure_reason == DependencyFailed` 且依赖链可达 `upstream`
/// 的节点；释放后节点回到 `Pending`，由下一轮调度重新置 Ready。
fn release_blocked_downstream(nodes: &mut [NodeRecord], upstream: &str) -> Vec<String> {
    let mut released: Vec<String> = vec![upstream.to_string()];
    loop {
        let before = released.len();
        for node in nodes.iter_mut() {
            if node.status == NodeStatus::Blocked
                && node.failure_reason == Some(ReasonCode::DependencyFailed)
                && !released.contains(&node.key)
                && node.depends_on.iter().any(|dep| released.contains(dep))
            {
                node.status = NodeStatus::Pending;
                node.failure_reason = None;
                node.ended_at = None;
                released.push(node.key.clone());
            }
        }
        if released.len() == before {
            break;
        }
    }
    released.into_iter().skip(1).collect()
}

/// 节点失败前收敛仍存活的 run。
///
/// `fail_node` 会释放租约；若旧进程还在写，resume 后重叠写集的节点就能与它
/// 并发——恰好是租约要防的场景（H4）。收敛失败不阻塞状态机，但逐条落事件。
fn converge_failed_run(ports: &impl RuntimePort, node: &NodeRecord) -> Vec<String> {
    let Some(run_id) = node.run_id.as_deref() else {
        return Vec::new();
    };
    let mut warnings = Vec::new();
    let active = match ports.run_active(run_id) {
        Ok(active) => active,
        Err(error) => {
            warnings.push(format!("run-active probe failed: {error}"));
            true
        }
    };
    if !active {
        return warnings;
    }
    for (action, result) in [
        ("converge_task", ports.converge_task(run_id, "node-failed")),
        ("interrupt", ports.interrupt(run_id)),
        ("close", ports.close(run_id)),
    ] {
        if let Err(error) = result {
            warnings.push(format!("{action}: {error}"));
        }
    }
    warnings
}

fn fail_node(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    orchestration_id: &str,
    node: &mut NodeRecord,
    reason: ReasonCode,
    retryable: bool,
    now: &str,
) -> Result<(), String> {
    let converge_warnings = converge_failed_run(ports, node);
    let transition_key = format!(
        "{}:{}:{}:failed",
        EventKind::NodeFailed.as_str(),
        node.key,
        node.attempt
    );
    let transition_seq = store.append_transition_event(
        orchestration_id,
        EventKind::NodeFailed,
        Some(&node.key),
        Some(node.attempt),
        &transition_key,
        json!({
            "attempt": node.attempt,
            "to": NodeStatus::Failed.as_str(),
            "reason": reason.as_str(),
            "retryClass": reason.retry_class().as_str(),
            "retryable": retryable,
            "runConvergeWarnings": converge_warnings,
        }),
        now,
    )?;
    node.last_event_seq = Some(transition_seq);
    node.status = NodeStatus::Failed;
    node.retryable = retryable;
    node.failure_reason = Some(reason);
    node.ended_at = Some(now.to_string());
    node.lease = None;
    if node.worktree_state == Some(WorktreeState::Ready) {
        node.worktree_state = Some(WorktreeState::Retained);
    }
    store.put_node(node)?;
    Ok(())
}

/// 安排下一次退避尝试：失败事实由 [`fail_node`] 先落库，这里把节点放回 Ready。
///
/// 退避期间不占活跃槽；`next_due_at` 到点前调度不再派发，也不进入 Pausing。
fn apply_retry(
    store: &impl OrchStore,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    attempt: u8,
    delay_ms: i64,
    reason: ReasonCode,
    now: &str,
) -> Result<(), String> {
    let transition_key = format!("retry_scheduled:{}:{}", node.key, attempt);
    let transition_seq = store.append_transition_event(
        &record.id,
        EventKind::RetryScheduled,
        Some(&node.key),
        Some(attempt),
        &transition_key,
        json!({
            "fromAttempt": node.attempt,
            "toAttempt": attempt,
            "retryOf": node.attempt,
            "reason": reason.as_str(),
            "retryClass": reason.retry_class().as_str(),
            "backoffMs": delay_ms,
        }),
        now,
    )?;
    node.last_event_seq = Some(transition_seq);
    node.status = NodeStatus::Ready;
    node.run_id = None;
    node.command_id = None;
    node.control_command_id = None;
    node.task_row_created = false;
    node.pre_snapshot = None;
    // 超限授予跟随 attempt 保留：force 后自动重试可走到 maxAttempts+1。
    node.retry_class = Some(reason.retry_class());
    node.failure_reason = None;
    node.retryable = true;
    node.dispatched_at = None;
    node.verifying_started_at = None;
    node.cancel_requested_at = None;
    node.started_at = None;
    node.ended_at = None;
    node.lease = None;
    node.wait_reason = Some(WaitReason::Backoff);
    node.next_due_at = Some(now_ms(now)?.saturating_add(delay_ms));
    store.put_node(node)?;
    Ok(())
}

fn apply_orchestration_transition(
    store: &impl OrchStore,
    record: &mut OrchestrationRecord,
    to: OrchestrationStatus,
    reason: Option<ReasonCode>,
    now: &str,
) -> Result<(), String> {
    record.status = to;
    record.updated_at = now.to_string();
    if let Some(reason) = reason {
        record.failure_reason = Some(reason);
    }
    if is_terminal(to) {
        record.ended_at = Some(now.to_string());
    }
    let kind = match to {
        OrchestrationStatus::Running => EventKind::Resumed,
        OrchestrationStatus::Pausing => EventKind::Pausing,
        OrchestrationStatus::Paused => EventKind::Paused,
        OrchestrationStatus::Cancelling => EventKind::Cancelling,
        OrchestrationStatus::Cancelled => EventKind::Cancelled,
        OrchestrationStatus::Completed => EventKind::Completed,
        OrchestrationStatus::Failed => EventKind::Failed,
        OrchestrationStatus::BudgetExhausted => EventKind::BudgetExhausted,
        OrchestrationStatus::Draft
        | OrchestrationStatus::Planning
        | OrchestrationStatus::AwaitingApproval => EventKind::Note,
    };
    let transition_key = format!("{}:orchestration:{}", kind.as_str(), to.as_str());
    store.append_transition_event(
        &record.id,
        kind,
        None,
        None,
        &transition_key,
        json!({
            "to": to.as_str(),
            "reason": reason.map(|reason| reason.as_str()),
        }),
        now,
    )?;
    store.put(record)?;
    Ok(())
}

fn cancel_node(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    now: &str,
) -> Result<(), String> {
    let Some(run_id) = node.run_id.clone() else {
        node.status = NodeStatus::Cancelled;
        node.ended_at = Some(now.to_string());
        node.lease = None;
        store.put_node(node)?;
        append_event(
            store,
            &record.id,
            EventKind::NodeCancelled,
            Some(&node.key),
            Some(node.attempt),
            json!({ "attempt": node.attempt, "reason": "no-run" }),
            now,
        )?;
        return Ok(());
    };
    let now_ms = now_ms(now)?;
    // `cancel` 不再把宿主动作失败上抛：run 已回收 / 无 PTY / 宿主重启是常态，
    // 每个 tick 都报错会让编排永久停在 Cancelling（H3）。失败落事件但继续收敛。
    let outcome = dispatch::cancel(
        ports,
        &run_id,
        ms(node.cancel_requested_at.as_deref()),
        now_ms,
    );
    match outcome {
        CancelOutcome::Interrupted => {
            node.cancel_requested_at = Some(now.to_string());
            store.put_node(node)?;
        }
        CancelOutcome::Degraded {
            action,
            detail,
            closed: false,
        } => {
            // 中断失败也要写下时间，否则下一 tick 又会重走 interrupt，永远
            // 升级不到 close；宽限期内照常收敛。
            node.cancel_requested_at = Some(now.to_string());
            store.put_node(node)?;
            append_event(
                store,
                &record.id,
                EventKind::Note,
                Some(&node.key),
                Some(node.attempt),
                json!({
                    "reason": "cancel-degraded",
                    "action": action,
                    "detail": detail,
                }),
                now,
            )?;
        }
        CancelOutcome::WaitingForGrace => {}
        CancelOutcome::Closed => mark_cancelled(store, &record.id, node, "closed", None, now)?,
        CancelOutcome::Degraded {
            action,
            detail,
            closed: true,
        } => {
            // close 失败通常意味着 run 早已被回收：视为已收敛，但把失败写进
            // 节点事件，不静默当成功。
            mark_cancelled(store, &record.id, node, action, Some(&detail), now)?
        }
    }
    Ok(())
}

fn mark_cancelled(
    store: &impl OrchStore,
    orchestration_id: &str,
    node: &mut NodeRecord,
    reason: &str,
    detail: Option<&str>,
    now: &str,
) -> Result<(), String> {
    let transition_key = format!(
        "{}:{}:{}:cancelled",
        EventKind::NodeCancelled.as_str(),
        node.key,
        node.attempt
    );
    let transition_seq = store.append_transition_event(
        orchestration_id,
        EventKind::NodeCancelled,
        Some(&node.key),
        Some(node.attempt),
        &transition_key,
        json!({
            "attempt": node.attempt,
            "to": NodeStatus::Cancelled.as_str(),
            "reason": reason,
            "detail": detail,
        }),
        now,
    )?;
    node.last_event_seq = Some(transition_seq);
    node.status = NodeStatus::Cancelled;
    node.ended_at = Some(now.to_string());
    node.lease = None;
    store.put_node(node)?;
    Ok(())
}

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
fn mark_legacy_execution(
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

fn recover_one(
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
            run_state,
            bridge_online,
            send_acknowledged: node.command_id.is_some(),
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
            RecoveryDecision::MarkFailed {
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

// ==================== 自动计划（planner run） ====================

/// 专用编排 skill：静态契约住 `skill/orchestration-planner.md`（可单独评审 / 演进），
/// 动态 roster 与任务在调用时拼在后面。skill 是「让 AI 编排」的唯一指令真源，
/// Rust 里不再复制一份 JSON schema。
const PLANNER_SKILL: &str = include_str!("skill/orchestration-planner.md");

fn planner_roster(profiles: &[AgentProfile]) -> Value {
    let agents: Vec<Value> = profiles
        .iter()
        .filter(|profile| profile.enabled && crate::run::bridge::supports_bridge(&profile.cli))
        .map(|profile| {
            json!({
                "id": profile.id,
                "name": profile.name,
                "cli": profile.cli,
                "model": profile.model,
                "thinkingLevel": profile.thinking_level,
                "tags": profile.tags,
                "specialties": profile.specialties,
                "description": profile.description,
            })
        })
        .collect();
    json!({ "agents": agents })
}

fn planner_prompt(record: &OrchestrationRecord, profiles: &[AgentProfile]) -> String {
    let roster = serde_json::to_string_pretty(&planner_roster(profiles))
        .unwrap_or_else(|_| "{\"agents\":[]}".to_string());
    format!(
        "[BEDCODE ORCHESTRATION SKILL v1]\n\
         {PLANNER_SKILL}\n\n\
         [ROSTER]\n{roster}\n\n\
         [TASK]\n\
         title: {}\n\
         goal: {}\n",
        record.title, record.goal
    )
}

fn truncate_planner_output(text: &str) -> String {
    if text.len() <= PLANNER_OUTPUT_MAX_BYTES {
        return text.to_string();
    }
    let mut end = PLANNER_OUTPUT_MAX_BYTES;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…[truncated]", &text[..end])
}

/// 从模型输出提取计划 JSON：剥代码围栏 → 首个 `{` 到最后一个 `}`。
fn extract_plan(text: &str) -> Option<Plan> {
    let trimmed = text.trim();
    let unfenced = if trimmed.starts_with("```") {
        let body = trimmed
            .split_once('\n')
            .map(|(_, body)| body)
            .unwrap_or(trimmed);
        body.rsplit_once("```")
            .map(|(body, _)| body)
            .unwrap_or(body)
            .trim()
    } else {
        trimmed
    };
    let start = unfenced.find('{')?;
    let end = unfenced.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str(&unfenced[start..=end]).ok()
}

fn close_planner_run(ports: &impl RuntimePort, record: &mut OrchestrationRecord) {
    if let Some(run_id) = record.planner_run_id.clone() {
        let _ = ports.close(&run_id);
    }
    record.planner_command_id = None;
    record.planner_control_command_id = None;
    record.planner_dispatched_at = None;
}

fn planner_fail(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    reason: ReasonCode,
    detail: &str,
    now: &str,
) -> Result<(), String> {
    record.status = OrchestrationStatus::Draft;
    record.failure_reason = Some(reason);
    record.updated_at = now.to_string();
    close_planner_run(ports, record);
    store.put(record)?;
    append_event(
        store,
        &record.id,
        EventKind::Note,
        None,
        None,
        json!({ "status": "draft", "reason": reason.as_str(), "detail": detail }),
        now,
    )?;
    Ok(())
}

fn finish_planner_output(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    text: &str,
    now: &str,
) -> Result<(), String> {
    let Some(mut plan) = extract_plan(text) else {
        // 非法输出只记错误退回 Draft：上一版可用计划与节点投影保留，
        // 用户仍可从旧计划批准执行或手动编辑。
        record.plan_error = Some(vec![PlanError {
            code: PlanErrorCode::PlannerInvalidJson.as_str().to_string(),
            node_key: None,
            message: "planner output is not a valid plan JSON object".to_string(),
        }]);
        record.planner_output = Some(truncate_planner_output(text));
        return planner_fail(
            store,
            ports,
            record,
            ReasonCode::PlannerInvalidJson,
            "planner output is not a valid plan JSON object",
            now,
        );
    };

    let profiles = ports.agent_profiles()?;
    let bind_errors = plan::bind_agents(&mut plan, &profiles);
    let validation = if bind_errors.is_empty() {
        plan::validate(&plan, PlanMode::Auto)
    } else {
        Err(bind_errors)
    };
    match validation {
        Ok(()) => {
            record.plan = Some(plan.clone());
            // 重规划可能复用节点键：旧 attempt 的证据与派发占位必须清除。
            store.reset_execution_plane(&record.id)?;
            store.replace_nodes(&record.id, &nodes_from_plan(&record.id, &plan))?;
            record.status = OrchestrationStatus::AwaitingApproval;
            record.plan_error = None;
            record.planner_output = None;
            record.failure_reason = None;
            record.max_parallel = plan.max_parallel;
            record.budget.max_dispatches = max_dispatches(&plan);
            record.updated_at = now.to_string();
            close_planner_run(ports, record);
            store.put(record)?;
            append_event(
                store,
                &record.id,
                EventKind::PlanSaved,
                None,
                None,
                json!({ "planRev": record.plan_rev, "source": "planner" }),
                now,
            )?;
            if record.require_approval {
                return Ok(());
            }
            // 参数化的人工确认：关闭时校验通过即自动批准并尝试开始；开始检查
            //（工作树脏 / CLI 未装）失败则退回 awaiting-approval，计划不丢。
            record.approved_at = Some(now.to_string());
            record.approved_plan_rev = Some(record.plan_rev);
            record.updated_at = now.to_string();
            store.put(record)?;
            append_event(
                store,
                &record.id,
                EventKind::Approved,
                None,
                None,
                json!({ "planRev": record.plan_rev, "source": "auto" }),
                now,
            )?;
            match begin_execution(store, ports, record, &plan, now) {
                Ok(()) => Ok(()),
                Err(error) => {
                    let reason = error
                        .split(':')
                        .next()
                        .and_then(ReasonCode::from_wire)
                        .unwrap_or(ReasonCode::AutoStartFailed);
                    record.status = OrchestrationStatus::AwaitingApproval;
                    record.failure_reason = Some(reason);
                    record.updated_at = now.to_string();
                    store.put(record)?;
                    append_event(
                        store,
                        &record.id,
                        EventKind::Note,
                        None,
                        None,
                        json!({
                            "status": "awaiting-approval",
                            "reason": reason.as_str(),
                            "detail": error,
                            "source": "auto-start",
                        }),
                        now,
                    )?;
                    Ok(())
                }
            }
        }
        Err(errors) => {
            record.plan = Some(plan);
            store.reset_execution_plane(&record.id)?;
            store.replace_nodes(&record.id, &[])?;
            record.status = OrchestrationStatus::Draft;
            record.plan_error = Some(errors);
            record.planner_output = Some(truncate_planner_output(text));
            record.updated_at = now.to_string();
            close_planner_run(ports, record);
            store.put(record)?;
            append_event(
                store,
                &record.id,
                EventKind::PlanInvalid,
                None,
                None,
                json!({ "planRev": record.plan_rev, "source": "planner" }),
                now,
            )?;
            Ok(())
        }
    }
}

fn tick_planner(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &mut OrchestrationRecord,
    now: &str,
) -> Result<(), String> {
    let Some(run_id) = record.planner_run_id.clone() else {
        return planner_fail(
            store,
            ports,
            record,
            ReasonCode::PlannerFailed,
            "planner run id is missing",
            now,
        );
    };

    if record.planner_command_id.is_none() {
        let profiles = ports.agent_profiles()?;
        let work_order = planner_prompt(record, &profiles);
        let agent = record
            .planner_agent_id
            .as_deref()
            .ok_or_else(|| fail(ReasonCode::PlannerFailed, "planner CLI is missing"))?;
        let request = DispatchRequest {
            project_id: &record.project_id,
            agent_id: agent,
            profile: record.planner_agent.as_ref(),
            control_command_id: record.planner_control_command_id,
            work_order: &work_order,
            run_id: Some(&run_id),
            task_row_created: record.planner_task_row_created,
            command_id: None,
            dispatched_at_ms: ms(record.planner_dispatched_at.as_deref()),
            now_ms: now_ms(now)?,
            bridge_timeout_ms: BRIDGE_TIMEOUT_MS,
        };
        return match dispatch::dispatch(ports, &request) {
            Ok(DispatchOutcome::WaitingForBridge { .. }) => Ok(()),
            Ok(DispatchOutcome::WaitingForProfile { command_id, .. }) => {
                record.planner_control_command_id = Some(command_id);
                record.updated_at = now.to_string();
                store.put(record)?;
                Ok(())
            }
            Ok(DispatchOutcome::Sent { command_id, .. })
            | Ok(DispatchOutcome::AlreadySent { command_id, .. }) => {
                record.planner_command_id = Some(command_id);
                record.updated_at = now.to_string();
                store.put(record)?;
                Ok(())
            }
            Err(error) => planner_fail(
                store,
                ports,
                record,
                dispatch_error_reason(&error),
                &dispatch_error_detail(&error),
                now,
            ),
        };
    }

    match ports.task_status(&run_id)? {
        Some(TaskStatus::Completed) => {
            let text = ports.last_assistant_text(&run_id)?.unwrap_or_default();
            finish_planner_output(store, ports, record, &text, now)
        }
        Some(TaskStatus::Interrupted) => planner_fail(
            store,
            ports,
            record,
            ReasonCode::AgentInterrupted,
            "planner run was interrupted",
            now,
        ),
        _ => {
            let current = now_ms(now)?;
            if let Some(dispatched) = ms(record.planner_dispatched_at.as_deref()) {
                if current - dispatched > (PLANNER_TIMEOUT_SECS as i64) * 1000 {
                    return planner_fail(
                        store,
                        ports,
                        record,
                        ReasonCode::TaskTimeout,
                        "planner run exceeded its wall clock",
                        now,
                    );
                }
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests;
