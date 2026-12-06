//! 执行记录的状态词表与 wire 映射（单一真源）
//!
//! 队列、历史、定时结果、移动端读面都从这里的 wire 值派生，不在别处另造状态名。
//! 新增状态或结束原因只加不改名；解析未知值返回 `Err`，不静默兜底。

use std::fmt;

/// 执行记录的终态与非终态。
///
/// wire 值与历史 `task_history.status` 兼容：`in_progress` / `asking` / `retrying`
/// 经 [`RunState::from_wire`] 映射为带子态的 `Running`。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RunState {
    Pending,
    Dispatching,
    Running,
    Completed,
    Failed,
    Interrupted,
    Skipped,
    Cancelled,
}

impl RunState {
    /// 是否是终态。终态一旦写入不可改变。
    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            Self::Completed | Self::Failed | Self::Interrupted | Self::Skipped | Self::Cancelled
        )
    }

    /// 落库用的 wire 字面量（`running` 而非子态别名）。
    pub fn as_wire(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Dispatching => "dispatching",
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Interrupted => "interrupted",
            Self::Skipped => "skipped",
            Self::Cancelled => "cancelled",
        }
    }

    /// 兼容解析：接受当前与历史全部取值。
    ///
    /// `idle` 表示会话空闲而非一条执行记录，返回 [`StateMapping::NoRun`]。
    pub fn from_wire(value: &str) -> Result<StateMapping, WireParseError> {
        let status =
            match value {
                "idle" => return Ok(StateMapping::NoRun),
                "pending" => {
                    RunStatus::terminal(Self::Pending).map_err(|_| WireParseError::new(value))?
                }
                "dispatching" => RunStatus::terminal(Self::Dispatching)
                    .map_err(|_| WireParseError::new(value))?,
                "running" | "in_progress" => RunStatus::running(RunSubState::Working),
                "asking" => RunStatus::running(RunSubState::WaitingInput),
                "retrying" => RunStatus::running(RunSubState::Retrying),
                "completed" => {
                    RunStatus::terminal(Self::Completed).map_err(|_| WireParseError::new(value))?
                }
                "failed" => {
                    RunStatus::terminal(Self::Failed).map_err(|_| WireParseError::new(value))?
                }
                "interrupted" => RunStatus::terminal(Self::Interrupted)
                    .map_err(|_| WireParseError::new(value))?,
                "skipped" => {
                    RunStatus::terminal(Self::Skipped).map_err(|_| WireParseError::new(value))?
                }
                "cancelled" => {
                    RunStatus::terminal(Self::Cancelled).map_err(|_| WireParseError::new(value))?
                }
                _ => return Err(WireParseError::new(value)),
            };
        Ok(StateMapping::Run { status })
    }
}

impl fmt::Display for RunState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_wire())
    }
}

/// `from_wire` 的结果：会话空闲不是执行记录，须与「有记录」区分。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StateMapping {
    NoRun,
    Run { status: RunStatus },
}

/// 运行子态，只在 `Running` 下有意义，不参与统计与终态集合。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RunSubState {
    Working,
    WaitingInput,
    Retrying,
}

impl RunSubState {
    pub fn as_wire(self) -> &'static str {
        match self {
            Self::Working => "working",
            Self::WaitingInput => "waiting_input",
            Self::Retrying => "retrying",
        }
    }

    pub fn from_wire(value: &str) -> Result<Self, WireParseError> {
        match value {
            "working" => Ok(Self::Working),
            "waiting_input" => Ok(Self::WaitingInput),
            "retrying" => Ok(Self::Retrying),
            _ => Err(WireParseError::new(value)),
        }
    }

    /// 旧前端消费的 `taskStatus` 字面量。
    fn legacy_wire(self) -> &'static str {
        match self {
            Self::Working => "in_progress",
            Self::WaitingInput => "asking",
            Self::Retrying => "retrying",
        }
    }
}

/// 运行态与子态的合法组合。
///
/// 这是 `state` + `sub_state` 两列的唯一构造入口：`Running` 必带子态，
/// 终态不得携带子态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct RunStatus {
    state: RunState,
    sub: Option<RunSubState>,
}

impl RunStatus {
    pub fn running(sub: RunSubState) -> Self {
        Self {
            state: RunState::Running,
            sub: Some(sub),
        }
    }

    /// 构造非运行态。`Running` 会被拒绝，必须改用 [`RunStatus::running`]。
    pub fn terminal(state: RunState) -> Result<Self, StatusError> {
        if state == RunState::Running {
            return Err(StatusError::RunningRequiresSubState);
        }
        Ok(Self { state, sub: None })
    }

