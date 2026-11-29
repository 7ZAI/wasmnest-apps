//! 事件唤醒：把 hook / bridge / 回执 / 命令 / 恢复信号归一为可去重的唤醒队列。
//!
//! 单线程宿主里唤醒仍是「入队 + 单飞 drain」：drain 期间再次入队只排队，
//! 不会嵌套执行状态机。

use std::cell::RefCell;
use std::collections::HashMap;

/// 唤醒来源。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WakeSource {
    Hook,
    Bridge,
    Ack,
    Command,
    Recovery,
    Tick,
}

impl WakeSource {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            WakeSource::Hook => "hook",
            WakeSource::Bridge => "bridge",
            WakeSource::Ack => "ack",
            WakeSource::Command => "command",
            WakeSource::Recovery => "recovery",
            WakeSource::Tick => "tick",
        }
    }
}

/// 一条唤醒信号；`dedup_key` 由接入点按其语义构造。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WakeSignal {
    pub orchestration_id: Option<String>,
    pub node_key: Option<String>,
    pub source: WakeSource,
    pub dedup_key: String,
    pub at_ms: i64,
}

/// 进程级唤醒健康快照；查询失败不清空既有状态。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct WakeHealth {
    pub last_signal_at: Option<i64>,
    pub last_drain_at: Option<i64>,
    pub last_error: Option<String>,
    pub consecutive_errors: u32,
    pub saturated: bool,
}

/// 入队结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WakeOutcome {
    Accepted,
    Duplicate,
    /// 已入队但队列超过饱和阈值；调用方必须落可见事件，不得静默丢弃。
    Saturated,
}

/// hook 重复窗口：同 key 一秒内只唤醒一次。
const HOOK_DEDUP_WINDOW_MS: i64 = 1_000;
/// 单批信号上限。
pub(crate) const WAKE_SIGNAL_LIMIT: usize = 128;
/// 饱和阈值。
const SATURATION_THRESHOLD: usize = WAKE_SIGNAL_LIMIT;

#[derive(Default)]
struct WakeState {
    pending: Vec<WakeSignal>,
    hook_seen: HashMap<String, i64>,
    draining: bool,
    last_signal_at: Option<i64>,
    last_drain_at: Option<i64>,
    last_error: Option<String>,
    consecutive_errors: u32,
}

thread_local! {
    static WAKE_STATE: RefCell<WakeState> = RefCell::new(WakeState::default());
}

fn with_state<T>(f: impl FnOnce(&mut WakeState) -> T) -> T {
    WAKE_STATE.with(|state| f(&mut state.borrow_mut()))
}

/// 入队一条唤醒信号；重复信号返回 [`WakeOutcome::Duplicate`]。
pub(crate) fn enqueue(signal: WakeSignal) -> WakeOutcome {
    with_state(|state| {
        if state
            .pending
            .iter()
            .any(|pending| pending.dedup_key == signal.dedup_key)
        {
            return WakeOutcome::Duplicate;
        }
        if signal.source == WakeSource::Hook {
            if let Some(previous) = state.hook_seen.get(&signal.dedup_key) {
                if signal.at_ms - *previous < HOOK_DEDUP_WINDOW_MS {
                    return WakeOutcome::Duplicate;
                }
            }
            state
                .hook_seen
                .insert(signal.dedup_key.clone(), signal.at_ms);
        }
        let at_ms = signal.at_ms;
        state.pending.push(signal);
        state.last_signal_at = Some(at_ms);
        if state.pending.len() > SATURATION_THRESHOLD {
            WakeOutcome::Saturated
        } else {
            WakeOutcome::Accepted
        }
    })
}

/// 单飞 drain：`handler` 执行期间新的 drain 调用直接返回，不嵌套。
///
/// 返回 false 表示本次未获得 drain 权（已有 drain 在执行）。
pub(crate) fn drain_with(
    limit: usize,
    now_ms: i64,
    handler: impl FnOnce(Vec<WakeSignal>),
) -> bool {
    let batch = with_state(|state| {
        if state.draining {
            return None;
        }
        state.draining = true;
        state.last_drain_at = Some(now_ms);
        let take = state.pending.len().min(limit);
        Some(state.pending.drain(..take).collect::<Vec<_>>())
    });
    let Some(batch) = batch else {
        return false;
    };
    handler(batch);
    with_state(|state| state.draining = false);
    true
}

/// 记录一次 drain 失败；连续失败计数递增，供 meta/get 读取。
pub(crate) fn record_drain_error(error: &str) {
    with_state(|state| {
        state.last_error = Some(error.to_string());
        state.consecutive_errors = state.consecutive_errors.saturating_add(1);
    });
}

/// 记录一次 drain 成功；清空错误并归零连续失败计数。
pub(crate) fn record_drain_success() {
    with_state(|state| {
        state.last_error = None;
        state.consecutive_errors = 0;
    });
}

