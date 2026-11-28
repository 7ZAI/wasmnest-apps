//! 语音输入的周期推进：录音中兜底拉取、任务收敛与超时。
//!
//! 前端按 100 ms 周期主动拉取实时文本；这里的 1 s tick 只做兜底（前端被节流时
//! 文本仍会推进）与停止后的任务轮询。idle 时零宿主调用。

use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::Value;

use super::error;
use super::session::{self, Phase};
use crate::voice;

static TICK_COUNT: AtomicU64 = AtomicU64::new(0);

pub(crate) fn tick_count() -> u64 {
    TICK_COUNT.load(Ordering::Relaxed)
}

fn next_tick() -> u64 {
    TICK_COUNT.fetch_add(1, Ordering::Relaxed) + 1
}

/// 识别等待超过登记上限。
pub(crate) fn should_timeout(
    session: &session::VoiceSession,
    now_ms: Option<u64>,
    tick_count: u64,
) -> bool {
    session.timed_out(now_ms, tick_count)
}

/// 超时收敛：没有终态任务信息，令牌在手即保持重试门开启。
fn timeout_failure(current: &mut session::VoiceSession) {
    current.fail(error::RESULT_TIMEOUT, "recognition timed out");
    current.enable_retry_if_token();
}

/// 推进一次语音状态；返回当前视图。
pub(crate) fn tick_now(now_ms: Option<u64>) -> Value {
    let tick = next_tick();
    let Some(snapshot) = session::snapshot() else {
        return session::idle_view();
    };

    match snapshot.phase {
        Phase::Recording => voice::preview(),
        Phase::Transcribing => {
            let Some(mut current) = session::take() else {
                return session::idle_view();
            };
            let job_id = current.job_id.clone().unwrap_or_default();
            if should_timeout(&current, now_ms, tick) {
                timeout_failure(&mut current);
            } else if job_id.is_empty() {
                current.fail(error::JOB_FAILED, "recognition job id missing");
                current.enable_retry_if_token();
            } else {
                match voice::transcribe_result_result(&job_id) {
                    Ok(job) => {
                        current.apply_job(&job);
                    }
                    Err(failure) => {
                        current.fail_stream(None, failure.message);
                        current.enable_retry_if_token();
                    }
                }
            }
            current.settle_retry_token();
            let view = current.view();
            session::put(current);
            voice::emit_view(&view);
            view
        }
        Phase::Idle | Phase::Starting | Phase::Completed | Phase::Failed | Phase::Cancelled => {
            snapshot.view()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn timeout_uses_deadline_when_clock_is_available() {
        let mut current = session::VoiceSession::starting(None, Some(1_000))
            .mark_streaming("cap-1".into(), Some(1_000));
        current.begin_transcribing(&json!({ "jobId": "sp-1" }), Some(1_000), 0);
        assert!(!should_timeout(
            &current,
            Some(1_000 + session::RESULT_WAIT_MS - 1),
            0
        ));
        assert!(should_timeout(
            &current,
            Some(1_000 + session::RESULT_WAIT_MS),
            0
        ));
    }

    #[test]
    fn timeout_falls_back_to_tick_count_without_clock() {
        let mut current =
            session::VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        current.begin_transcribing(&json!({ "jobId": "sp-1" }), None, 5);
        assert!(!should_timeout(&current, None, 5));
        assert!(should_timeout(
            &current,
            None,
            5 + session::RESULT_WAIT_MS / 1_000
        ));
    }

    #[test]
    fn timeout_failure_keeps_retry_gate_open_only_with_token() {
        let mut current =
            session::VoiceSession::starting(None, None).mark_streaming("cap-3".into(), None);
        current.begin_transcribing(&json!({ "jobId": "sp-1" }), None, 0);
        timeout_failure(&mut current);
        assert_eq!(current.phase, session::Phase::Failed);
        assert_eq!(current.code, Some(error::RESULT_TIMEOUT));
        assert!(current.retryable, "令牌在手：超时后仍可尝试缓存重试");
        assert_eq!(current.speech_session.as_deref(), Some("cap-3"));
        current.settle_retry_token();
        assert_eq!(current.speech_session.as_deref(), Some("cap-3"));

        let mut current =
            session::VoiceSession::starting(None, None).mark_streaming("cap-4".into(), None);
        current.speech_session = None;
        current.begin_transcribing(&json!({ "jobId": "sp-1" }), None, 0);
        timeout_failure(&mut current);
        assert!(!current.retryable, "无令牌：超时后没有可重试的缓存");
    }
}
