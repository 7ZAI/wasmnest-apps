//! 编排 wire 类型：计划、状态、动作、证据。序列化形状即前后端契约。

use serde::{Deserialize, Serialize};

macro_rules! vocabulary {
    ($ty:ty; $($variant:ident => $wire:literal),+ $(,)?) => {
        impl $ty {
            pub(crate) const ALL: &'static [Self] = &[$(Self::$variant),+];

            pub(crate) fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $wire),+
                }
            }

            #[allow(dead_code)]
            pub(crate) fn from_wire(value: &str) -> Option<Self> {
                Self::ALL
                    .iter()
                    .copied()
                    .find(|variant| variant.as_str() == value)
            }
        }
    };
}

/// 计划契约版本：v2 起节点持 `agentRef` + 派发快照（v1 的裸 CLI `agentId` 已退役）。
pub(crate) const PLAN_VERSION: u32 = 2;
pub(crate) const MAX_NODES: usize = 20;
pub(crate) const MAX_PARALLEL: u8 = 4;
pub(crate) const MAX_ATTEMPTS: u8 = 3;

/// 计划缺省重试上限：默认配置下必须允许自动重试发生。
pub(crate) const DEFAULT_MAX_ATTEMPTS: u8 = 2;

/// 运行上限默认值：`meta.defaults` 与运行期有效值共用同一组常量。
pub(crate) const DEFAULT_NODE_TIMEOUT_SECS: u64 = 1800;
pub(crate) const DEFAULT_BRIDGE_TIMEOUT_SECS: u64 = 20;
pub(crate) const DEFAULT_VERIFY_WINDOW_SECS: u64 = 600;
pub(crate) const DEFAULT_GATE_TIMEOUT_SECS: u64 = 900;
pub(crate) const DEFAULT_MAX_WALL_SECS: u64 = 7200;
pub(crate) const DEFAULT_PARALLEL: u8 = 2;
pub(crate) const DEFAULT_FORK_SESSIONS: u32 = 1;

// ==================== P2 预留（仅规格，不暴露命令） ====================

/// P2 运行时 spawn 的开关：默认关闭，命令面不暴露 spawn。
pub(crate) const SPAWN_ENABLED: bool = false;

/// 任务板端口桩：本期只定义契约，不实现、不注册命令。
#[allow(dead_code)]
pub(crate) trait TaskBoardPort {
    /// 子节点写集必须是父节点允许范围的子集；违反时拒绝，不做静默裁剪。
    fn spawn(
        &self,
        parent_node_key: &str,
        child_key: &str,
        write_scope: &[String],
    ) -> Result<(), String>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SpawnLimits {
    pub max_children: u8,
    pub max_depth: u8,
}

/// Workflow 脚本能力 / 上限声明（P2 编译器接入前只用于拒绝形状）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WorkflowCapabilities {
    pub max_nodes: u32,
    pub max_edges: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct WorkflowLimits {
    pub max_nodes: u32,
    pub max_edges: u32,
    pub max_depth: u32,
}

/// 未读状态预留位：契约存在，本期不落库、不出现在响应字段里。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct MarkSeenRequest {
    pub orchestration_id: &'static str,
    pub seen: bool,
}

fn default_max_parallel() -> u8 {
    2
}

