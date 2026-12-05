//! 终端语音输入：语音服务流式听写 → 实时文本 → 用户确认后写入终端。
//!
//! 正式听写与语音服务页诊断录音共用同一条 `capture-stream-*` 链路：采集、录音上限、
//! 实时文本与终态判定都在语音服务侧推进，本模块只做调用方（开麦前探测、读取快照、
//! 停止与终态收敛），前端只读视图并在确认后写入草稿。
//!
//! 失败一律显性上抛（服务未就绪 / 采集失败 / 识别失败 / 超时），已识别文本在失败时
//! 仍可取；音频与识别文本都不进日志。

#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

pub(crate) mod error;
pub(crate) mod session;
pub(crate) mod tick;

use serde_json::{json, Value};

use error::VoiceError;
use session::VoiceSession;

/// 移动端语音面（JWT 保护）：就绪探测 + 提交音频 + 查询任务
#[allow(dead_code)]
pub const VOICE_HTTP_PATHS: &[&str] = &["voice/probe", "voice/transcribe", "voice/result"];

const SPEECH_PLUGIN_ID: &str = "com.wasmnest.speech";

/// 桌面语音开关键：与前端 `appStorageSet` 同一插件私有库。
const VOICE_SETTING_KEY: &str = "settings.voiceInput.enabled";

/// 前端状态事件名；载荷与 `session.voice.status` 同构。
pub(crate) const EVENT_VOICE_STATE: &str = "voice:state";

/// 语音服务对单次请求的音频上限（原始字节，8 MiB）。
const MAX_SUBMIT_BYTES: usize = 8 * 1024 * 1024;

/// 8 MiB 原始字节对应 base64 的长度上限（`ceil(n / 3) * 4`）。
const MAX_SUBMIT_BASE64_CHARS: usize = MAX_SUBMIT_BYTES.div_ceil(3) * 4;

/// 提交互调超时：远端供应商同步转写可能占用数十秒。
const SUBMIT_TIMEOUT_MS: u64 = 120_000;

/// 流式开始 / 停止超时：语音服务在收尾窗内完成建连或收尾。
const STREAM_TIMEOUT_MS: u64 = 20_000;

/// 流式拉取超时：单次拉取是本地音频帧 + 内存合并，慢只说明服务异常。
const STREAM_PULL_TIMEOUT_MS: u64 = 10_000;

/// 查询互调超时：任务表查询是本地内存读，慢只说明服务异常，应尽快报错。
const RESULT_TIMEOUT_MS: u64 = 15_000;

/// 就绪探测超时：只读判定，失败应尽快把「服务没起 / 没配」交给用户。
const PROBE_TIMEOUT_MS: u64 = 5_000;

/// 语音服务接受的音频容器白名单（与 speech 的 core 校验同词表）
const SUBMIT_CONTAINERS: &[&str] = &["wav", "mp3", "m4a", "webm", "ogg", "pcm"];

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{ConfigKey, HostBus, HostConfig, HostEvents, HostLog, HostStorage};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::plugin_api;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 语音服务互调消费面（只镜像本模块真正调用的条目，避免跟随对侧新增）
#[cfg(target_arch = "wasm32")]
#[plugin_api(manifest = "../../../../servers/speech/desktop/plugin.json")]
#[allow(dead_code)]
trait SpeechApi {
    /// 开始流式听写（与诊断录音同一链路）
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

    /// 用失败会话缓存重新识别（callerTag / ownerKey 保留调用方归属）
    #[api("capture-stream-retry")]
    fn capture_stream_retry(request: Value) -> Result<Value, String>;

