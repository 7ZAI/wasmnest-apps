//! 助手语音输入：语音服务流式听写 → 实时文本 → 识别结果填入输入框。
//!
//! 正式听写复用语音服务的 `capture-stream-*` 链路：采集、录音上限、实时文本与
//! 终态判定都在语音服务侧推进，本模块只做调用方（开麦前探测、读取快照、停止与
//! 终态收敛），前端只读视图并在完成后把文本填进输入框，不自动发送。
//!
//! 失败一律显性上抛（服务未就绪 / 采集失败 / 识别失败 / 超时），已识别文本在
//! 失败时仍可取；音频与识别文本都不进日志。

#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

pub(crate) mod error;
pub(crate) mod session;
pub(crate) mod tick;

use serde_json::{json, Value};

use error::VoiceError;
use session::VoiceSession;

const SPEECH_PLUGIN_ID: &str = "com.wasmnest.speech";

/// 前端状态事件名；载荷与 `assistant.voice.status` 同构。
pub(crate) const EVENT_VOICE_STATE: &str = "voice:state";

/// 流式开始 / 停止超时：语音服务在收尾窗内完成建连或收尾。
const STREAM_TIMEOUT_MS: u64 = 20_000;

/// 流式拉取超时：单次拉取是本地音频帧 + 内存合并，慢只说明服务异常。
const STREAM_PULL_TIMEOUT_MS: u64 = 10_000;

/// 查询互调超时：任务表查询是本地内存读，慢只说明服务异常，应尽快报错。
const RESULT_TIMEOUT_MS: u64 = 15_000;

/// 就绪探测超时：只读判定，失败应尽快把「服务没起 / 没配」交给用户。
const PROBE_TIMEOUT_MS: u64 = 5_000;

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{ConfigKey, HostBus, HostConfig, HostEvents, HostLog};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::plugin_api;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 语音服务互调消费面（只镜像本模块真正调用的条目，避免跟随对侧新增）
#[cfg(target_arch = "wasm32")]
#[plugin_api(manifest = "../../../../servers/speech/desktop/plugin.json")]
#[allow(dead_code)]
trait SpeechApi {
    /// 开始流式听写
    #[api("capture-stream-start")]
    fn capture_stream_start(request: Value) -> Result<Value, String>;

    /// 读取实时文本（含已定稿段与未定稿尾串）
    #[api("capture-stream-pull")]
    fn capture_stream_pull(session_id: String) -> Result<Value, String>;

    /// 停止流式听写并取终态任务视图
    #[api("capture-stream-stop")]
    fn capture_stream_stop(session_id: String) -> Result<Value, String>;

    /// 放弃流式听写
    #[api("capture-stream-cancel")]
    fn capture_stream_cancel(session_id: String) -> Result<Value, String>;

    /// 用失败会话缓存重新识别（callerTag 保留调用方归属）
    #[api("capture-stream-retry")]
    fn capture_stream_retry(request: Value) -> Result<Value, String>;

    #[api("transcribe-result")]
    fn transcribe_result(job_id: String) -> Result<Value, String>;

    #[api("channels-probe")]
    fn channels_probe() -> Result<Value, String>;
}

fn voice_ok(mut view: Value) -> Value {
    if let Some(object) = view.as_object_mut() {
        object.insert("ok".to_string(), Value::Bool(true));
    }
    view
}

fn voice_failure(failure: &VoiceError) -> Value {
    failure.to_value()
}

/// 语音服务是否至少有一条可用通道；回复保留通道明细。
pub fn probe() -> Value {
    match probe_result() {
        Ok(view) => voice_ok(view),
        Err(failure) => voice_failure(&failure),
    }
}

fn probe_result() -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        let reply = SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(PROBE_TIMEOUT_MS)
            .channels_probe()
            .map_err(|detail| {
                VoiceError::new(
                    error::SERVICE_UNAVAILABLE,
                    format!("channels-probe failed: {detail}"),
                )
            })?;
        probe_reply(&reply)
    }
    #[cfg(not(target_arch = "wasm32"))]
    Err(error::runtime_unavailable())
}

/// 开始录音：就绪探测 → 打开并启动采集，一次动作完成。
pub fn capture_start(args: &Value) -> Value {
    match capture_start_result(args) {
        Ok(view) => voice_ok(view),
        Err(failure) => voice_failure(&failure),
    }
}

