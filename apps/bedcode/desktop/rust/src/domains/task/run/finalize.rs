//! 单一收敛面：所有终态写入的唯一入口
//!
//! 一次收敛 = 一条权威行条件更新 + 若干可重放派生 + 一次广播。幂等由条件更新
//! 保证，单向由「只接受终态」保证；派生失败不回滚权威行，由 tick 派生修复补偿。

use super::model::{EndReason, InteractionKind, RunState, VerdictSource};
use super::store::{bound_snapshot, RunStore};

/// 快照保留的最大行数与字节数，先到者生效。
pub const SNAPSHOT_MAX_LINES: usize = 2000;
pub const SNAPSHOT_MAX_BYTES: usize = 64 * 1024;

/// 证据摘要的最大字节数。只接受结构化短描述，不接受外部任意长文本。
pub const MAX_DIGEST_BYTES: usize = 256;

/// 终态输出尾部快照。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutputSnapshot {
    pub text: String,
    pub truncated: bool,
}

impl OutputSnapshot {
    /// 按行数与字节数上限截断；已标记截断的保持为真。
    pub fn bound(&self) -> Self {
        bound_snapshot(&self.text, self.truncated)
    }
}

/// 触发本次收敛的证据：观测时刻 + 来源 + 不含正文的短摘要。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ObservationRef {
    pub observed_at_ms: u64,
    pub source: VerdictSource,
    pub digest: String,
}

/// 收敛请求。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FinalizeRequest {
    pub run_id: String,
    /// 只能是终态。
    pub outcome: RunState,
    pub reason: EndReason,
    pub verdict: VerdictSource,
    pub evidence: ObservationRef,
    pub snapshot: Option<OutputSnapshot>,
    pub interaction_kind: Option<InteractionKind>,
}

/// 收敛结果。调用方必须处理四种分支，不得把「已终态」当成功重放。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FinalizeOutcome {
    /// 本次真实完成非终态 → 终态迁移。
    Applied { run_id: String, state: RunState },
    /// 已有终态，本次请求被拒绝。
    AlreadyTerminal { run_id: String, current: RunState },
    /// 观测时刻早于水位，属迟到证据。
    RejectedStale {
        run_id: String,
        watermark_ms: u64,
        observed_at_ms: u64,
    },
    /// 记录不存在。
    NotFound { run_id: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FinalizeError {
    /// 私有库写入失败；调用方应保留观察态并在下一 tick 重试（不得广播）。
    Store(String),
    /// 请求自身非法（非终态、原因与终态不兼容、摘要超长等）。
    InvalidRequest(&'static str),
    /// 派生步骤失败；权威行已落，派生由 tick 修复。
    Derivation { step: &'static str, detail: String },
}

impl std::fmt::Display for FinalizeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Store(detail) => write!(f, "store failure: {detail}"),
            Self::InvalidRequest(reason) => write!(f, "invalid finalize request: {reason}"),
            Self::Derivation { step, detail } => {
                write!(f, "derivation step {step} failed: {detail}")
            }
        }
    }
}

impl std::error::Error for FinalizeError {}

/// 收敛后的派生动作。`run` 子域只声明契约，具体实现在队列、定时、状态侧。
pub trait FinalizeHooks {
    /// 归档与本次 run 关联的队列项；必须只按 `queue_item_id` 命中。
    fn archive_attached_item(&self, run: &super::store::RunSnapshot) -> Result<(), String>;
    /// 回填定时任务 outcome。
    fn record_scheduled_outcome(&self, run: &super::store::RunSnapshot) -> Result<(), String>;
    /// 同步 `task_history` 投影。
    fn project_history(&self, run: &super::store::RunSnapshot) -> Result<(), String>;
    /// 广播；只在 `Applied` 时调用。
    fn broadcast(&self, run: &super::store::RunSnapshot) -> Result<(), String>;
    /// 结构化日志；默认丢弃，生产实现转发到插件日志。
    fn log(&self, _prefix: &str, _line: &str) {}
}