    #[api("transcribe-submit")]
    fn transcribe_submit(request: Value) -> Result<Value, String>;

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

/// 服务注册状态与通道就绪状态；通道未配置不代表服务未注册。
pub fn probe() -> Value {
    probe_response(probe_result())
}

fn probe_response(result: Result<Value, VoiceError>) -> Value {
    match result {
        Ok(mut view) => {
            if let Some(object) = view.as_object_mut() {
                object.insert("registered".to_string(), Value::Bool(true));
            }
            voice_ok(view)
        }
        Err(failure) if failure.code == error::SERVICE_NOT_READY => json!({
            "ok": true,
            "registered": true,
            "available": false,
            "code": failure.code,
            "message": failure.message,
        }),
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

/// 开始录音：开关 → 就绪探测 → 打开并启动采集，一次动作完成。
pub fn capture_start(args: &Value) -> Value {
    match capture_start_result(args) {
        Ok(view) => voice_ok(view),
        Err(failure) => voice_failure(&failure),
    }
}

fn capture_start_result(args: &Value) -> Result<Value, VoiceError> {
    let current = session::snapshot();
    session::start_guard(current.as_ref())?;
    session::clear();
    if !voice_enabled() {
        return Err(VoiceError::new(
            error::DISABLED,
            "voice input is disabled in settings",
        ));
    }
    if !crate::tick::timer_ready() {
        return Err(VoiceError::new(
            error::WAIT_UNSUPPORTED,
            "host timer is unavailable; automatic stop and result waiting are disabled",
        ));
    }
    let session_id = args
        .get("sessionId")
        .and_then(Value::as_str)
        .map(str::to_string);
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

    let reply = match stream_start(session_id.as_deref()) {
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
    let recording = VoiceSession::starting(session_id, current_time_ms())
        .mark_streaming(speech_session, current_time_ms());
    let view = recording.view();
    session::put(recording);
    emit_view(&view);
    Ok(view)
}

/// 停止录音 → 拉空帧环 → 封 WAV → 提交语音服务。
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
        "bedcode voice stream stopped: state={}",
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
                "sessionId": view.get("sessionId").cloned().unwrap_or(Value::Null),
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
    let reply = stream_retry(&speech_session, current.session_id.as_deref())?;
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

/// 查询识别任务（HTTP 面仍使用；前端不再有对应命令）。
pub fn transcribe_result(job_id: &str) -> Value {
    match transcribe_result_result(job_id) {
        Ok(view) => voice_ok(view),
        Err(failure) => voice_failure(&failure),
    }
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

/// 移动端 HTTP 面：POST /api/voice/transcribe
pub fn submit_mobile_audio(request: &Value) -> Result<Value, String> {
    let sanitized = validate_submit_request(request)?;
    probe_result().map_err(|failure| format!("{}: {}", failure.code, failure.message))?;
    let reply = submit_audio_request(sanitized)
        .map_err(|failure| format!("{}: {}", failure.code, failure.message))?;
    Ok(job_view(&reply))
}

/// 语音 HTTP 分派入口（返回 `{status, body}` 形状，与仓库既有 REST 面一致）。
pub fn handle_http_endpoint(
    host: &wasmnest_plugin_api::wasm_host::WasmHost,
    method: &str,
    path: &str,
    body: &Value,
) -> Value {
    match path {
        "voice/probe" => {
            if method != "POST" {
                return wasmnest_plugin_api::http_response::error(
                    405,
                    &format!("Method not allowed: {method}"),
                );
            }
            match probe_result() {
                Ok(view) => wasmnest_plugin_api::http_response::ok_with_data(view),
                Err(failure) => {
                    wasmnest_plugin_api::host::HostLog::log_warn(
                        host,
                        &format!("voice probe http: {}: {}", failure.code, failure.message),
                    );
                    voice_error(&format!("{}: {}", failure.code, failure.message))
                }
            }
        }
        "voice/transcribe" => {
            if method != "POST" {
                return wasmnest_plugin_api::http_response::error(
                    405,
                    &format!("Method not allowed: {method}"),
                );
            }
            match submit_mobile_audio(body) {
                Ok(view) => wasmnest_plugin_api::http_response::ok_with_data(view),
                Err(message) => {
                    wasmnest_plugin_api::host::HostLog::log_warn(
                        host,
                        &format!("voice transcribe http: {message}"),
                    );
                    voice_error(&message)
                }
            }
        }
        "voice/result" => {
            if method != "POST" {
                return wasmnest_plugin_api::http_response::error(
                    405,
                    &format!("Method not allowed: {method}"),
                );
            }
            let job_id = body
                .get("jobId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty());
            match job_id {
                Some(job_id) => {
                    let view = transcribe_result(job_id);
                    if view.get("ok").and_then(Value::as_bool) == Some(false) {
                        let message = view
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("voice-failed");
                        wasmnest_plugin_api::host::HostLog::log_warn(
                            host,
                            &format!("voice result http: {message}"),
                        );
                        voice_error(message)
                    } else {
                        wasmnest_plugin_api::http_response::ok_with_data(view)
                    }
                }
                None => voice_error("voice-invalid-request: jobId required"),
            }
        }
        _ => wasmnest_plugin_api::http_response::error(
            404,
            &format!("Unknown voice endpoint: {path}"),
        ),
    }
}

/// 移动端错误口径与 sessions / projects REST 一致：HTTP 200 + `{code:1002, message}`。
fn voice_error(message: &str) -> Value {
    json!({ "status": 200, "body": { "code": 1002, "message": message } })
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

/// 移动端提交载荷校验（纯函数）：只放行已知容器与大小，不把任意 JSON 转给服务。
fn validate_submit_request(request: &Value) -> Result<Value, String> {
    let audio = request
        .get("audio")
        .and_then(Value::as_object)
        .ok_or_else(|| "voice-invalid-request: audio required".to_string())?;
    let container = audio
        .get("container")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "voice-invalid-request: audio.container required".to_string())?;
    if !SUBMIT_CONTAINERS.contains(&container) {
        return Err(format!(
            "voice-invalid-request: unsupported audio container '{container}'"
        ));
    }
    let encoded = audio
        .get("dataBase64")
        .and_then(Value::as_str)
        .ok_or_else(|| "voice-invalid-request: audio.dataBase64 required".to_string())?;
    if encoded.is_empty() {
        return Err("voice-invalid-request: audio.dataBase64 is empty".to_string());
    }
    if encoded.len() > MAX_SUBMIT_BASE64_CHARS {
        return Err("voice-too-long: audio exceeds the 8 MiB limit".to_string());
    }
    if container == "pcm" {
        let sample_rate = audio.get("sampleRate").and_then(Value::as_u64).unwrap_or(0);
        let channels = audio.get("channels").and_then(Value::as_u64).unwrap_or(0);
        if sample_rate == 0 || channels == 0 {
            return Err("voice-invalid-request: pcm requires sampleRate and channels".to_string());
        }
    }
    let mut sanitized = json!({
        "audio": {
            "container": container,
            "dataBase64": encoded,
        },
        "language": "auto",
        "callerTag": "bedcode-mobile",
    });
    if let Some(sample_rate) = audio.get("sampleRate").and_then(Value::as_u64) {
        sanitized["audio"]["sampleRate"] = json!(sample_rate);
    }
    if let Some(channels) = audio.get("channels").and_then(Value::as_u64) {
        sanitized["audio"]["channels"] = json!(channels);
    }
    if let Some(language) = request
        .get("language")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| matches!(*value, "auto" | "zh" | "en"))
    {
        sanitized["language"] = json!(language);
    }
    Ok(sanitized)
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

/// 构造流式开始请求：会话归属键仅在调用方提供时下发。
fn stream_request(owner_key: Option<&str>) -> Value {
    let mut request = json!({ "callerTag": "bedcode" });
    if let Some(owner_key) = owner_key {
        request["ownerKey"] = json!(owner_key);
    }
    request
}

fn stream_start(owner_key: Option<&str>) -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(STREAM_TIMEOUT_MS)
            .capture_stream_start(stream_request(owner_key))
            .map_err(|detail| {
                VoiceError::new(
                    error::SERVICE_UNAVAILABLE,
                    format!("capture-stream-start failed: {detail}"),
                )
            })
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = owner_key;
        Err(error::runtime_unavailable())
    }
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

fn stream_retry(session_id: &str, owner_key: Option<&str>) -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        // 复用 start 的请求形状（callerTag + 可选 ownerKey），补上会话令牌；
        // 服务侧用它们给重试出的新任务保留调用方归属。
        let mut request = stream_request(owner_key);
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
        let _ = (session_id, owner_key);
        Err(error::runtime_unavailable())
    }
}

fn submit_audio_request(request: Value) -> Result<Value, VoiceError> {
    #[cfg(target_arch = "wasm32")]
    {
        SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(SUBMIT_TIMEOUT_MS)
            .transcribe_submit(request)
            .map_err(|detail| {
                VoiceError::new(
                    error::SERVICE_UNAVAILABLE,
                    format!("transcribe-submit failed: {detail}"),
                )
            })
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = request;
        Err(error::runtime_unavailable())
    }
}

fn voice_enabled() -> bool {
    #[cfg(target_arch = "wasm32")]
    {
        match WasmHost.storage_get(VOICE_SETTING_KEY) {
            Ok(Some(Value::Bool(false))) => false,
            _ => true,
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    true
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
    fn probe_reports_registration_separately_from_channel_readiness() {
        let ready = probe_response(Ok(json!({ "available": true, "channels": [] })));
        assert_eq!(ready["ok"], json!(true));
        assert_eq!(ready["registered"], json!(true));
        assert_eq!(ready["available"], json!(true));

        let not_ready = probe_response(Err(VoiceError::new(
            error::SERVICE_NOT_READY,
            "local channel disabled",
        )));
        assert_eq!(not_ready["ok"], json!(true));
        assert_eq!(not_ready["registered"], json!(true));
        assert_eq!(not_ready["available"], json!(false));
        assert_eq!(not_ready["code"], json!(error::SERVICE_NOT_READY));

        let unavailable = probe_response(Err(VoiceError::new(
            error::SERVICE_UNAVAILABLE,
            "plugin is not registered",
        )));
        assert_eq!(unavailable["ok"], json!(false));
        assert_eq!(unavailable["code"], json!(error::SERVICE_UNAVAILABLE));
        assert!(unavailable.get("registered").is_none());
    }

    #[test]
    fn probe_rejects_malformed_reply() {
        let failure = probe_reply(&json!({ "unexpected": true })).expect_err("must fail");
        assert_eq!(failure.code, error::SERVICE_UNAVAILABLE);
    }

    #[test]
    fn mobile_request_rejects_unknown_container() {
        let request = json!({
            "audio": { "container": "exe", "dataBase64": "AAAA" }
        });
        let error = validate_submit_request(&request).expect_err("must fail");
        assert!(
            error.contains("unsupported audio container"),
            "got: {error}"
        );
    }

    #[test]
    fn mobile_request_forces_auto_language_and_fixed_caller_tag() {
        let request = json!({
            "audio": { "container": "webm", "dataBase64": "AAAA" },
            "language": "fr",
            "callerTag": "forged",
        });
        let sanitized = validate_submit_request(&request).expect("must pass");
        assert_eq!(sanitized["language"], json!("auto"));
        assert_eq!(sanitized["callerTag"], json!("bedcode-mobile"));
        assert_eq!(sanitized["audio"]["container"], json!("webm"));
        assert_eq!(sanitized["audio"]["dataBase64"], json!("AAAA"));
    }

    #[test]
    fn mobile_request_rejects_oversized_audio() {
        let request = json!({
            "audio": {
                "container": "webm",
                "dataBase64": "A".repeat(MAX_SUBMIT_BASE64_CHARS + 1),
            }
        });
        let error = validate_submit_request(&request).expect_err("must fail");
        assert!(error.starts_with("voice-too-long"), "got: {error}");
    }

    #[test]
    fn pcm_request_requires_rate_and_channels() {
        let request = json!({
            "audio": { "container": "pcm", "dataBase64": "AAAA" }
        });
        let error = validate_submit_request(&request).expect_err("must fail");
        assert!(
            error.contains("pcm requires sampleRate and channels"),
            "got: {error}"
        );

        let valid = json!({
            "audio": {
                "container": "pcm",
                "sampleRate": 16_000,
                "channels": 1,
                "dataBase64": "AAAA",
            }
        });
        let sanitized = validate_submit_request(&valid).expect("must pass");
        assert_eq!(sanitized["audio"]["sampleRate"], json!(16_000));
        assert_eq!(sanitized["audio"]["channels"], json!(1));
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
        let recording = VoiceSession::starting(Some("s1".into()), None)
            .mark_streaming("cap-42".into(), Some(1_000));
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
        let mut failed =
            VoiceSession::starting(Some("s1".into()), None).mark_streaming("cap-43".into(), None);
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
    fn stream_request_only_embeds_owner_key_when_present() {
        assert_eq!(
            stream_request(Some("terminal-1"))["ownerKey"],
            json!("terminal-1")
        );
        assert!(stream_request(None).get("ownerKey").is_none());
    }
}