fn default_max_attempts() -> u8 {
    DEFAULT_MAX_ATTEMPTS
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum PlanMode {
    Manual,
    Auto,
}

impl PlanMode {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            PlanMode::Manual => "manual",
            PlanMode::Auto => "auto",
        }
    }

    pub(crate) fn from_wire(value: &str) -> Option<Self> {
        match value {
            "manual" => Some(PlanMode::Manual),
            "auto" => Some(PlanMode::Auto),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Plan {
    pub version: u32,
    pub title: String,
    pub goal: String,
    #[serde(default = "default_max_parallel")]
    pub max_parallel: u8,
    #[serde(default)]
    pub nodes: Vec<PlanNode>,
    /// 计划级默认门控策略；缺省沿用编排当前值。
    #[serde(default)]
    pub gate_policy: Option<GatePolicy>,
    /// 计划级默认上下文模式；节点可覆盖。
    #[serde(default)]
    pub context_mode: Option<ContextMode>,
    /// 计划级预算 / 超时覆盖。
    #[serde(default)]
    pub limits: Option<PlanLimits>,
    /// 公平调度参数（优先级 / 权重）。
    #[serde(default)]
    pub scheduling: Option<Scheduling>,
    /// P2 预留：Workflow 脚本源码。本期只接受已编译好的 Plan，
    /// 收到脚本字段必须显性拒绝，不做静默忽略。
    #[serde(default)]
    pub workflow: Option<serde_json::Value>,
}

/// 计划可覆盖的运行上限；未给出的项沿用默认值。
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PlanLimits {
    #[serde(default)]
    pub wall_secs: Option<u64>,
    #[serde(default)]
    pub dispatches: Option<u32>,
    #[serde(default)]
    pub node_timeout_secs: Option<u64>,
    #[serde(default)]
    pub bridge_timeout_secs: Option<u64>,
    #[serde(default)]
    pub verify_window_secs: Option<u64>,
    #[serde(default)]
    pub backoff_ms: Option<Vec<i64>>,
    #[serde(default)]
    pub max_parallel: Option<u8>,
    #[serde(default)]
    pub fork_sessions: Option<u32>,
    #[serde(default)]
    pub gate_timeout_secs: Option<u64>,
}

/// 跨编排公平调度参数；范围由计划校验与运行期设置共同守护。
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Scheduling {
    #[serde(default)]
    pub priority: Option<i32>,
    #[serde(default)]
    pub weight: Option<u32>,
}

/// 派发快照：计划批准 / 节点派发时对池成员的只读拷贝。
///
/// 快照是执行期的**唯一权威**：池成员在批准后被编辑 / 删除，已批准计划仍按
/// 快照执行，不会半路换模型或换 CLI；未批准的旧计划在下一次校验时显性报错。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgentSnapshot {
    pub profile_id: String,
    pub name: String,
    pub cli: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub thinking_level: Option<String>,
    /// ACP adapter 的批准版本（非 ACP agent 为 null）；派发时以实际探针
    /// 与该版本比对，漂移即失败，不换用别的 adapter。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adapter_version: Option<String>,
}

impl AgentSnapshot {
    /// 是否需要在派发前应用运行内模型 / 思考等级。
    pub(crate) fn has_control(&self) -> bool {
        self.model.is_some() || self.thinking_level.is_some()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PlanNode {
    pub key: String,
    pub title: String,
    pub role: Role,
    /// 池成员 id（不是 CLI；CLI 在派发快照里）
    pub agent_ref: String,
    /// 服务端校验 / 批准时填入；planner 输出不需要带
    #[serde(default)]
    pub agent: Option<AgentSnapshot>,
    pub prompt: String,
    /// 编排 Agent 的选人理由（自动计划必填项的展示面；手动计划可空）
    #[serde(default)]
    pub match_reason: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default)]
    pub write_scope: Vec<String>,
    pub acceptance: Acceptance,
    #[serde(default = "default_max_attempts")]
    pub max_attempts: u8,
    /// 节点级上下文模式；缺省沿用计划 / 编排默认。
    #[serde(default)]
    pub context_mode: Option<ContextMode>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Role {
    Planner,
    Coder,
    Reviewer,
    Observer,
    Custom,
}

vocabulary!(Role;
    Planner => "planner",
    Coder => "coder",
    Reviewer => "reviewer",
    Observer => "observer",
    Custom => "custom",
);

/// 交互门控自动放行策略。默认关闭；`all` 必须显式二次确认。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GatePolicy {
    #[default]
    Off,
    Readonly,
    All,
}

vocabulary!(GatePolicy;
    Off => "off",
    Readonly => "readonly",
    All => "all",
);

/// 下游节点获取上下文的模式：独立新会话或从上游 fork。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ContextMode {
    #[default]
    Fresh,
    Fork,
}