    /// 从两列还原并校验组合。
    pub fn from_columns(state: &str, sub: Option<&str>) -> Result<Self, WireParseError> {
        if state == "running" {
            let sub = sub.ok_or_else(|| WireParseError::new(state))?;
            return Ok(Self::running(RunSubState::from_wire(sub)?));
        }
        match RunState::from_wire(state)? {
            StateMapping::NoRun => Err(WireParseError::new(state)),
            StateMapping::Run { status } => Ok(status),
        }
    }

    pub fn state(self) -> RunState {
        self.state
    }

    pub fn sub(self) -> Option<RunSubState> {
        self.sub
    }

    /// 兼容旧前端的 `taskStatus`：运行态取旧子态别名，终态取状态 wire。
    pub fn as_wire(self) -> &'static str {
        match self.sub {
            Some(sub) => sub.legacy_wire(),
            None => self.state.as_wire(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StatusError {
    /// 运行态必须经 [`RunStatus::running`] 携带子态。
    RunningRequiresSubState,
}

impl fmt::Display for StatusError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::RunningRequiresSubState => f.write_str("running state requires a sub state"),
        }
    }
}

impl std::error::Error for StatusError {}

/// wire 解析失败。保留原值便于定位，不静默回退。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WireParseError {
    value: String,
}

impl WireParseError {
    pub fn new(value: &str) -> Self {
        Self {
            value: value.to_string(),
        }
    }

    pub fn value(&self) -> &str {
        &self.value
    }
}

impl fmt::Display for WireParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "unknown wire value: {}", self.value)
    }
}

impl std::error::Error for WireParseError {}

/// 执行来源。自动任务（`queue` / `scheduled`）与手动任务（`manual`）的交互
/// 处理不同：前者遇阻塞即失败并继续队列，后者等待人工回答。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RunSource {
    Queue,
    Scheduled,
    Manual,
}

impl RunSource {
    pub fn as_wire(self) -> &'static str {
        match self {
            Self::Queue => "queue",
            Self::Scheduled => "scheduled",
            Self::Manual => "manual",
        }
    }

    pub fn from_wire(value: &str) -> Result<Self, WireParseError> {
        match value {
            "queue" => Ok(Self::Queue),
            "scheduled" => Ok(Self::Scheduled),
            "manual" => Ok(Self::Manual),
            _ => Err(WireParseError::new(value)),
        }
    }

    /// 是否需要无人值守推进（自动来源）。
    pub fn is_automatic(self) -> bool {
        matches!(self, Self::Queue | Self::Scheduled)
    }
}

/// 结束原因：稳定可枚举，新增只加不改名。
///
/// 共 16 个变体 = 13 类业务分类 + 3 个扩展：`AgentBlocked`（自动任务阻塞）、
/// `UserCancelled`（取消，终态 `cancelled`）、`LegacyUnknown`（旧数据只展示）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum EndReason {
    CompletedNormally,
    AgentReportedFailure,
    ExitCodeNonZero,
    Signalled,
    UserTerminated,
    SessionRemoved,
    SessionGone,
    AgentNeverStarted,
    AdapterBlocked,
    TerminalUnobservable,
    WatchTimeout,
    DispatchFailed,
    PrecheckSkipped,
    AgentBlocked,
    UserCancelled,
    LegacyUnknown,
}

impl EndReason {
    /// 全部 16 个变体，按稳定顺序。表驱动测试与 i18n 完整性检查共用。
    pub const ALL: [Self; 16] = [
        Self::CompletedNormally,
        Self::AgentReportedFailure,
        Self::ExitCodeNonZero,
        Self::Signalled,
        Self::UserTerminated,
        Self::SessionRemoved,
        Self::SessionGone,
        Self::AgentNeverStarted,
        Self::AdapterBlocked,
        Self::TerminalUnobservable,
        Self::WatchTimeout,
        Self::DispatchFailed,
        Self::PrecheckSkipped,
        Self::AgentBlocked,
        Self::UserCancelled,
        Self::LegacyUnknown,
    ];