fn capture_start_result(args: &Value) -> Result<Value, VoiceError> {
    let _ = args;
    let current = session::snapshot();
    session::start_guard(current.as_ref())?;
    session::clear();
    if !crate::tick::timer_ready() {
        return Err(VoiceError::new(
            error::WAIT_UNSUPPORTED,
            "host timer is unavailable; automatic stop and result waiting are disabled",
        ));
    }
    let previous_speech_session = current
        .as_ref()
        .and_then(|session| session.speech_session.clone());
    let probe = probe_result()?;
    if probe.get("available").and_then(Value::as_bool) != Some(true) {
        return Err(VoiceError::new(
            error::SERVICE_NOT_READY,
            "voice service has no available channel",
        ));
    }

    let reply = match stream_start() {
        Ok(reply) => reply,
        Err(failure) => {
            if failure.message.contains("capture-already-running") {
                if let Some(stale) = previous_speech_session.as_deref() {
                    let _ = stream_cancel(stale);
                }
            }
            return Err(failure);
        }
    };
    let speech_session = reply
        .get("sessionId")
        .and_then(Value::as_str)
        .map(str::to_string)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            VoiceError::new(
                error::SERVICE_UNAVAILABLE,
                "capture-stream-start returned no session id",
            )
        })?;
    let recording =
        VoiceSession::starting(current_time_ms()).mark_streaming(speech_session, current_time_ms());
    let view = recording.view();
    session::put(recording);
    emit_view(&view);
    Ok(view)
}

/// 停止录音 → 拉空帧环 → 提交语音服务识别。
pub fn capture_stop() -> Value {
    match capture_stop_result() {
        Ok(view) => voice_ok(view),
        Err(failure) => voice_failure(&failure),
    }
}

fn capture_stop_result() -> Result<Value, VoiceError> {
    let current = session::take();
    if let Err(failure) = session::stop_guard(current.as_ref()) {
        if let Some(session) = current {
            session::put(session);
        }
        return Err(failure);
    }
    let session = current.expect("stop guard requires a session");
    let session = stop_session(session, current_time_ms());
    let view = session.view();
    session::put(session);
    emit_view(&view);
    Ok(view)
}

/// 把一条 recording 会话推进到 transcribing/终态；由停止命令与自动收尾共用。
pub(crate) fn stop_session(mut current: VoiceSession, now_ms: Option<u64>) -> VoiceSession {
    let Some(speech_session) = current.speech_session.clone() else {
        current.fail(error::NOT_RECORDING, "no active recording");
        return current;
    };

    let reply = match stream_stop(&speech_session) {
        Ok(reply) => reply,
        Err(failure) => {
            // 传输失败时服务侧可能已完成收尾并把音频写入重放缓存：令牌留在会话上
            // 并按令牌在手放开重试门，缓存是否真的可用由重试命令在服务侧显性裁决。
            current.fail_stream(None, failure.message);
            current.enable_retry_if_token();
            return current;
        }
    };
    let job = job_view(&reply);
    current.begin_transcribing(&job, now_ms, tick::tick_count());
    current.apply_job(&job);
    // 令牌保留到会话收敛：转写中的迟到失败仍可用缓存重试；已收敛且不可重试的
    // 终态才丢弃。
    current.settle_retry_token();

    #[cfg(target_arch = "wasm32")]
    WasmHost.log_info(&format!(
        "assistant voice stream stopped: state={}",
        job.get("state")
            .and_then(Value::as_str)
            .unwrap_or("unknown")
    ));
    current
}

/// 取消录音（不提交识别）；无会话时幂等成功。
pub fn capture_cancel() -> Value {
    let current = session::take();
    match current {
        Some(mut session) if session.phase.is_active() => {
            if let Some(speech_session) = session.speech_session.clone() {
                let _ = stream_cancel(&speech_session);
            }
            session.speech_session = None;
            session.cancel();
            let view = session.view();
            session::put(session);
            emit_view(&view);
            voice_ok(json!({
                "phase": "cancelled",
                "cancelled": true,
                "elapsedMs": view.get("elapsedMs").cloned().unwrap_or(json!(0)),
                "audioBytes": view.get("audioBytes").cloned().unwrap_or(json!(0)),
                "code": null,
                "message": null,
                "text": null,
            }))
        }
        Some(session) => {
            session::put(session);
            voice_ok(json!({ "phase": "idle", "cancelled": false }))
        }
        None => voice_ok(json!({ "phase": "idle", "cancelled": false })),
    }
}