vocabulary!(ContextMode;
    Fresh => "fresh",
    Fork => "fork",
);

/// 节点工作树生命周期状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum WorktreeState {
    Ready,
    Retained,
    CleanupPending,
    LegacySharedTree,
}

vocabulary!(WorktreeState;
    Ready => "ready",
    Retained => "retained",
    CleanupPending => "cleanup-pending",
    LegacySharedTree => "legacy-shared-tree",
);

/// 节点当前等待原因；不写到期时间，只解释「为什么还没派发」。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum WaitReason {
    Quota,
    Scope,
    Deps,
    Gate,
    Budget,
    WorktreeLimit,
    Backoff,
    LegacyNoGate,
}

vocabulary!(WaitReason;
    Quota => "quota",
    Scope => "scope",
    Deps => "deps",
    Gate => "gate",
    Budget => "budget",
    WorktreeLimit => "worktree-limit",
    Backoff => "backoff",
    LegacyNoGate => "legacy-no-gate",
);

/// 失败原因的重试分类：未知原因不自动重试，交给人工裁决。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum RetryClass {
    Never,
    Transient,
    Unknown,
}

vocabulary!(RetryClass;
    Never => "never",
    Transient => "transient",
    Unknown => "unknown",
);

/// 交互门控生命周期。open 是唯一会阻塞下游的状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GateStatus {
    Open,
    Answered,
    Expired,
    Cancelled,
}