    pub fn as_wire(self) -> &'static str {
        match self {
            Self::CompletedNormally => "completed_normally",
            Self::AgentReportedFailure => "agent_reported_failure",
            Self::ExitCodeNonZero => "exit_code_non_zero",
            Self::Signalled => "signalled",
            Self::UserTerminated => "user_terminated",
            Self::SessionRemoved => "session_removed",
            Self::SessionGone => "session_gone",
            Self::AgentNeverStarted => "agent_never_started",
            Self::AdapterBlocked => "adapter_blocked",
            Self::TerminalUnobservable => "terminal_unobservable",
            Self::WatchTimeout => "watch_timeout",
            Self::DispatchFailed => "dispatch_failed",
            Self::PrecheckSkipped => "precheck_skipped",
            Self::AgentBlocked => "agent_blocked",
            Self::UserCancelled => "user_cancelled",
            Self::LegacyUnknown => "legacy_unknown",
        }
    }

    pub fn from_wire(value: &str) -> Result<Self, WireParseError> {
        Self::ALL
            .iter()
            .copied()
            .find(|reason| reason.as_wire() == value)
            .ok_or_else(|| WireParseError::new(value))
    }

    /// 分类到统计桶。`WatchTimeout` 的主桶是 `Interrupted`，展示层再单列为
    /// 「超时」；两者不得在同一次求和中同时计入。
    pub fn bucket(self) -> ReasonBucket {
        match self {
            Self::CompletedNormally => ReasonBucket::Completed,
            Self::AgentReportedFailure
            | Self::ExitCodeNonZero
            | Self::AgentNeverStarted
            | Self::DispatchFailed
            | Self::AgentBlocked => ReasonBucket::Failed,
            Self::Signalled
            | Self::UserTerminated
            | Self::SessionRemoved
            | Self::SessionGone
            | Self::TerminalUnobservable
            | Self::WatchTimeout
            | Self::LegacyUnknown => ReasonBucket::Interrupted,
            Self::AdapterBlocked | Self::PrecheckSkipped => ReasonBucket::Skipped,
            Self::UserCancelled => ReasonBucket::Cancelled,
        }
    }

    /// 按实际终态给出统计桶：`AdapterBlocked` 在派发前是 `skipped`，派发后是
    /// `failed`，只有结合终态才能确定它计入哪一类。
    pub fn bucket_for_state(self, state: RunState) -> ReasonBucket {
        match (self, state) {
            (Self::AdapterBlocked, RunState::Failed) => ReasonBucket::Failed,
            _ => self.bucket(),
        }
    }

    /// 观察上限造成的超时，单列展示但不重复计入 `interrupted` 分子。
    pub fn is_timeout(self) -> bool {
        self == Self::WatchTimeout
    }

    /// 该原因能否与给定终态组合。用于拦截「完成携带失败原因」等不可表示组合。
    pub fn is_compatible_with(self, state: RunState) -> bool {
        match state {
            RunState::Pending | RunState::Dispatching | RunState::Running => false,
            RunState::Completed => self == Self::CompletedNormally,
            RunState::Failed => matches!(
                self,
                Self::AgentReportedFailure
                    | Self::ExitCodeNonZero
                    | Self::AgentNeverStarted
                    | Self::AdapterBlocked
                    | Self::DispatchFailed
                    | Self::AgentBlocked
            ),
            RunState::Interrupted => matches!(
                self,
                Self::Signalled
                    | Self::UserTerminated
                    | Self::SessionRemoved
                    | Self::SessionGone
                    | Self::TerminalUnobservable
                    | Self::WatchTimeout
                    | Self::LegacyUnknown
            ),
            RunState::Skipped => matches!(self, Self::AdapterBlocked | Self::PrecheckSkipped),
            RunState::Cancelled => self == Self::UserCancelled,
        }
    }

    /// 该原因对应的 i18n key（中英同源，键名与前端 `task.` 段一致）。
    pub fn message_key(self) -> &'static str {
        match self {
            Self::CompletedNormally => "task.endReason.completedNormally",
            Self::AgentReportedFailure => "task.endReason.agentReportedFailure",
            Self::ExitCodeNonZero => "task.endReason.exitCodeNonZero",
            Self::Signalled => "task.endReason.signalled",
            Self::UserTerminated => "task.endReason.userTerminated",
            Self::SessionRemoved => "task.endReason.sessionRemoved",
            Self::SessionGone => "task.endReason.sessionGone",
            Self::AgentNeverStarted => "task.endReason.agentNeverStarted",
            Self::AdapterBlocked => "task.endReason.adapterBlocked",
            Self::TerminalUnobservable => "task.endReason.terminalUnobservable",
            Self::WatchTimeout => "task.endReason.watchTimeout",
            Self::DispatchFailed => "task.endReason.dispatchFailed",
            Self::PrecheckSkipped => "task.endReason.precheckSkipped",
            Self::AgentBlocked => "task.endReason.agentBlocked",
            Self::UserCancelled => "task.endReason.userCancelled",
            Self::LegacyUnknown => "task.endReason.legacyUnknown",
        }
    }
}

