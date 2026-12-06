//! 语音输入会话状态机（纯逻辑 + 进程内单例持有）。
//!
//! 采集、录音上限、实时文本与终态判定都由语音服务的流式链路推进；本模块只维护
//! 调用方视角的会话投影（相位、归属、实时文本、任务视图与错误码），前端只读。
//! 状态迁移不触碰宿主原语，native 单测可直接覆盖。

use std::sync::{Mutex, MutexGuard, OnceLock};

use serde_json::{json, Value};

use super::error::{self, VoiceError, ALREADY_RECORDING, NOT_RECORDING, RESULT_TIMEOUT};

/// 等待识别终态的上限：语音服务收尾窗 5 s，留出任务收敛余量。
pub(crate) const RESULT_WAIT_MS: u64 = 120_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Phase {
    Idle,
    Starting,
    Recording,
    Transcribing,
    Completed,
    Failed,
    Cancelled,
}

impl Phase {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Starting => "starting",
            Self::Recording => "recording",
            Self::Transcribing => "transcribing",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }

    pub(crate) fn is_active(self) -> bool {
        matches!(self, Self::Starting | Self::Recording | Self::Transcribing)
    }
}

#[derive(Debug, Clone)]
pub(crate) struct VoiceSession {
    pub(crate) phase: Phase,
    /// 语音文本的归属会话（终端 / 运行）
    pub(crate) session_id: Option<String>,
    /// 语音服务回带的调用方归属键（缺省为 None）
    pub(crate) owner_key: Option<String>,
    /// 语音服务侧的流式会话令牌
    pub(crate) speech_session: Option<String>,
    pub(crate) started_at_ms: Option<u64>,
    pub(crate) elapsed_ms: u64,
    pub(crate) audio_bytes: u64,
    pub(crate) job_id: Option<String>,
    pub(crate) channel: Option<String>,
    pub(crate) text: Option<String>,
    /// 录音中/失败时保留的整段实时文本（不因终态失败被清空）
    pub(crate) partial_text: String,
    pub(crate) committed_text: String,
    pub(crate) tentative_text: String,
    pub(crate) seq: u64,
    /// 正常收尾但未识别到语音：成功且文本为空
    pub(crate) no_speech: bool,
    /// 失败时是否可尝试重试：有服务侧缓存时为真；无终态任务信息时按令牌在手
    /// 乐观放开，缓存是否真的可用由重试命令在服务侧显性裁决。
    pub(crate) retryable: bool,
    pub(crate) replay_available: bool,
    pub(crate) code: Option<&'static str>,
    /// 语音服务错误分类（auth-failed / network / …），供界面区分文案
    pub(crate) service_kind: Option<String>,
    pub(crate) message: Option<String>,
    pub(crate) deadline_ms: Option<u64>,
    pub(crate) submit_tick: u64,
}

impl VoiceSession {
    pub(crate) fn starting(session_id: Option<String>, now_ms: Option<u64>) -> Self {
        Self {
            phase: Phase::Starting,
            session_id,
            owner_key: None,
            speech_session: None,
            started_at_ms: now_ms,
            elapsed_ms: 0,
            audio_bytes: 0,
            job_id: None,
            channel: None,
            text: None,
            partial_text: String::new(),
            committed_text: String::new(),
            tentative_text: String::new(),
            seq: 0,
            no_speech: false,
            retryable: false,
            replay_available: false,
            code: None,
            service_kind: None,
            message: None,
            deadline_ms: None,
            submit_tick: 0,
        }
    }

    pub(crate) fn mark_streaming(mut self, speech_session: String, now_ms: Option<u64>) -> Self {
        self.phase = Phase::Recording;
        self.speech_session = Some(speech_session);
        self.started_at_ms = now_ms.or(self.started_at_ms);
        self
    }