/// 唯一收敛入口。
pub fn finalize(
    store: &dyn RunStore,
    req: &FinalizeRequest,
    hooks: &dyn FinalizeHooks,
) -> Result<FinalizeOutcome, FinalizeError> {
    if !req.outcome.is_terminal() {
        return Err(FinalizeError::InvalidRequest("outcome must be terminal"));
    }
    if !req.reason.is_compatible_with(req.outcome) {
        return Err(FinalizeError::InvalidRequest(
            "end reason is incompatible with outcome",
        ));
    }
    if req.evidence.digest.len() > MAX_DIGEST_BYTES {
        return Err(FinalizeError::InvalidRequest("evidence digest too long"));
    }

    let Some(run) = store.load(&req.run_id).map_err(FinalizeError::Store)? else {
        return Ok(FinalizeOutcome::NotFound {
            run_id: req.run_id.clone(),
        });
    };
    if run.is_terminal() {
        hooks.log(
            "run-finalize:",
            &format!(
                "run {} already terminal at {}",
                req.run_id,
                run.status.state()
            ),
        );
        return Ok(FinalizeOutcome::AlreadyTerminal {
            run_id: req.run_id.clone(),
            current: run.status.state(),
        });
    }
    if req.evidence.observed_at_ms < run.observed_watermark_ms {
        hooks.log(
            "run-stale:",
            &format!(
                "run {} observation {} below watermark {}",
                req.run_id, req.evidence.observed_at_ms, run.observed_watermark_ms
            ),
        );
        return Ok(FinalizeOutcome::RejectedStale {
            run_id: req.run_id.clone(),
            watermark_ms: run.observed_watermark_ms,
            observed_at_ms: req.evidence.observed_at_ms,
        });
    }

    let snapshot = req.snapshot.as_ref().map(OutputSnapshot::bound);
    let patch = super::store::RunPatch {
        state: req.outcome,
        end_reason: req.reason,
        verdict_source: req.verdict,
        observed_at_ms: req.evidence.observed_at_ms,
        completed_at: format_utc_ms(req.evidence.observed_at_ms),
        output_snapshot: snapshot,
        degrade_kinds: Vec::new(),
        interaction_kind: req.interaction_kind,
    };
    let applied = store
        .transition(&req.run_id, &patch)
        .map_err(FinalizeError::Store)?;
    if !applied {
        let current = store
            .load(&req.run_id)
            .map_err(FinalizeError::Store)?
            .map(|row| row.status.state())
            .unwrap_or(RunState::Pending);
        return Ok(FinalizeOutcome::AlreadyTerminal {
            run_id: req.run_id.clone(),
            current,
        });
    }

    hooks.log(
        "run-finalize:",
        &format!(
            "run {} {} -> {} reason={} verdict={} at={}",
            req.run_id,
            run.status.state(),
            req.outcome,
            req.reason.as_wire(),
            req.verdict.as_wire(),
            req.evidence.observed_at_ms
        ),
    );

    let Some(terminal) = store.load(&req.run_id).map_err(FinalizeError::Store)? else {
        return Ok(FinalizeOutcome::Applied {
            run_id: req.run_id.clone(),
            state: req.outcome,
        });
    };

    let mut derivation_error: Option<(&'static str, String)> = None;
    let mut run_derivation = |step: &'static str, result: Result<(), String>| {
        if let Err(detail) = result {
            if derivation_error.is_none() {
                derivation_error = Some((step, detail));
            }
        }
    };
    run_derivation(
        "archive_attached_item",
        hooks.archive_attached_item(&terminal),
    );
    run_derivation(
        "record_scheduled_outcome",
        hooks.record_scheduled_outcome(&terminal),
    );
    run_derivation("project_history", hooks.project_history(&terminal));
    run_derivation("broadcast", hooks.broadcast(&terminal));

    if let Some((step, detail)) = derivation_error {
        hooks.log(
            "run-degrade:",
            &format!("run {} derivation {} failed: {}", req.run_id, step, detail),
        );
        return Err(FinalizeError::Derivation { step, detail });
    }

    let _ = store.mark_projected(&req.run_id);
    Ok(FinalizeOutcome::Applied {
        run_id: req.run_id.clone(),
        state: req.outcome,
    })
}