impl fmt::Display for EndReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_wire())
    }
}

/// 统计桶。
///
/// `Timeout` 只用于单列展示；`WatchTimeout` 的主桶是 `Interrupted`，
/// 两者不得在同一次求和中同时计入。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ReasonBucket {
    Completed,
    Failed,
    Interrupted,
    Timeout,
    Skipped,
    Cancelled,
}

impl ReasonBucket {
    /// 参与「全部终态记录数」求和的五个桶（不含 `Timeout`）。
    pub const SUMMED: [Self; 5] = [
        Self::Completed,
        Self::Failed,
        Self::Interrupted,
        Self::Skipped,
        Self::Cancelled,
    ];

    pub fn as_wire(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Interrupted => "interrupted",
            Self::Timeout => "timeout",
            Self::Skipped => "skipped",
            Self::Cancelled => "cancelled",
        }
    }
}

/// 判定来源，用于回答「为什么判成这个」。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum VerdictSource {
    Exit,
    Signal,
    Screen,
    Reconcile,
    User,
    None,
}

impl VerdictSource {
    pub fn as_wire(self) -> &'static str {
        match self {
            Self::Exit => "exit",
            Self::Signal => "signal",
            Self::Screen => "screen",
            Self::Reconcile => "reconcile",
            Self::User => "user",
            Self::None => "none",
        }
    }

    pub fn from_wire(value: &str) -> Result<Self, WireParseError> {
        match value {
            "exit" => Ok(Self::Exit),
            "signal" => Ok(Self::Signal),
            "screen" => Ok(Self::Screen),
            "reconcile" => Ok(Self::Reconcile),
            "user" => Ok(Self::User),
            "none" => Ok(Self::None),
            _ => Err(WireParseError::new(value)),
        }
    }
}

/// 降级种类，可多条并存，序列化为 JSON 数组。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum DegradeKind {
    ScreenFallback,
    NoAdapter,
    SignalUnavailable,
    VersionDowngrade,
    AdapterBlocked,
    PermissionSelfManaged,
    LegacyUpgrade,
}

impl DegradeKind {
    /// 主标识固定优先级，前四项更直接影响结论可信度。
    pub const PRIORITY: [Self; 7] = [
        Self::AdapterBlocked,
        Self::SignalUnavailable,
        Self::ScreenFallback,
        Self::VersionDowngrade,
        Self::NoAdapter,
        Self::PermissionSelfManaged,
        Self::LegacyUpgrade,
    ];

    /// 元素上限与表约束一致。
    pub const MAX_KINDS: usize = 7;

    pub fn as_wire(self) -> &'static str {
        match self {
            Self::ScreenFallback => "screen_fallback",
            Self::NoAdapter => "no_adapter",
            Self::SignalUnavailable => "signal_unavailable",
            Self::VersionDowngrade => "version_downgrade",
            Self::AdapterBlocked => "adapter_blocked",
            Self::PermissionSelfManaged => "permission_self_managed",
            Self::LegacyUpgrade => "legacy_upgrade",
        }
    }

    pub fn from_wire(value: &str) -> Result<Self, WireParseError> {
        Self::PRIORITY
            .iter()
            .copied()
            .find(|kind| kind.as_wire() == value)
            .ok_or_else(|| WireParseError::new(value))
    }

    pub fn message_key(self) -> &'static str {
        match self {
            Self::ScreenFallback => "task.degrade.screenFallback",
            Self::NoAdapter => "task.degrade.noAdapter",
            Self::SignalUnavailable => "task.degrade.signalUnavailable",
            Self::VersionDowngrade => "task.degrade.versionDowngrade",
            Self::AdapterBlocked => "task.degrade.adapterBlocked",
            Self::PermissionSelfManaged => "task.degrade.permissionSelfManaged",
            Self::LegacyUpgrade => "task.degrade.legacyUpgrade",
        }
    }
}

/// 多值降级标识的主标识：按固定优先级取第一个，读面一律引用这一函数。
pub fn primary_degrade(kinds: &[DegradeKind]) -> Option<DegradeKind> {
    DegradeKind::PRIORITY
        .iter()
        .copied()
        .find(|candidate| kinds.contains(candidate))
}