vocabulary!(GateStatus;
    Open => "open",
    Answered => "answered",
    Expired => "expired",
    Cancelled => "cancelled",
);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub(crate) enum Acceptance {
    None,
    Command {
        command: Vec<String>,
        #[serde(default)]
        cwd: Option<String>,
        #[serde(default)]
        timeout_sec: Option<u64>,
    },
    Verdict {
        #[serde(default)]
        timeout_sec: Option<u64>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum OrchestrationStatus {
    Draft,
    Planning,
    AwaitingApproval,
    Running,
    Pausing,
    Paused,
    Cancelling,
    Cancelled,
    Completed,
    Failed,
    BudgetExhausted,
}

vocabulary!(OrchestrationStatus;
    Draft => "draft",
    Planning => "planning",
    AwaitingApproval => "awaiting-approval",
    Running => "running",
    Pausing => "pausing",
    Paused => "paused",
    Cancelling => "cancelling",
    Cancelled => "cancelled",
    Completed => "completed",
    Failed => "failed",
    BudgetExhausted => "budget-exhausted",
);

/// 删除门禁：未开始执行（草稿 / 待批准）或已结束的编排可整体删除。
///
/// 在途编排（规划中 / 执行中 / 暂停 / 取消中）必须先取消：取消会收敛节点与
/// 运行中的 run，直接删除会留下无人回收的派发记录与工作树。
impl OrchestrationStatus {
    pub(crate) fn deletable(self) -> bool {
        matches!(
            self,
            Self::Draft
                | Self::AwaitingApproval
                | Self::Cancelled
                | Self::Completed
                | Self::Failed
                | Self::BudgetExhausted
        )
    }
}

/// 任务域回合状态（只读观察面，不归编排所有）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TaskStatus {
    InProgress,
    Asking,
    Retrying,
    Completed,
    Interrupted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum NodeStatus {
    Pending,
    Ready,
    Dispatching,
    Running,
    AwaitingInput,
    Verifying,
    Succeeded,
    Failed,
    Cancelled,
    Skipped,
    Blocked,
}

vocabulary!(NodeStatus;
    Pending => "pending",
    Ready => "ready",
    Dispatching => "dispatching",
    Running => "running",
    AwaitingInput => "awaiting-input",
    Verifying => "verifying",
    Succeeded => "succeeded",
    Failed => "failed",
    Cancelled => "cancelled",
    Skipped => "skipped",
    Blocked => "blocked",
);

/// fail-visible reason 词表：协议值是 kebab-case，UI 文案按 key 映射。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ReasonCode {
    AgentUnsupported,
    AgentNotReady,
    AgentProfileFailed,
    AutoStartFailed,
    ProjectNotGit,
    WorkingTreeDirty,
    ProjectTrustRequired,
    WorktreeProjectDirty,
    WorktreeCreateFailed,
    WorktreeSnapshotFailed,
    WorktreeBaseUnsupported,
    UpstreamConflict,
    BridgeOffline,
    RunStartFailed,
    SendFailed,
    DispatchUnknown,
    StatusUnknown,
    TaskTimeout,
    AgentInterrupted,
    PermissionWaiting,
    ScopeViolation,
    AcceptanceFailed,
    EvidenceMissing,
    PlanInvalid,
    PlannerFailed,
    PlannerInvalidJson,
    QuotaWait,
    BudgetExceeded,
    DeadlockSuspected,
    ApprovalRequired,
    DependencyFailed,
    NodeFailed,
    RunEnded,
    NotRetryable,
    AttemptsExhausted,
    ForceAttemptFailed,
    ForkSessionsExhausted,
    ForkUnavailable,
    GateMissing,
    GateTimeout,
    CheckpointDisabled,
    CheckpointMissing,
    LimitsInvalid,
    SchedulingInvalid,
    DeleteNotAllowed,
}

vocabulary!(ReasonCode;
    AgentUnsupported => "agent-unsupported",
    AgentNotReady => "agent-not-ready",
    AgentProfileFailed => "agent-profile-failed",
    AutoStartFailed => "auto-start-failed",
    ProjectNotGit => "project-not-git",
    WorkingTreeDirty => "working-tree-dirty",
    ProjectTrustRequired => "project-trust-required",
    WorktreeProjectDirty => "worktree-project-dirty",
    WorktreeCreateFailed => "worktree-create-failed",
    WorktreeSnapshotFailed => "worktree-snapshot-failed",
    WorktreeBaseUnsupported => "worktree-base-unsupported",
    UpstreamConflict => "upstream-conflict",
    BridgeOffline => "bridge-offline",
    RunStartFailed => "run-start-failed",
    SendFailed => "send-failed",
    DispatchUnknown => "dispatch-unknown",
    StatusUnknown => "status-unknown",
    TaskTimeout => "task-timeout",
    AgentInterrupted => "agent-interrupted",
    PermissionWaiting => "permission-waiting",
    ScopeViolation => "scope-violation",
    AcceptanceFailed => "acceptance-failed",
    EvidenceMissing => "evidence-missing",
    PlanInvalid => "plan-invalid",
    PlannerFailed => "planner-failed",
    PlannerInvalidJson => "planner-invalid-json",
    QuotaWait => "quota-wait",
    BudgetExceeded => "budget-exceeded",
    DeadlockSuspected => "deadlock-suspected",
    ApprovalRequired => "approval-required",
    DependencyFailed => "dependency-failed",
    NodeFailed => "node-failed",
    RunEnded => "run-ended",
    NotRetryable => "not-retryable",
    AttemptsExhausted => "attempts-exhausted",
    ForceAttemptFailed => "force-attempt-failed",
    ForkSessionsExhausted => "fork-sessions-exhausted",
    ForkUnavailable => "fork-unavailable",
    GateMissing => "gate-missing",
    GateTimeout => "gate-timeout",
    CheckpointDisabled => "checkpoint-disabled",
    CheckpointMissing => "checkpoint-missing",
    LimitsInvalid => "limits-invalid",
    SchedulingInvalid => "scheduling-invalid",
    DeleteNotAllowed => "delete-not-allowed",
);

impl ReasonCode {
    /// 原因码的默认重试分类；未知原因不自动重试。
    pub(crate) fn retry_class(self) -> RetryClass {
        match self {
            ReasonCode::BridgeOffline
            | ReasonCode::TaskTimeout
            | ReasonCode::EvidenceMissing
            | ReasonCode::AgentInterrupted
            | ReasonCode::RunEnded
            | ReasonCode::StatusUnknown
            | ReasonCode::DispatchUnknown
            | ReasonCode::SendFailed
            | ReasonCode::AgentProfileFailed
            | ReasonCode::AutoStartFailed
            | ReasonCode::WorktreeCreateFailed
            | ReasonCode::WorktreeSnapshotFailed => RetryClass::Transient,
            ReasonCode::QuotaWait => RetryClass::Unknown,
            ReasonCode::AgentUnsupported
            | ReasonCode::AgentNotReady
            | ReasonCode::ProjectNotGit
            | ReasonCode::WorkingTreeDirty
            | ReasonCode::ProjectTrustRequired
            | ReasonCode::WorktreeProjectDirty
            | ReasonCode::WorktreeBaseUnsupported
            | ReasonCode::UpstreamConflict
            | ReasonCode::PermissionWaiting
            | ReasonCode::ScopeViolation
            | ReasonCode::AcceptanceFailed
            | ReasonCode::PlanInvalid
            | ReasonCode::PlannerFailed
            | ReasonCode::PlannerInvalidJson
            | ReasonCode::BudgetExceeded
            | ReasonCode::DeadlockSuspected
            | ReasonCode::ApprovalRequired
            | ReasonCode::DependencyFailed
            | ReasonCode::NodeFailed
            | ReasonCode::RunStartFailed
            | ReasonCode::NotRetryable
            | ReasonCode::AttemptsExhausted
            | ReasonCode::ForceAttemptFailed
            | ReasonCode::ForkSessionsExhausted
            | ReasonCode::ForkUnavailable
            | ReasonCode::GateMissing
            | ReasonCode::GateTimeout
            | ReasonCode::CheckpointDisabled
            | ReasonCode::CheckpointMissing
            | ReasonCode::LimitsInvalid
            | ReasonCode::SchedulingInvalid
            | ReasonCode::DeleteNotAllowed => RetryClass::Never,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum PlanErrorCode {
    UnsupportedVersion,
    InvalidNodeCount,
    InvalidMaxParallel,
    InvalidNodeKey,
    DuplicateNodeKey,
    InvalidMaxAttempts,
    InvalidWriteScope,
    InvalidAcceptanceCommand,
    InvalidAcceptanceTimeout,
    CommandNotAllowed,
    InvalidAcceptanceCwd,
    ReadonlyRoleWriteScope,
    ReadonlyRoleAcceptance,
    SelfDependency,
    UnknownDependency,
    DependencyCycle,
    AgentUnsupported,
    UnknownAgent,
    AgentDisabled,
    PlannerInvalidJson,
    InvalidContextMode,
    InvalidLimits,
    InvalidScheduling,
    WorkflowUnsupported,
}

vocabulary!(PlanErrorCode;
    UnsupportedVersion => "unsupported-version",
    InvalidNodeCount => "invalid-node-count",
    InvalidMaxParallel => "invalid-max-parallel",
    InvalidNodeKey => "invalid-node-key",
    DuplicateNodeKey => "duplicate-node-key",
    InvalidMaxAttempts => "invalid-max-attempts",
    InvalidWriteScope => "invalid-write-scope",
    InvalidAcceptanceCommand => "invalid-acceptance-command",
    InvalidAcceptanceTimeout => "invalid-acceptance-timeout",
    CommandNotAllowed => "command-not-allowed",
    InvalidAcceptanceCwd => "invalid-acceptance-cwd",
    ReadonlyRoleWriteScope => "readonly-role-write-scope",
    ReadonlyRoleAcceptance => "readonly-role-acceptance",
    SelfDependency => "self-dependency",
    UnknownDependency => "unknown-dependency",
    DependencyCycle => "dependency-cycle",
    AgentUnsupported => "agent-unsupported",
    UnknownAgent => "unknown-agent",
    AgentDisabled => "agent-disabled",
    PlannerInvalidJson => "planner-invalid-json",
    InvalidContextMode => "invalid-context-mode",
    InvalidLimits => "invalid-limits",
    InvalidScheduling => "invalid-scheduling",
    WorkflowUnsupported => "workflow-unsupported",
);

/// 编排时间线事件类型（§7.13）；协议值 snake_case，UI 文案按 key 映射。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum EventKind {
    Created,
    PlanSaved,
    PlanInvalid,
    Planned,
    Approved,
    Started,
    Pausing,
    Paused,
    Resumed,
    Cancelling,
    Cancelled,
    Completed,
    Failed,
    BudgetExhausted,
    BudgetDimension,
    NodeReady,
    Dispatched,
    NodeRunning,
    AwaitingInput,
    Verifying,
    NodeSucceeded,
    NodeFailed,
    NodeCancelled,
    NodeSkipped,
    NodeBlocked,
    Retried,
    RetryScheduled,
    RetryOf,
    AttemptsExceededByUser,
    GateLegacyExempt,
    GateOpened,
    GateAnswered,
    GateExpired,
    GateCancelled,
    GatePolicyChanged,
    ProjectionRebuilt,
    WakeSaturated,
    WakeDegraded,
    WorktreeCreated,
    WorktreeCleanupPending,
    WorktreeCleaned,
    WorktreeMergeBlocked,
    CheckpointCreated,

    LimitsChanged,
    SchedulingChanged,
    SchedulingInvalidFallback,
    LeaseReleased,
    StarvationBoost,
    ForkOf,
    SessionResumed,
    NewSession,
    Handoff,
    Note,
}

vocabulary!(EventKind;
    Created => "created",
    PlanSaved => "plan_saved",
    PlanInvalid => "plan_invalid",
    Planned => "planned",
    Approved => "approved",
    Started => "started",
    Pausing => "pausing",
    Paused => "paused",
    Resumed => "resumed",
    Cancelling => "cancelling",
    Cancelled => "cancelled",
    Completed => "completed",
    Failed => "failed",
    BudgetExhausted => "budget_exhausted",
    BudgetDimension => "budget_dimension",
    NodeReady => "node_ready",
    Dispatched => "dispatched",
    NodeRunning => "node_running",
    AwaitingInput => "awaiting_input",
    Verifying => "verifying",
    NodeSucceeded => "node_succeeded",
    NodeFailed => "node_failed",
    NodeCancelled => "node_cancelled",
    NodeSkipped => "node_skipped",
    NodeBlocked => "node_blocked",
Retried => "retried",
    RetryScheduled => "retry_scheduled",
    RetryOf => "retry_of",
    AttemptsExceededByUser => "attempts_exceeded_by_user",
    GateLegacyExempt => "gate_legacy_exempt",
    GateOpened => "gate_opened",
    GateAnswered => "gate_answered",
    GateExpired => "gate_expired",
    GateCancelled => "gate_cancelled",
    GatePolicyChanged => "gate_policy_changed",
    ProjectionRebuilt => "projection_rebuilt",
    WakeSaturated => "wake_saturated",
    WakeDegraded => "wake_degraded",
    WorktreeCreated => "worktree_created",
    WorktreeCleanupPending => "worktree_cleanup_pending",
    WorktreeCleaned => "worktree_cleaned",
    WorktreeMergeBlocked => "worktree_merge_blocked",
    CheckpointCreated => "checkpoint_created",
    LimitsChanged => "limits_changed",
    SchedulingChanged => "scheduling_changed",
    SchedulingInvalidFallback => "scheduling_invalid_fallback",
    LeaseReleased => "lease_released",
    StarvationBoost => "starvation_boost",
    ForkOf => "fork_of",
    SessionResumed => "session_resumed",
    NewSession => "new_session",
    Handoff => "handoff",
    Note => "note",
);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ActionKind {
    Approve,
    Start,
    Pause,
    Resume,
    Cancel,
    RetryNode,
    SkipNode,
    Replan,
    EditPlan,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Action {
    pub kind: ActionKind,
    pub enabled: bool,
    pub reason: Option<ReasonCode>,
    /// 该动作需要 `force` + 逐字 `acknowledge` 才能执行（一次性超限重试）。
    #[serde(default)]
    pub force: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlanError {
    pub code: String,
    pub node_key: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgentOption {
    pub id: String,
    pub display_name: String,
    pub ready: bool,
    /// 有桥接、可被编排派发；无桥接 CLI 仍会出现在清单（建池成员用）。
    pub orchestratable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MetaView {
    pub statuses: Vec<String>,
    pub node_statuses: Vec<String>,
    pub roles: Vec<String>,
    pub acceptance_types: Vec<String>,
    pub reason_codes: Vec<String>,
    pub plan_error_codes: Vec<String>,
    pub event_kinds: Vec<String>,
    pub defaults: MetaDefaults,
    /// 旧面：CLI 清单（全量已适配 CLI；`orchestratable` 表达桥接能力）
    pub agents: Vec<AgentOption>,
    /// 新面：Agent 池（编排选人的唯一候选集）
    pub agent_profiles: Vec<crate::agent_pool::model::AgentProfileView>,
}

/// 前端不复制常量：退避序列由 meta 下发。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MetaDefaults {
    pub backoff_ms: Vec<i64>,
    pub max_wall_secs: u64,
    pub node_timeout_secs: u64,
    pub bridge_timeout_secs: u64,
    pub verify_window_secs: u64,
    pub gate_timeout_secs: u64,
    pub max_parallel: u8,
    pub fork_sessions: u32,
}

pub(crate) const ACCEPTANCE_TYPES: &[&str] = &["none", "command", "verdict"];

/// 词表唯一源：UI 的状态色 / 图标 / i18n 必须覆盖这里返回的每一项。
pub(crate) fn meta(
    agents: &[AgentOption],
    agent_profiles: &[crate::agent_pool::model::AgentProfileView],
) -> MetaView {
    MetaView {
        statuses: OrchestrationStatus::ALL
            .iter()
            .map(|value| value.as_str().to_string())
            .collect(),
        node_statuses: NodeStatus::ALL
            .iter()
            .map(|value| value.as_str().to_string())
            .collect(),
        roles: Role::ALL
            .iter()
            .map(|value| value.as_str().to_string())
            .collect(),
        acceptance_types: ACCEPTANCE_TYPES
            .iter()
            .map(|value| (*value).to_string())
            .collect(),
        reason_codes: ReasonCode::ALL
            .iter()
            .map(|value| value.as_str().to_string())
            .collect(),
        plan_error_codes: PlanErrorCode::ALL
            .iter()
            .map(|value| value.as_str().to_string())
            .collect(),
        event_kinds: EventKind::ALL
            .iter()
            .map(|value| value.as_str().to_string())
            .collect(),
        defaults: MetaDefaults {
            backoff_ms: super::clock::RETRY_BACKOFF_MS.to_vec(),
            max_wall_secs: DEFAULT_MAX_WALL_SECS,
            node_timeout_secs: DEFAULT_NODE_TIMEOUT_SECS,
            bridge_timeout_secs: DEFAULT_BRIDGE_TIMEOUT_SECS,
            verify_window_secs: DEFAULT_VERIFY_WINDOW_SECS,
            gate_timeout_secs: DEFAULT_GATE_TIMEOUT_SECS,
            max_parallel: DEFAULT_PARALLEL,
            fork_sessions: DEFAULT_FORK_SESSIONS,
        },
        // 全量下发：池子允许为所有已安装 CLI 建配置；能否编排由
        // `orchestratable` 逐项表达（过滤在前端/计划校验做，不在清单里隐去）。
        agents: agents.to_vec(),
        agent_profiles: agent_profiles.to_vec(),
    }
}

#[cfg(test)]
mod tests;