    /// 应用一次实时文本快照（录音中）。
    pub(crate) fn record_stream(&mut self, view: &Value, now_ms: Option<u64>) {
        if let Some(partial) = view.get("partialText").and_then(Value::as_str) {
            self.partial_text = partial.to_string();
        }
        if let Some(committed) = view.get("committedText").and_then(Value::as_str) {
            self.committed_text = committed.to_string();
        }
        if let Some(tentative) = view.get("tentativeText").and_then(Value::as_str) {
            self.tentative_text = tentative.to_string();
        }
        if let Some(seq) = view.get("seq").and_then(Value::as_u64) {
            self.seq = seq;
        }
        if let Some(owner_key) = view.get("ownerKey").and_then(Value::as_str) {
            self.owner_key = Some(owner_key.to_string());
        }
        if let Some(bytes) = view.get("bytes").and_then(Value::as_u64) {
            self.audio_bytes = bytes;
        }
        if let Some(started) = self.started_at_ms {
            if let Some(now) = now_ms {
                self.elapsed_ms = now.saturating_sub(started);
            }
        }
        if view.get("noSpeech").and_then(Value::as_bool) == Some(true) {
            self.no_speech = true;
        }
        if let Some(retryable) = view.get("retryable").and_then(Value::as_bool) {
            self.retryable = retryable;
        }
        if let Some(replay_available) = view.get("replayAvailable").and_then(Value::as_bool) {
            self.replay_available = replay_available;
        }
        if let Some(error) = view.get("error") {
            if !error.is_null() {
                let kind = error.get("kind").and_then(Value::as_str);
                let message = error.get("message").and_then(Value::as_str);
                self.fail_stream(kind, message.unwrap_or("voice stream failed"));
            }
        }
    }

    pub(crate) fn begin_transcribing(
        &mut self,
        job: &Value,
        now_ms: Option<u64>,
        submit_tick: u64,
    ) {
        self.phase = Phase::Transcribing;
        self.job_id = job
            .get("jobId")
            .and_then(Value::as_str)
            .map(str::to_string)
            .filter(|value| !value.is_empty());
        self.channel = job
            .get("channel")
            .and_then(Value::as_str)
            .map(str::to_string);
        self.text = None;
        self.code = None;
        self.service_kind = None;
        self.message = None;
        self.retryable = false;
        self.replay_available = false;
        self.deadline_ms = now_ms.map(|now| now.saturating_add(RESULT_WAIT_MS));
        self.submit_tick = submit_tick;
    }

    /// 收敛一次任务查询结果；返回迁移后的相位（用于决定是否发事件）。
    pub(crate) fn apply_job(&mut self, job: &Value) -> Phase {
        if let Some(job_id) = job
            .get("jobId")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
        {
            self.job_id = Some(job_id.to_string());
        }
        if let Some(channel) = job.get("channel").and_then(Value::as_str) {
            self.channel = Some(channel.to_string());
        }
        if let Some(partial) = job.get("partialText").and_then(Value::as_str) {
            self.partial_text = partial.to_string();
        }
        if let Some(committed) = job.get("committedText").and_then(Value::as_str) {
            self.committed_text = committed.to_string();
        }
        if let Some(tentative) = job.get("tentativeText").and_then(Value::as_str) {
            self.tentative_text = tentative.to_string();
        }
        if let Some(seq) = job.get("seq").and_then(Value::as_u64) {
            self.seq = seq;
        }
        let state = job.get("state").and_then(Value::as_str).unwrap_or_default();
        match state {
            "completed" => {
                let text = job
                    .get("text")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .trim()
                    .to_string();
                self.no_speech = task_no_speech(job, &text);
                self.text = (!text.is_empty()).then_some(text);
                self.phase = Phase::Completed;
                self.code = None;
                self.service_kind = None;
                self.message = None;
                self.retryable = false;
                self.replay_available = false;
            }
            "failed" | "cancelled" => {
                let kind = job
                    .get("error")
                    .and_then(|error| error.get("kind"))
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let detail = job
                    .get("error")
                    .and_then(|error| error.get("message"))
                    .and_then(Value::as_str)
                    .or_else(|| job.get("error").and_then(Value::as_str))
                    .unwrap_or(state);
                self.fail_stream(kind.as_deref(), detail);
                self.retryable = job
                    .get("retryable")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                self.replay_available = job
                    .get("replayAvailable")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
            }
            _ => {}
        }
        self.phase
    }

    /// 失败但仍保留已识别文本（FAIL-03：不得先清空再报失败）。
    pub(crate) fn fail_stream(&mut self, kind: Option<&str>, message: impl Into<String>) {
        self.phase = Phase::Failed;
        self.code = Some(error::JOB_FAILED);
        self.service_kind = kind.map(str::to_string);
        self.message = Some(message.into());
        self.text = None;
        self.retryable = false;
        self.replay_available = false;
    }

