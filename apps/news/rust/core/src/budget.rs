//! 单次命令的时间 / 源数量预算。
//!
//! 预算只决定「是否发起下一次请求」，不中断已经发出的请求：宿主 HTTP 没有
//! 取消原语，任何「关闭即断网」的语义都不在这里成立。

use crate::ports::Ports;
use crate::summary;

/// 单次命令的时间预算（毫秒）。
pub const COMMAND_TIME_BUDGET_MS: i64 = 15_000;
/// 单次刷新命令处理的源数上限。
pub const REFRESH_SOURCE_BUDGET: u32 = 6;

/// 提前结束的原因。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopReason {
    /// 关闭信号已生效。
    Shutdown,
    /// 时间预算耗尽。
    TimeBudget,
    /// 源数量预算耗尽。
    SourceBudget,
}

impl StopReason {
    /// 结果字段 `stopped` 的取值。
    pub fn stopped(self) -> &'static str {
        match self {
            Self::Shutdown => "shutdown",
            Self::TimeBudget | Self::SourceBudget => "budget",
        }
    }

    /// 结果字段 `budgetExhausted` 的取值；关闭不是预算维度。
    pub fn budget_dimension(self) -> Option<&'static str> {
        match self {
            Self::Shutdown => None,
            Self::TimeBudget => Some("time"),
            Self::SourceBudget => Some("sources"),
        }
    }
}

/// 一次命令的执行边界。
#[derive(Debug, Clone, Copy)]
pub struct Budget {
    started_ms: i64,
    time_limit_ms: i64,
    source_limit: u32,
    sources_started: u32,
    fell_back: bool,
}

impl Budget {
    /// 刷新命令：15 秒 / 6 个源。
    pub fn for_refresh(now_ms: i64) -> Self {
        Self::from_limits(now_ms, COMMAND_TIME_BUDGET_MS, REFRESH_SOURCE_BUDGET)
    }

    /// 单源命令：不分片，只受关闭信号约束。
    pub fn for_one_source(now_ms: i64) -> Self {
        Self::from_limits(now_ms, i64::MAX, 1)
    }

    /// 批量 AI 摘要：共用命令时间预算，条目数上限沿用批量上限。
    pub fn for_ai_batch(now_ms: i64) -> Self {
        Self::from_limits(now_ms, COMMAND_TIME_BUDGET_MS, summary::BATCH_LIMIT as u32)
    }

    /// 显式上限；非法值回退默认并标记，供调用方记一次警告。
    pub fn from_limits(now_ms: i64, time_limit_ms: i64, source_limit: u32) -> Self {
        let fell_back = time_limit_ms <= 0 || source_limit == 0;
        Self {
            started_ms: now_ms,
            time_limit_ms: if time_limit_ms <= 0 {
                COMMAND_TIME_BUDGET_MS
            } else {
                time_limit_ms
            },
            source_limit: if source_limit == 0 {
                REFRESH_SOURCE_BUDGET
            } else {
                source_limit
            },
            sources_started: 0,
            fell_back,
        }
    }

    /// 是否发生过非法上限回退。
    pub fn fell_back(&self) -> bool {
        self.fell_back
    }

    /// 本次已开始的源数。
    pub fn sources_started(&self) -> u32 {
        self.sources_started
    }

    /// 发起下一个源之前判定；次序固定 shutdown → 源数量 → 时间。
    pub fn before_source(&self, p: &Ports<'_>) -> Option<StopReason> {
        if p.lifecycle.shutdown_requested() {
            return Some(StopReason::Shutdown);
        }
        if self.sources_started >= self.source_limit {
            return Some(StopReason::SourceBudget);
        }
        self.time_exhausted(p).then_some(StopReason::TimeBudget)
    }

    /// 发起下一个源内子请求之前判定；子请求不消耗源数量预算。
    pub fn before_child(&self, p: &Ports<'_>) -> Option<StopReason> {
        if p.lifecycle.shutdown_requested() {
            return Some(StopReason::Shutdown);
        }
        self.time_exhausted(p).then_some(StopReason::TimeBudget)
    }

    /// 记录一个源已开始（无论成败）。
    pub fn note_source_done(&mut self) {
        self.sources_started = self.sources_started.saturating_add(1);
    }

    fn time_exhausted(&self, p: &Ports<'_>) -> bool {
        let now = p.clock.now_ms().unwrap_or(self.started_ms);
        now.saturating_sub(self.started_ms) >= self.time_limit_ms
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::TestPorts;

    #[test]
    fn refresh_budget_uses_agreed_limits() {
        let budget = Budget::for_refresh(1_000);
        assert_eq!(budget.time_limit_ms, COMMAND_TIME_BUDGET_MS);
        assert_eq!(budget.source_limit, REFRESH_SOURCE_BUDGET);
        assert!(!budget.fell_back());
    }

    #[test]
    fn shutdown_wins_over_budget() {
        let test = TestPorts::new(0);
        test.lifecycle.set(true);
        let budget = Budget::from_limits(0, 1, 1);
        assert_eq!(
            budget.before_source(&test.ports()),
            Some(StopReason::Shutdown)
        );
    }

    #[test]
    fn source_budget_stops_before_time() {
        let test = TestPorts::new(0);
        let mut budget = Budget::from_limits(0, i64::MAX, 1);
        assert_eq!(budget.before_source(&test.ports()), None);
        budget.note_source_done();
        assert_eq!(
            budget.before_source(&test.ports()),
            Some(StopReason::SourceBudget)
        );
    }

    #[test]
    fn time_budget_uses_live_clock() {
        let test = TestPorts::new(1_000);
        let budget = Budget::from_limits(1_000, COMMAND_TIME_BUDGET_MS, 6);
        assert_eq!(budget.before_source(&test.ports()), None);
        test.clock.set(1_000 + COMMAND_TIME_BUDGET_MS);
        assert_eq!(
            budget.before_source(&test.ports()),
            Some(StopReason::TimeBudget)
        );
    }

    #[test]
    fn invalid_limits_fall_back_to_defaults() {
        let budget = Budget::from_limits(0, 0, 6);
        assert!(budget.fell_back());
        assert_eq!(budget.time_limit_ms, COMMAND_TIME_BUDGET_MS);
        assert_eq!(budget.source_limit, REFRESH_SOURCE_BUDGET);

        let budget = Budget::from_limits(0, 15_000, 0);
        assert!(budget.fell_back());
        assert_eq!(budget.source_limit, REFRESH_SOURCE_BUDGET);
    }

    #[test]
    fn one_source_is_not_fragmented() {
        let budget = Budget::for_one_source(0);
        assert_eq!(budget.source_limit, 1);
        assert_eq!(budget.time_limit_ms, i64::MAX);
    }

    #[test]
    fn ai_batch_shares_the_command_time_budget() {
        let budget = Budget::for_ai_batch(0);
        assert_eq!(budget.source_limit, summary::BATCH_LIMIT as u32);
        assert_eq!(budget.time_limit_ms, COMMAND_TIME_BUDGET_MS);
    }

    #[test]
    fn stop_reason_maps_to_result_fields() {
        assert_eq!(StopReason::Shutdown.stopped(), "shutdown");
        assert_eq!(StopReason::Shutdown.budget_dimension(), None);
        assert_eq!(StopReason::TimeBudget.stopped(), "budget");
        assert_eq!(StopReason::TimeBudget.budget_dimension(), Some("time"));
        assert_eq!(StopReason::SourceBudget.stopped(), "budget");
        assert_eq!(StopReason::SourceBudget.budget_dimension(), Some("sources"));
    }
}