/// 当前唤醒健康快照。
pub(crate) fn health() -> WakeHealth {
    with_state(|state| WakeHealth {
        last_signal_at: state.last_signal_at,
        last_drain_at: state.last_drain_at,
        last_error: state.last_error.clone(),
        consecutive_errors: state.consecutive_errors,
        saturated: state.pending.len() > SATURATION_THRESHOLD,
    })
}

/// 当前排队信号数（可见性 / 饱和判断用）。
pub(crate) fn pending_len() -> usize {
    with_state(|state| state.pending.len())
}

/// 当前是否处于饱和状态。
pub(crate) fn saturated() -> bool {
    pending_len() > SATURATION_THRESHOLD
}

/// 测试专用：清空队列与去重窗口。
#[cfg(test)]
pub(crate) fn reset_for_tests() {
    with_state(|state| {
        state.pending.clear();
        state.hook_seen.clear();
        state.draining = false;
        state.last_signal_at = None;
        state.last_drain_at = None;
        state.last_error = None;
        state.consecutive_errors = 0;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signal(source: WakeSource, dedup_key: &str, at_ms: i64) -> WakeSignal {
        WakeSignal {
            orchestration_id: Some("o1".to_string()),
            node_key: Some("n1".to_string()),
            source,
            dedup_key: dedup_key.to_string(),
            at_ms,
        }
    }

    #[test]
    fn hook_signals_deduplicate_within_one_second() {
        reset_for_tests();
        assert_eq!(
            enqueue(signal(WakeSource::Hook, "run-1", 1_000)),
            WakeOutcome::Accepted
        );
        assert_eq!(
            enqueue(signal(WakeSource::Hook, "run-1", 1_500)),
            WakeOutcome::Duplicate
        );

        drain_with(WAKE_SIGNAL_LIMIT, 1_000, |batch| assert_eq!(batch.len(), 1));

        assert_eq!(
            enqueue(signal(WakeSource::Hook, "run-1", 2_100)),
            WakeOutcome::Accepted,
            "超出窗口后允许再次唤醒"
        );
        reset_for_tests();
    }

    #[test]
    fn pending_duplicate_keys_are_rejected_for_every_source() {
        reset_for_tests();
        assert_eq!(
            enqueue(signal(WakeSource::Ack, "command-7", 1_000)),
            WakeOutcome::Accepted
        );
        assert_eq!(
            enqueue(signal(WakeSource::Ack, "command-7", 1_000)),
            WakeOutcome::Duplicate
        );
        reset_for_tests();
    }

    #[test]
    fn saturation_is_visible_instead_of_silent_drop() {
        reset_for_tests();
        for index in 0..=SATURATION_THRESHOLD {
            let outcome = enqueue(signal(
                WakeSource::Bridge,
                &format!("seq-{index}"),
                1_000 + index as i64,
            ));
            if index < SATURATION_THRESHOLD {
                assert_eq!(outcome, WakeOutcome::Accepted);
            } else {
                assert_eq!(outcome, WakeOutcome::Saturated);
            }
        }
        assert!(saturated());
        assert_eq!(pending_len(), SATURATION_THRESHOLD + 1);
        reset_for_tests();
        assert!(!saturated());
    }

    #[test]
    fn drain_is_single_flight_and_bounded() {
        reset_for_tests();
        for index in 0..3 {
            enqueue(signal(
                WakeSource::Command,
                &format!("cmd-{index}"),
                1_000 + index as i64,
            ));
        }

        let mut nested = false;
        let first = drain_with(WAKE_SIGNAL_LIMIT, 1_000, |batch| {
            assert_eq!(batch.len(), 3);
            nested = drain_with(WAKE_SIGNAL_LIMIT, 1_000, |_| panic!("drain must not nest"));
        });
        assert!(first);
        assert!(!nested, "drain 期间不得嵌套 drain");
        assert_eq!(pending_len(), 0);
        reset_for_tests();
    }

    #[test]
    fn health_survives_drain_errors_and_recovers() {
        reset_for_tests();
        enqueue(signal(WakeSource::Command, "cmd-health", 1_500));
        drain_with(WAKE_SIGNAL_LIMIT, 2_000, |_| {});
        record_drain_error("store unavailable");

        let degraded = health();
        assert_eq!(degraded.last_signal_at, Some(1_500));
        assert_eq!(degraded.last_drain_at, Some(2_000));
        assert_eq!(degraded.last_error.as_deref(), Some("store unavailable"));
        assert_eq!(degraded.consecutive_errors, 1);
        assert!(!degraded.saturated);

        record_drain_success();
        let recovered = health();
        assert!(recovered.last_error.is_none());
        assert_eq!(recovered.consecutive_errors, 0);
        assert_eq!(
            recovered.last_signal_at,
            Some(1_500),
            "恢复不得清空历史信号时间"
        );
        reset_for_tests();
    }
}