/// 观测时刻的展示文本（UTC ISO-8601 毫秒）。只用于落库，不参与判定。
pub fn format_utc_ms(ms: u64) -> String {
    let seconds = ms / 1000;
    let millis = ms % 1000;
    let days = seconds / 86_400;
    let seconds_of_day = seconds % 86_400;
    let (year, month, day) = civil_from_days(days as i64);
    let hour = seconds_of_day / 3600;
    let minute = (seconds_of_day % 3600) / 60;
    let second = seconds_of_day % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

/// 由 Unix 天数换算公历日期（Howard Hinnant 的 civil_from_days 算法）。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    if month <= 2 {
        year += 1;
    }
    (year, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::task::run::model::{DegradeKind, RunSource, RunStatus, RunSubState};
    use crate::task::run::store::{MemoryRunStore, NewRun, RunSnapshot};
    use std::cell::RefCell;

    struct RecordingHooks {
        archived: RefCell<Vec<String>>,
        broadcast: RefCell<Vec<String>>,
        fail_step: Option<&'static str>,
    }

    impl RecordingHooks {
        fn new() -> Self {
            Self {
                archived: RefCell::new(Vec::new()),
                broadcast: RefCell::new(Vec::new()),
                fail_step: None,
            }
        }

        fn failing(step: &'static str) -> Self {
            Self {
                fail_step: Some(step),
                ..Self::new()
            }
        }

        fn check(&self, step: &'static str) -> Result<(), String> {
            if self.fail_step == Some(step) {
                Err(format!("{step} injected failure"))
            } else {
                Ok(())
            }
        }
    }

    impl FinalizeHooks for RecordingHooks {
        fn archive_attached_item(&self, run: &RunSnapshot) -> Result<(), String> {
            self.archived.borrow_mut().push(run.id.clone());
            self.check("archive_attached_item")
        }

        fn record_scheduled_outcome(&self, _run: &RunSnapshot) -> Result<(), String> {
            self.check("record_scheduled_outcome")
        }

        fn project_history(&self, _run: &RunSnapshot) -> Result<(), String> {
            self.check("project_history")
        }

        fn broadcast(&self, run: &RunSnapshot) -> Result<(), String> {
            self.broadcast.borrow_mut().push(run.id.clone());
            self.check("broadcast")
        }
    }

    fn store_with_run() -> (MemoryRunStore, RecordingHooks) {
        let store = MemoryRunStore::new();
        store
            .create(&NewRun {
                id: "run-1".to_string(),
                session_id: "session-1".to_string(),
                queue_item_id: Some("queue-1".to_string()),
                scheduled_job_id: None,
                run_index: 1,
                source: RunSource::Queue,
                agent: Some("claude".to_string()),
                agent_authority: crate::task::run::model::HookAuthority::Authoritative,
                state: RunState::Running,
                sub_state: Some(RunSubState::Working),
                dispatch_seq: 1,
                started_at: None,
                created_at: "2026-11-23T00:00:00.000Z".to_string(),
                verdict_source: None,
                degrade_kinds: Vec::new(),
            })
            .expect("create");
        (store, RecordingHooks::new())
    }

    fn request(outcome: RunState, observed_at_ms: u64) -> FinalizeRequest {
        FinalizeRequest {
            run_id: "run-1".to_string(),
            outcome,
            reason: if outcome == RunState::Completed {
                EndReason::CompletedNormally
            } else {
                EndReason::WatchTimeout
            },
            verdict: VerdictSource::Signal,
            evidence: ObservationRef {
                observed_at_ms,
                source: VerdictSource::Signal,
                digest: "signal turn-end".to_string(),
            },
            snapshot: None,
            interaction_kind: None,
        }
    }

    #[test]
    fn second_finalize_is_already_terminal_and_broadcasts_once() {
        let (store, hooks) = store_with_run();
        let first = finalize(&store, &request(RunState::Completed, 10), &hooks).expect("first");
        assert_eq!(
            first,
            FinalizeOutcome::Applied {
                run_id: "run-1".to_string(),
                state: RunState::Completed
            }
        );
        let second = finalize(&store, &request(RunState::Completed, 11), &hooks).expect("second");
        assert!(matches!(second, FinalizeOutcome::AlreadyTerminal { .. }));
        assert_eq!(hooks.broadcast.borrow().len(), 1);
        assert_eq!(hooks.archived.borrow().len(), 1);
    }

    #[test]
    fn failed_then_completed_keeps_original_terminal() {
        let (store, hooks) = store_with_run();
        let mut failed = request(RunState::Failed, 10);
        failed.reason = EndReason::AgentReportedFailure;
        finalize(&store, &failed, &hooks).expect("failed");
        let completed = finalize(&store, &request(RunState::Completed, 11), &hooks);
        assert!(matches!(
            completed,
            Ok(FinalizeOutcome::AlreadyTerminal {
                current: RunState::Failed,
                ..
            })
        ));
        let run = store.load("run-1").expect("load").expect("row");
        assert_eq!(run.status.state(), RunState::Failed);
        assert_eq!(run.end_reason, Some(EndReason::AgentReportedFailure));
    }

    #[test]
    fn non_terminal_outcome_is_rejected() {
        let (store, hooks) = store_with_run();
        let error = finalize(&store, &request(RunState::Running, 10), &hooks).expect_err("reject");
        assert_eq!(
            error,
            FinalizeError::InvalidRequest("outcome must be terminal")
        );
    }

    #[test]
    fn stale_evidence_is_rejected_without_changing_state() {
        let (store, hooks) = store_with_run();
        store
            .update_observation(
                "run-1",
                &crate::task::run::store::ObservationPatch {
                    sub_state: None,
                    observed_at_ms: 100,
                    last_effective_at: None,
                    first_evidence_at: None,
                    produced_at: None,
                    degrade_kinds: vec![DegradeKind::NoAdapter],
                },
            )
            .expect("watermark");
        let outcome = finalize(&store, &request(RunState::Completed, 50), &hooks).expect("stale");
        assert!(matches!(outcome, FinalizeOutcome::RejectedStale { .. }));
        let run = store.load("run-1").expect("load").expect("row");
        assert_eq!(run.status.state(), RunState::Running);
        assert!(!run.is_terminal());
    }

    #[test]
    fn derivation_failure_keeps_authoritative_row() {
        let (store, _) = store_with_run();
        let hooks = RecordingHooks::failing("project_history");
        let error =
            finalize(&store, &request(RunState::Interrupted, 10), &hooks).expect_err("error");
        assert!(matches!(
            error,
            FinalizeError::Derivation {
                step: "project_history",
                ..
            }
        ));
        let run = store.load("run-1").expect("load").expect("row");
        assert_eq!(run.status.state(), RunState::Interrupted);
    }

    #[test]
    fn timestamp_format_matches_utc_iso_millis() {
        assert_eq!(format_utc_ms(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(format_utc_ms(1_700_000_000_123), "2023-11-14T22:13:20.123Z");
    }

    #[test]
    fn status_round_trip_keeps_running_alias() {
        let status = RunStatus::running(RunSubState::WaitingInput);
        assert_eq!(status.as_wire(), "asking");
        assert_eq!(super::super::model::RunState::Running.as_wire(), "running");
    }
}