/// 只读权威快照（零宿主调用），供前端挂载时对齐。
pub fn status() -> Value {
    session::snapshot()
        .map(|session| session.view())
        .unwrap_or_else(session::idle_view)
}

/// 拉取一次实时文本：前端按 100 ms 周期驱动，首字可见目标 ≤ 800 ms。
///
/// 只在文本版本或相位变化时发事件；失败立即收敛为 failed（不等用户停止）。
pub fn preview() -> Value {
    let Some(mut current) = session::snapshot() else {
        return voice_ok(session::idle_view());
    };
    if current.phase != session::Phase::Recording {
        return voice_ok(current.view());
    }
    let Some(speech_session) = current.speech_session.clone() else {
        return voice_ok(current.view());
    };
    let release_token = speech_session.clone();
    let before = (
        current.phase,
        current.seq,
        current.partial_text.clone(),
        current.audio_bytes,
    );
    match stream_pull(&speech_session) {
        Ok(reply) => {
            current.record_stream(&reply, current_time_ms());
            if current.phase == session::Phase::Failed {
                match stream_stop(&release_token) {
                    Ok(stop_reply) => {
                        current.apply_job(&job_view(&stop_reply));
                    }
                    // 收尾命令也失败时没有终态任务信息：令牌在手即放开重试门。
                    Err(_) => current.enable_retry_if_token(),
                }
                current.settle_retry_token();
            } else if reply.get("autoFinished").and_then(Value::as_bool) == Some(true) {
                current.begin_transcribing(&reply, current_time_ms(), tick::tick_count());
                current.apply_job(&reply);
            }
            let view = current.view();
            let changed = before
                != (
                    current.phase,
                    current.seq,
                    current.partial_text.clone(),
                    current.audio_bytes,
                );
            session::put(current);
            if changed {
                emit_view(&view);
            }
            voice_ok(view)
        }
        Err(failure) => {
            current.fail_stream(None, failure.message.clone());
            match stream_stop(&release_token) {
                Ok(stop_reply) => {
                    current.apply_job(&job_view(&stop_reply));
                }
                Err(_) => current.enable_retry_if_token(),
            }
            current.settle_retry_token();
            let retryable = current.retryable;
            let view = current.view();
            session::put(current);
            emit_view(&view);
            if retryable {
                voice_ok(view)
            } else {
                voice_failure(&failure)
            }
        }
    }
}

/// 用户显式重试失败会话（仅失败且缓存可用）。
pub fn retry() -> Value {
    match retry_result() {
        Ok(view) => voice_ok(view),
        Err(failure) => voice_failure(&failure),
    }
}

fn retry_result() -> Result<Value, VoiceError> {
    let mut current = session::snapshot().ok_or_else(|| {
        VoiceError::new(
            error::VOICE_NOT_RETRYABLE,
            "there is no failed voice session",
        )
    })?;
    if current.phase != session::Phase::Failed || !current.retryable {
        return Err(VoiceError::new(
            error::VOICE_NOT_RETRYABLE,
            "the failed session has no reusable audio",
        ));
    }
    let speech_session = current.speech_session.clone().ok_or_else(|| {
        VoiceError::new(
            error::VOICE_NOT_RETRYABLE,
            "the failed session has no speech session token",
        )
    })?;
    let reply = stream_retry(&speech_session)?;
    let job = job_view(&reply);
    current.begin_transcribing(&job, current_time_ms(), tick::tick_count());
    current.apply_job(&job);
    current.settle_retry_token();
    let view = current.view();
    session::put(current);
    emit_view(&view);
    Ok(view)
}

/// 统一 tick 的语音推进入口。
pub(crate) fn tick_now(now_ms: Option<u64>) -> Value {
    tick::tick_now(now_ms)
}

pub(crate) fn transcribe_result_result(job_id: &str) -> Result<Value, VoiceError> {
    if job_id.trim().is_empty() {
        return Err(VoiceError::new(error::INVALID_REQUEST, "jobId is required"));
    }
    #[cfg(target_arch = "wasm32")]
    {
        let reply = SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(RESULT_TIMEOUT_MS)
            .transcribe_result(job_id.to_string())
            .map_err(|detail| {
                VoiceError::new(
                    error::SERVICE_UNAVAILABLE,
                    format!("transcribe-result failed: {detail}"),
                )
            })?;
        Ok(job_view(&reply))
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = job_id;
        Err(error::runtime_unavailable())
    }
}