    pub(crate) fn fail(&mut self, code: &'static str, message: impl Into<String>) {
        self.phase = Phase::Failed;
        self.code = Some(code);
        self.service_kind = None;
        self.message = Some(message.into());
        self.text = None;
        self.retryable = false;
        self.replay_available = false;
    }

    pub(crate) fn cancel(&mut self) {
        self.phase = Phase::Cancelled;
        self.text = None;
        self.code = None;
        self.service_kind = None;
        self.message = None;
    }

    /// 无终态任务信息时的失败收敛：令牌在手即视为可重试。
    pub(crate) fn enable_retry_if_token(&mut self) {
        self.retryable = self.speech_session.is_some();
    }

    /// 会话收敛后的令牌处置：已到终态且不可重试时丢弃，否则保留供重试。
    pub(crate) fn settle_retry_token(&mut self) {
        if self.phase != Phase::Transcribing && !self.retryable {
            self.speech_session = None;
        }
    }

    /// 识别等待是否已超过登记上限。
    ///
    /// 宿主时钟可用时按毫秒截止判定；不可用时按 tick 计数降级（tick 固定 1 s）。
    pub(crate) fn timed_out(&self, now_ms: Option<u64>, tick_count: u64) -> bool {
        match (self.deadline_ms, now_ms) {
            (Some(deadline), Some(now)) => now >= deadline,
            (Some(_), None) | (None, _) => {
                tick_count >= self.submit_tick.saturating_add(RESULT_WAIT_MS / 1_000)
            }
        }
    }

    pub(crate) fn view(&self) -> Value {
        json!({
            "ok": true,
            "phase": self.phase.as_str(),
            "sessionId": self.session_id,
            "ownerKey": self.owner_key,
            "speechSessionId": self.speech_session,
            "elapsedMs": self.elapsed_ms,
            "audioBytes": self.audio_bytes,
            "startedAtMs": self.started_at_ms,
            "jobId": self.job_id,
            "channel": self.channel,
            "text": self.text,
            "partialText": nullable(&self.partial_text),
            "committedText": nullable(&self.committed_text),
            "tentativeText": nullable(&self.tentative_text),
            "seq": self.seq,
            "noSpeech": self.no_speech,
            "retryable": self.retryable,
            "replayAvailable": self.replay_available,
            "code": self.code,
            "errorKind": self.service_kind,
            "message": self.message,
        })
    }
}

fn nullable(value: &str) -> Value {
    if value.is_empty() {
        Value::Null
    } else {
        Value::String(value.to_string())
    }
}

/// 正常收尾且无文本：优先信服务给的 `noSpeech`，再用文本空判定兜底。
fn task_no_speech(job: &Value, text: &str) -> bool {
    if job.get("noSpeech").and_then(Value::as_bool) == Some(true) {
        return true;
    }
    text.is_empty()
}

pub(crate) fn idle_view() -> Value {
    json!({
        "ok": true,
        "phase": "idle",
        "sessionId": null,
        "ownerKey": null,
        "speechSessionId": null,
        "elapsedMs": 0,
        "audioBytes": 0,
        "startedAtMs": null,
        "jobId": null,
        "channel": null,
        "text": null,
        "partialText": null,
        "committedText": null,
        "tentativeText": null,
        "seq": 0,
        "noSpeech": false,
        "retryable": false,
        "replayAvailable": false,
        "code": null,
        "errorKind": null,
        "message": null,
    })
}

/// 开始前检查：只允许 idle 或已收敛的终态开启新会话。
pub(crate) fn start_guard(current: Option<&VoiceSession>) -> Result<(), VoiceError> {
    match current.map(|session| session.phase) {
        Some(phase) if phase.is_active() => Err(VoiceError::new(
            ALREADY_RECORDING,
            "a voice session is in progress",
        )),
        _ => Ok(()),
    }
}

/// 停止前检查：只有 recording 可以提交识别。
pub(crate) fn stop_guard(current: Option<&VoiceSession>) -> Result<(), VoiceError> {
    match current.map(|session| session.phase) {
        Some(Phase::Recording) => Ok(()),
        _ => Err(VoiceError::new(NOT_RECORDING, "no active recording")),
    }
}