/// 序列化降级标识；空集合写 `None`（与 NULL 等价）。
pub fn encode_degrade_kinds(kinds: &[DegradeKind]) -> Option<String> {
    if kinds.is_empty() {
        return None;
    }
    let values: Vec<&str> = kinds.iter().map(|kind| kind.as_wire()).collect();
    serde_json::to_string(&values).ok()
}

/// 解析降级标识。未知值返回错误，不静默丢弃。
pub fn decode_degrade_kinds(value: Option<&str>) -> Result<Vec<DegradeKind>, WireParseError> {
    let Some(raw) = value.filter(|raw| !raw.is_empty()) else {
        return Ok(Vec::new());
    };
    let values: Vec<String> = serde_json::from_str(raw).map_err(|_| WireParseError::new(raw))?;
    if values.len() > DegradeKind::MAX_KINDS {
        return Err(WireParseError::new(raw));
    }
    values
        .iter()
        .map(|value| DegradeKind::from_wire(value))
        .collect()
}

/// 适配档：缺省 `IdentityOnly`，未知 agent 的完成汇报不被直接采信。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HookAuthority {
    Authoritative,
    TurnEnd,
    IdentityOnly,
}

impl HookAuthority {
    pub fn as_wire(self) -> &'static str {
        match self {
            Self::Authoritative => "authoritative",
            Self::TurnEnd => "turn-end",
            Self::IdentityOnly => "identity-only",
        }
    }

    pub fn from_wire(value: &str) -> Result<Self, WireParseError> {
        match value {
            "authoritative" => Ok(Self::Authoritative),
            "turn-end" => Ok(Self::TurnEnd),
            "identity-only" => Ok(Self::IdentityOnly),
            _ => Err(WireParseError::new(value)),
        }
    }

    /// 该档位是否允许 agent 的完成汇报直接收敛。
    pub fn accepts_completion(self) -> bool {
        matches!(self, Self::Authoritative)
    }

    /// 该档位是否会产生可用的状态信号。
    pub fn has_signal(self) -> bool {
        !matches!(self, Self::IdentityOnly)
    }
}

/// 交互询问分类，仅阻塞/等待时写入执行记录。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum InteractionKind {
    Permission,
    ContentQuestion,
    PlanApproval,
    HookReview,
}

impl InteractionKind {
    pub fn as_wire(self) -> &'static str {
        match self {
            Self::Permission => "permission",
            Self::ContentQuestion => "content_question",
            Self::PlanApproval => "plan_approval",
            Self::HookReview => "hook_review",
        }
    }

    pub fn from_wire(value: &str) -> Result<Self, WireParseError> {
        match value {
            "permission" => Ok(Self::Permission),
            "content_question" => Ok(Self::ContentQuestion),
            "plan_approval" => Ok(Self::PlanApproval),
            "hook_review" => Ok(Self::HookReview),
            _ => Err(WireParseError::new(value)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_end_reason_has_unique_wire_and_message_key() {
        let mut wires = std::collections::HashSet::new();
        let mut keys = std::collections::HashSet::new();
        for reason in EndReason::ALL {
            assert!(wires.insert(reason.as_wire()), "duplicate wire: {reason:?}");
            assert!(
                keys.insert(reason.message_key()),
                "duplicate message key: {reason:?}"
            );
            assert_eq!(EndReason::from_wire(reason.as_wire()).ok(), Some(reason));
        }
        assert_eq!(wires.len(), 16);
    }

    #[test]
    fn terminal_states_forbid_sub_state_and_require_it_when_running() {
        assert!(RunStatus::terminal(RunState::Running).is_err());
        let running = RunStatus::running(RunSubState::WaitingInput);
        assert_eq!(running.state(), RunState::Running);
        assert_eq!(running.sub(), Some(RunSubState::WaitingInput));
        assert_eq!(running.as_wire(), "asking");
        assert_eq!(
            RunStatus::terminal(RunState::Completed)
                .expect("completed is terminal")
                .as_wire(),
            "completed"
        );
    }

    #[test]
    fn degrade_priority_is_fixed_not_input_order() {
        let kinds = [
            DegradeKind::NoAdapter,
            DegradeKind::VersionDowngrade,
            DegradeKind::ScreenFallback,
        ];
        assert_eq!(primary_degrade(&kinds), Some(DegradeKind::ScreenFallback));
        assert_eq!(
            primary_degrade(&[DegradeKind::LegacyUpgrade, DegradeKind::AdapterBlocked]),
            Some(DegradeKind::AdapterBlocked)
        );
        assert_eq!(primary_degrade(&[]), None);
    }
}