/// `channels-probe` 回复 → 就绪判定（纯函数，native 可测）
fn probe_reply(reply: &Value) -> Result<Value, VoiceError> {
    let channels = reply
        .get("channels")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            VoiceError::new(error::SERVICE_UNAVAILABLE, "invalid channels-probe reply")
        })?;
    let available = channels
        .iter()
        .any(|channel| channel.get("available").and_then(Value::as_bool) == Some(true));
    if available {
        return Ok(json!({ "available": true, "channels": channels }));
    }
    let reasons: Vec<String> = channels
        .iter()
        .filter_map(|channel| {
            let name = channel.get("channel").and_then(Value::as_str)?;
            match channel.get("reason").and_then(Value::as_str) {
                Some(reason) => Some(format!("{name}: {reason}")),
                None => Some(name.to_string()),
            }
        })
        .collect();
    let detail = if reasons.is_empty() {
        "no channel configured".to_string()
    } else {
        reasons.join("; ")
    };
    Err(VoiceError::new(error::SERVICE_NOT_READY, detail))
}

/// 任务视图收敛：只透出前端需要的字段（音频永不出现在回复里）。
fn job_view(reply: &Value) -> Value {
    let field = |name: &str| reply.get(name).cloned().unwrap_or(Value::Null);
    json!({
        "jobId": field("jobId"),
        "channel": field("channel"),
        "provider": field("provider"),
        "state": field("state"),
        "sessionState": field("sessionState"),
        "text": field("text"),
        "partialText": field("partialText"),
        "committedText": field("committedText"),
        "tentativeText": field("tentativeText"),
        "seq": field("seq"),
        "noSpeech": field("noSpeech"),
        "retryable": field("retryable"),
        "replayAvailable": field("replayAvailable"),
        "error": field("error"),
        "audioBytes": field("audioBytes"),
    })
}

/// 构造流式开始请求（callerTag 固定为助手，服务侧据此保留调用方归属）。
fn stream_request() -> Value {
    json!({ "callerTag": "assistant" })
}

fn stream_start() -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(STREAM_TIMEOUT_MS)
            .capture_stream_start(stream_request())
            .map_err(|detail| {
                VoiceError::new(
                    error::SERVICE_UNAVAILABLE,
                    format!("capture-stream-start failed: {detail}"),
                )
            })
    }
    #[cfg(not(target_arch = "wasm32"))]
    Err(error::runtime_unavailable())
}

fn stream_pull(session_id: &str) -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(STREAM_PULL_TIMEOUT_MS)
            .capture_stream_pull(session_id.to_string())
            .map_err(|detail| {
                VoiceError::new(
                    error::SERVICE_UNAVAILABLE,
                    format!("capture-stream-pull failed: {detail}"),
                )
            })
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = session_id;
        Err(error::runtime_unavailable())
    }
}

fn stream_stop(session_id: &str) -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(STREAM_TIMEOUT_MS)
            .capture_stream_stop(session_id.to_string())
            .map_err(|detail| {
                VoiceError::new(
                    error::SERVICE_UNAVAILABLE,
                    format!("capture-stream-stop failed: {detail}"),
                )
            })
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = session_id;
        Err(error::runtime_unavailable())
    }
}

fn stream_cancel(session_id: &str) -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(STREAM_TIMEOUT_MS)
            .capture_stream_cancel(session_id.to_string())
            .map_err(|detail| {
                VoiceError::new(
                    error::SERVICE_UNAVAILABLE,
                    format!("capture-stream-cancel failed: {detail}"),
                )
            })
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = session_id;
        Err(error::runtime_unavailable())
    }
}

fn stream_retry(session_id: &str) -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        // 复用 start 的请求形状（callerTag），补上会话令牌；服务侧用它给重试出的
        // 新任务保留调用方归属。
        let mut request = stream_request();
        request["sessionId"] = json!(session_id);
        SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(STREAM_TIMEOUT_MS)
            .capture_stream_retry(request)
            .map_err(|detail| {
                let detail_text = detail.to_string();
                let code = if detail_text.contains("replay-unavailable") {
                    error::REPLAY_UNAVAILABLE
                } else {
                    error::SERVICE_UNAVAILABLE
                };
                VoiceError::new(code, format!("capture-stream-retry failed: {detail_text}"))
            })
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = session_id;
        Err(error::runtime_unavailable())
    }
}