static SESSION: OnceLock<Mutex<Option<VoiceSession>>> = OnceLock::new();

fn store() -> &'static Mutex<Option<VoiceSession>> {
    SESSION.get_or_init(|| Mutex::new(None))
}

fn lock() -> MutexGuard<'static, Option<VoiceSession>> {
    store().lock().unwrap_or_else(|error| error.into_inner())
}

pub(crate) fn snapshot() -> Option<VoiceSession> {
    lock().clone()
}

pub(crate) fn take() -> Option<VoiceSession> {
    lock().take()
}

pub(crate) fn put(session: VoiceSession) {
    *lock() = Some(session);
}

pub(crate) fn clear() {
    *lock() = None;
}

pub(crate) fn timeout_error() -> VoiceError {
    VoiceError::new(RESULT_TIMEOUT, "recognition timed out")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn completed_job(text: &str) -> Value {
        json!({ "jobId": "sp-1", "state": "completed", "channel": "remote", "text": text })
    }

    #[test]
    fn start_is_rejected_while_session_is_active() {
        let recording = VoiceSession::starting(Some("s1".into()), Some(1))
            .mark_streaming("cap-1".into(), Some(1));
        assert!(start_guard(Some(&recording)).is_err());
        let completed = VoiceSession {
            phase: Phase::Completed,
            ..VoiceSession::starting(None, None)
        };
        assert!(start_guard(Some(&completed)).is_ok());
        assert!(start_guard(None).is_ok());
    }

    #[test]
    fn stop_requires_recording_phase() {
        let recording = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        assert!(stop_guard(Some(&recording)).is_ok());
        let transcribing = VoiceSession {
            phase: Phase::Transcribing,
            ..VoiceSession::starting(None, None)
        };
        assert!(stop_guard(Some(&transcribing)).is_err());
        assert_eq!(
            stop_guard(Some(&transcribing)).unwrap_err().code,
            NOT_RECORDING
        );
    }

    #[test]
    fn completed_job_moves_to_completed_with_trimmed_text() {
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        session.begin_transcribing(&json!({ "jobId": "sp-1", "state": "running" }), Some(10), 0);
        assert_eq!(
            session.apply_job(&completed_job("  hello  ")),
            Phase::Completed
        );
        assert_eq!(session.text.as_deref(), Some("hello"));
        assert_eq!(session.view()["phase"], json!("completed"));
    }

    #[test]
    fn empty_completed_text_is_no_speech_not_failure() {
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        session.begin_transcribing(&json!({ "jobId": "sp-1", "state": "running" }), Some(10), 0);
        assert_eq!(session.apply_job(&completed_job("   ")), Phase::Completed);
        assert!(session.text.is_none());
        assert!(session.no_speech);
        assert_eq!(session.code, None);
    }

    #[test]
    fn failed_job_keeps_service_error_and_partial_text() {
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        session.partial_text = "今天天气".into();
        session.begin_transcribing(&json!({ "jobId": "sp-1", "state": "running" }), Some(10), 0);
        let phase = session.apply_job(&json!({
            "jobId": "sp-1",
            "state": "failed",
            "partialText": "今天天气",
            "error": { "kind": "network", "message": "upstream reset" },
        }));
        assert_eq!(phase, Phase::Failed);
        assert_eq!(session.code, Some(error::JOB_FAILED));
        assert_eq!(session.service_kind.as_deref(), Some("network"));
        assert_eq!(session.message.as_deref(), Some("upstream reset"));
        assert_eq!(session.partial_text, "今天天气");
        assert_eq!(session.view()["partialText"], json!("今天天气"));
    }

    #[test]
    fn stream_snapshot_updates_committed_and_tentative() {
        let mut session =
            VoiceSession::starting(None, None).mark_streaming("cap-1".into(), Some(1_000));
        session.record_stream(
            &json!({
                "partialText": "今天天气不错",
                "committedText": "今天天气",
                "tentativeText": "不错",
                "seq": 2,
                "bytes": 3_200,
            }),
            Some(1_400),
        );
        assert_eq!(session.committed_text, "今天天气");
        assert_eq!(session.tentative_text, "不错");
        assert_eq!(session.seq, 2);
        assert_eq!(session.elapsed_ms, 400);
        assert_eq!(session.audio_bytes, 3_200);
    }

    #[test]
    fn stream_failure_stops_recording_and_keeps_text() {
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        session.partial_text = "已识别".into();
        session.record_stream(
            &json!({
                "partialText": "已识别",
                "sessionState": "failed",
                "error": { "kind": "auth-failed", "message": "invalid appid" },
            }),
            None,
        );
        assert_eq!(session.phase, Phase::Failed);
        assert_eq!(session.service_kind.as_deref(), Some("auth-failed"));
        assert_eq!(session.partial_text, "已识别");
    }

    #[test]
    fn stream_snapshot_passes_owner_key_and_defaults_to_none() {
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        session.record_stream(
            &json!({ "ownerKey": "terminal-1", "partialText": "今天" }),
            None,
        );
        assert_eq!(session.owner_key.as_deref(), Some("terminal-1"));
        assert_eq!(session.view()["ownerKey"], json!("terminal-1"));
        let idle = VoiceSession::starting(None, None);
        assert!(idle.view()["ownerKey"].is_null());
    }

    #[test]
    fn timeout_prefers_deadline_then_falls_back_to_ticks() {
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        session.begin_transcribing(&json!({ "jobId": "sp-1" }), Some(1_000), 7);
        assert!(!session.timed_out(Some(1_000 + RESULT_WAIT_MS - 1), 0));
        assert!(session.timed_out(Some(1_000 + RESULT_WAIT_MS), 0));
        assert!(!session.timed_out(None, 7 + RESULT_WAIT_MS / 1_000 - 1));
        assert!(session.timed_out(None, 7 + RESULT_WAIT_MS / 1_000));
    }

    #[test]
    fn cancel_is_terminal_and_drops_text() {
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        session.text = Some("draft".into());
        session.cancel();
        assert_eq!(session.phase, Phase::Cancelled);
        assert!(session.text.is_none());
    }

    #[test]
    fn retry_gate_follows_token_and_terminal_state() {
        // 无令牌：失败也不放开重试门
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-1".into(), None);
        session.speech_session = None;
        session.fail(error::JOB_FAILED, "upstream reset");
        session.enable_retry_if_token();
        assert!(!session.retryable);
        session.settle_retry_token();
        assert!(session.speech_session.is_none());

        // 有令牌：失败按令牌在手放开重试门，收敛时保留令牌
        let mut session = VoiceSession::starting(None, None).mark_streaming("cap-7".into(), None);
        session.fail(error::JOB_FAILED, "upstream reset");
        session.enable_retry_if_token();
        assert!(session.retryable);
        session.settle_retry_token();
        assert_eq!(session.speech_session.as_deref(), Some("cap-7"));

        // 正常收敛且不可重试：令牌随终态丢弃
        let mut session =
            VoiceSession::starting(None, None).mark_streaming("cap-8".into(), Some(1_000));
        session.begin_transcribing(
            &json!({ "jobId": "sp-1", "state": "running" }),
            Some(1_000),
            0,
        );
        session.apply_job(&completed_job("hello"));
        session.settle_retry_token();
        assert_eq!(session.phase, Phase::Completed);
        assert!(session.speech_session.is_none());
    }

    #[test]
    fn transcribing_phase_keeps_token_for_late_failure() {
        let mut session =
            VoiceSession::starting(Some("s1".into()), None).mark_streaming("cap-9".into(), None);
        session.begin_transcribing(&json!({ "jobId": "sp-1", "state": "running" }), None, 0);
        session.settle_retry_token();
        assert_eq!(session.phase, Phase::Transcribing);
        assert_eq!(session.speech_session.as_deref(), Some("cap-9"));
    }

    #[test]
    fn idle_view_has_zeroed_display_fields() {
        let view = idle_view();
        assert_eq!(view["phase"], json!("idle"));
        assert_eq!(view["elapsedMs"], json!(0));
        assert_eq!(view["audioBytes"], json!(0));
        assert_eq!(view["seq"], json!(0));
        assert!(view["code"].is_null());
    }

    #[test]
    fn runtime_errors_keep_codes_for_views() {
        assert_eq!(timeout_error().code, RESULT_TIMEOUT);
        assert_eq!(error::EMPTY_AUDIO, "voice-empty-audio");
    }
}