fn current_time_ms() -> Option<u64> {
    #[cfg(target_arch = "wasm32")]
    {
        WasmHost
            .config_get(ConfigKey::CurrentTimeMs)
            .ok()
            .flatten()
            .and_then(|value| value.parse::<u64>().ok())
    }
    #[cfg(not(target_arch = "wasm32"))]
    None
}

pub(crate) fn emit_view(view: &Value) {
    #[cfg(target_arch = "wasm32")]
    WasmHost.emit_event(EVENT_VOICE_STATE, view);
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = view;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probe_requires_at_least_one_available_channel() {
        let ready = json!({
            "channels": [
                { "channel": "local", "available": false, "reason": "model not installed" },
                { "channel": "remote", "available": true, "reason": null },
            ]
        });
        let view = probe_reply(&ready).expect("ready");
        assert_eq!(view["available"], json!(true));
        assert_eq!(view["channels"][0]["channel"], json!("local"));

        let not_ready = json!({
            "channels": [
                { "channel": "local", "available": false, "reason": "local channel disabled" },
                { "channel": "remote", "available": false, "reason": "missing-credentials" },
            ]
        });
        let failure = probe_reply(&not_ready).expect_err("must fail");
        assert_eq!(failure.code, error::SERVICE_NOT_READY);
        assert!(failure.message.contains("local channel disabled"));
        assert!(failure.message.contains("missing-credentials"));
    }

    #[test]
    fn probe_rejects_malformed_reply() {
        let failure = probe_reply(&json!({ "unexpected": true })).expect_err("must fail");
        assert_eq!(failure.code, error::SERVICE_UNAVAILABLE);
    }

    #[test]
    fn stop_without_recording_is_explicit() {
        session::clear();
        let view = capture_stop();
        assert_eq!(view["ok"], json!(false));
        assert_eq!(view["code"], json!(error::NOT_RECORDING));
    }

    #[test]
    fn stop_transport_failure_keeps_retry_available() {
        session::clear();
        let recording = VoiceSession::starting(None).mark_streaming("cap-42".into(), Some(1_000));
        session::put(recording);

        let view = stop_session(session::take().expect("session stored"), None);
        assert_eq!(view.phase, session::Phase::Failed);
        assert_eq!(view.code, Some(error::JOB_FAILED));
        assert!(view.retryable, "传输失败也要把重试门留在令牌上");
        assert_eq!(view.speech_session.as_deref(), Some("cap-42"));
    }

    #[test]
    fn retry_after_stop_failure_reaches_service_adjudication() {
        session::clear();
        let mut failed = VoiceSession::starting(None).mark_streaming("cap-43".into(), None);
        failed.fail(error::JOB_FAILED, "stop failed");
        failed.retryable = true;
        session::put(failed);

        // 重试门放行后，传输错误在服务侧显性上抛（native 为 runtime 不可用），
        // 不得回退成 voice-not-retryable 的门拒绝。
        let view = retry();
        assert_eq!(view["ok"], json!(false));
        assert_eq!(view["code"], json!(error::RUNTIME_UNAVAILABLE));
        let stored = session::snapshot().expect("failed session survives retry attempt");
        assert_eq!(stored.phase, session::Phase::Failed);
        assert!(stored.retryable);
    }

    #[test]
    fn cancel_without_session_is_idempotent() {
        session::clear();
        let view = capture_cancel();
        assert_eq!(view["ok"], json!(true));
        assert_eq!(view["cancelled"], json!(false));
        assert_eq!(view["phase"], json!("idle"));
    }

    #[test]
    fn stream_request_pins_caller_tag() {
        assert_eq!(stream_request()["callerTag"], json!("assistant"));
    }

    #[test]
    fn job_view_only_exposes_ui_fields() {
        let view = job_view(&json!({
            "jobId": "sp-1",
            "state": "running",
            "channel": "local",
            "text": null,
            "error": null,
            "audioBytes": 32000,
            "internalSecret": "do-not-leak",
        }));
        assert_eq!(view["jobId"], json!("sp-1"));
        assert_eq!(view["state"], json!("running"));
        assert_eq!(view["audioBytes"], json!(32000));
        assert!(view.get("internalSecret").is_none());
    }

    #[test]
    fn idle_status_is_zeroed_without_host_calls() {
        session::clear();
        let view = status();
        assert_eq!(view["phase"], json!("idle"));
        assert_eq!(view["elapsedMs"], json!(0));
    }
}
