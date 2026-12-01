//! 流式听写链路：host-audio 采集 → 本地 host-stt 或讯飞流式会话
//!
//! 服务页诊断录音与调用方正式听写共用这一条链路：同一采集、同一会话、同一字段、
//! 同一终态。页面直接使用 `capture-start/pull/stop`；其他应用经互调 API 的
//! `capture-stream-*` 触达同一实现，并按会话令牌归属校验。
//!
//! 录音状态住 wasm 内存，停用 / 关闭时显式回收。讯飞分支的音频只经 wasm 转给
//! 宿主 WebSocket，不经前端；开麦前先完成通道就绪判定，未配置 / 未授权时不开麦。

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock, TryLockError};

use serde_json::{json, Value};
use wasmnest_plugin_api::host::HostLog;
use wasmnest_plugin_api::WasmHost;

use wasmnest_speech_core::xfyun::limits::RTASR_CAPTURE_SOFT_LIMIT_MS;
use wasmnest_speech_core::xfyun::session::{SessionPhase, SessionReport};
use wasmnest_speech_core::{redact_secrets_in_text, SpeechError, SpeechSettings};

use crate::host;
use crate::jobs;
use crate::replay_cache;
use crate::xfyun;

const FETCH_CHUNK: u32 = 64 * 1024;
const DRAIN_ROUNDS: usize = 256;
const XFYUN_RING_BYTES: u32 = 1024 * 1024;
const REPLAY_MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone)]
enum CaptureKind {
    Local {
        session_id: String,
        model_id: String,
        language: String,
    },
    Remote {
        session_id: u64,
        language: Option<String>,
    },
}

#[derive(Debug, Clone)]
struct CaptureState {
    /// 应用内会话令牌；互调调用方以它读取 / 停止自己的会话
    token: String,
    /// 触发方标识（页面为 None，互调调用方为 callerTag）
    owner: Option<String>,
    /// 调用方会话归属键（互调可选的二次校验值）
    owner_key: Option<String>,
    stream_id: String,
    offset: u64,
    bytes: u64,
    truncated: bool,
    kind: CaptureKind,
    /// 最近一次会话快照；停止时快照缺失用它保留已识别文本
    last_report: Option<SessionReport>,
    last_phase: Option<SessionPhase>,
    /// 失败时可写入重放缓存的已上行 PCM；只保留最近 8 MiB
    replay_pcm: Vec<u8>,
    replay_truncated: bool,
}

static CAPTURE: OnceLock<Mutex<Option<CaptureState>>> = OnceLock::new();
static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

struct AudioCleanup<F: FnOnce()> {
    cleanup: Option<F>,
}

impl<F: FnOnce()> AudioCleanup<F> {
    fn new(cleanup: F) -> Self {
        Self {
            cleanup: Some(cleanup),
        }
    }
}

impl<F: FnOnce()> Drop for AudioCleanup<F> {
    fn drop(&mut self) {
        if let Some(cleanup) = self.cleanup.take() {
            cleanup();
        }
    }
}

fn cleanup_audio(stream_id: &str) {
    let _ = host::audio_stop(stream_id);
    let _ = host::audio_close(stream_id);
}

fn capture() -> &'static Mutex<Option<CaptureState>> {
    CAPTURE.get_or_init(|| Mutex::new(None))
}

fn lock() -> MutexGuard<'static, Option<CaptureState>> {
    capture().lock().unwrap_or_else(|error| error.into_inner())
}

fn try_lock() -> Result<MutexGuard<'static, Option<CaptureState>>, String> {
    match capture().try_lock() {
        Ok(guard) => Ok(guard),
        Err(TryLockError::WouldBlock) => {
            Err("capture-busy: another capture call is in progress".to_string())
        }
        Err(TryLockError::Poisoned(poisoned)) => Ok(poisoned.into_inner()),
    }
}

fn next_token() -> String {
    format!("cap-{}", NEXT_TOKEN.fetch_add(1, Ordering::Relaxed))
}

/// 开始一次流式听写（页面入口）
pub fn start(settings: &SpeechSettings) -> Result<Value, String> {
    start_owned(None, None, settings)
}

/// 开始一次流式听写（互调入口；记录调用方标识与会话归属键）
pub fn start_owned(
    owner: Option<&str>,
    owner_key: Option<&str>,
    settings: &SpeechSettings,
) -> Result<Value, String> {
    let stale_stream = {
        let mut guard = lock();
        match guard.as_ref() {
            None => None,
            Some(state) => {
                let stale = match &state.kind {
                    CaptureKind::Remote { session_id, .. } => !xfyun::registry::exists(*session_id),
                    CaptureKind::Local { .. } => false,
                };
                if !stale {
                    return Err("capture-already-running: 已有录音在进行".to_string());
                }
                let stream_id = state.stream_id.clone();
                *guard = None;
                Some(stream_id)
            }
        }
    };
    if let Some(stream_id) = stale_stream {
        cleanup_audio(&stream_id);
        WasmHost.log_warn(
            "speech capture stale state released before start: previous session already terminal",
        );
    }
    if use_remote(settings) {
        start_remote(owner, owner_key, settings)
    } else {
        start_local(owner, owner_key, settings)
    }
}

fn use_remote(settings: &SpeechSettings) -> bool {
    settings.remote.enabled
        && settings.remote.provider == wasmnest_speech_core::Provider::XfyunRtasr
        && settings.mode != wasmnest_speech_core::Mode::LocalOnly
}

fn language_option(language: &str) -> Option<String> {
    let language = language.trim().to_ascii_lowercase();
    (language != "auto" && !language.is_empty()).then_some(language)
}

/// 开麦前的通道就绪判定：端点 / 凭据 / 时钟任一不满足都不打开采集流。
fn ensure_remote_ready(settings: &SpeechSettings) -> Result<(), String> {
    let endpoint = settings.remote.endpoint.trim();
    if !settings.remote.enabled {
        return Err(error_string(SpeechError::ProviderNotConfigured(
            "remote channel is disabled".to_string(),
        )));
    }
    if endpoint.is_empty() || !endpoint.starts_with("wss://") {
        return Err(error_string(SpeechError::ProviderNotConfigured(
            "xfyun endpoint is empty or not a wss:// URL".to_string(),
        )));
    }
    if !xfyun::credentials::has_all() {
        return Err(error_string(SpeechError::ProviderNotConfigured(
            "xfyun appid/apiKey incomplete".to_string(),
        )));
    }
    if xfyun::clock::trusted_date(xfyun::clock::now_ms()).is_err() {
        return Err(error_string(SpeechError::ClockUnavailable(
            "system clock is not trustworthy for request signing".to_string(),
        )));
    }
    Ok(())
}

fn error_string(error: SpeechError) -> String {
    format!(
        "{}: {}",
        error.kind(),
        redact_secrets_in_text(&error.to_string())
    )
}

fn start_remote(
    owner: Option<&str>,
    owner_key: Option<&str>,
    settings: &SpeechSettings,
) -> Result<Value, String> {
    // SET-03：未就绪不得先开麦。配置类错误在这里就返回，`audio_open` 调用数为 0。
    ensure_remote_ready(settings)?;
    let stream_id = host::audio_open_with_ring(Some(XFYUN_RING_BYTES))?;
    if let Err(error) = host::audio_start(&stream_id) {
        let _ = host::audio_close(&stream_id);
        return Err(error);
    }
    let session_id = match xfyun::create_capture_session(settings) {
        Ok(session_id) => session_id,
        Err(error) => {
            let _ = host::audio_stop(&stream_id);
            let _ = host::audio_close(&stream_id);
            return Err(error);
        }
    };
    let token = next_token();
    *lock() = Some(CaptureState {
        token: token.clone(),
        owner: owner.map(str::to_string),
        owner_key: owner_key.map(str::to_string),
        stream_id: stream_id.clone(),
        offset: 0,
        bytes: 0,
        truncated: false,
        kind: CaptureKind::Remote {
            session_id,
            language: language_option(&settings.remote.xfyun.language),
        },
        last_report: None,
        last_phase: Some(SessionPhase::Streaming),
        replay_pcm: Vec::new(),
        replay_truncated: false,
    });
    WasmHost.log_info(
        "speech capture started (xfyun-rtasr): provider=xfyun-rtasr state=streaming bytes=0 elapsed_ms=0",
    );
    Ok(json!({
        "sessionId": token,
        "streamId": stream_id,
        "provider": "xfyun-rtasr",
        "sessionState": "streaming",
        "partialText": "",
        "committedText": "",
        "tentativeText": "",
        "seq": 0,
        "offset": 0,
        "bytes": 0,
    }))
}

fn start_local(
    owner: Option<&str>,
    owner_key: Option<&str>,
    settings: &SpeechSettings,
) -> Result<Value, String> {
    if !settings.local.enabled {
        return Err(format!(
            "{}: local channel is disabled",
            SpeechError::NoChannel("local channel is disabled".to_string()).kind()
        ));
    }
    if !host::is_model_installed(&settings.local.model_id)? {
        return Err("model-not-installed: 请先在模型页下载所选模型".to_string());
    }

    let stream_id = host::audio_open()?;
    if let Err(error) = host::audio_start(&stream_id) {
        let _ = host::audio_close(&stream_id);
        return Err(error);
    }
    let session = host::open_session(&json!({
        "modelId": settings.local.model_id,
        "language": settings.local.language,
    }));
    let session_id = match session {
        Ok(session_id) => session_id,
        Err(error) => {
            let _ = host::audio_stop(&stream_id);
            let _ = host::audio_close(&stream_id);
            return Err(error);
        }
    };
    let token = next_token();
    *lock() = Some(CaptureState {
        token: token.clone(),
        owner: owner.map(str::to_string),
        owner_key: owner_key.map(str::to_string),
        stream_id: stream_id.clone(),
        offset: 0,
        bytes: 0,
        truncated: false,
        kind: CaptureKind::Local {
            session_id,
            model_id: settings.local.model_id.clone(),
            language: settings.local.language.clone(),
        },
        last_report: None,
        last_phase: None,
        replay_pcm: Vec::new(),
        replay_truncated: false,
    });
    WasmHost.log_info("speech capture started (diagnostic)");
    Ok(json!({
        "sessionId": token,
        "streamId": stream_id,
        "provider": "local",
        "modelId": settings.local.model_id,
        "language": settings.local.language,
    }))
}

/// 拉取并追加一段 PCM（页面入口）
pub fn pull() -> Result<Value, String> {
    pull_inner(None)
}

/// 拉取并追加一段 PCM（互调入口；校验会话令牌）
pub fn pull_owned(token: &str) -> Result<Value, String> {
    pull_inner(Some(token))
}

fn pull_inner(token: Option<&str>) -> Result<Value, String> {
    let snapshot = {
        let state = try_lock()?;
        let state = state
            .as_ref()
            .ok_or_else(|| "capture-not-running: 没有正在进行的录音".to_string())?;
        verify_token(state, token)?;
        state.clone()
    };
    let (pcm, next_offset, truncated) =
        host::audio_fetch(&snapshot.stream_id, snapshot.offset, FETCH_CHUNK)?;
    let mut capture = try_lock()?;
    let Some(state) = capture.as_mut() else {
        return Err("capture-not-running: 录音已结束".to_string());
    };
    let kind = state.kind.clone();
    let mut bytes = state.bytes;
    let mut remote_report: Option<SessionReport> = None;
    match &kind {
        CaptureKind::Local { session_id, .. } => {
            if !pcm.is_empty() {
                bytes = host::append(session_id, &pcm)?;
            }
        }
        CaptureKind::Remote { session_id, .. } => {
            if !pcm.is_empty() {
                append_replay(state, &pcm);
                let report = xfyun::feed_capture(*session_id, &pcm, xfyun::clock::now_ms())?;
                bytes = report.audio_bytes;
                remote_report = Some(report);
            }
        }
    }
    state.offset = next_offset;
    state.bytes = bytes;
    if truncated {
        state.truncated = true;
        WasmHost.log_warn("speech capture ring truncated: audio lost before this pull");
    }
    let truncated_state = state.truncated;
    if let Some(report) = &remote_report {
        state.last_report = Some(report.clone());
        let elapsed_ms = match &kind {
            CaptureKind::Remote { session_id, .. } => {
                xfyun::capture_elapsed(*session_id).unwrap_or(0)
            }
            CaptureKind::Local { .. } => 0,
        };
        log_phase_transition(&mut state.last_phase, report, bytes, elapsed_ms);
    }
    drop(capture);

    // 诊断录音软上限：到点按用户停止同路径收尾（排空 + 结束帧 + 建 job），终态 completed
    if let CaptureKind::Remote { session_id, .. } = &kind {
        if remote_report
            .as_ref()
            .is_some_and(|report| report.phase == SessionPhase::Streaming)
            && xfyun::capture_elapsed(*session_id)
                .is_some_and(|elapsed| elapsed >= RTASR_CAPTURE_SOFT_LIMIT_MS)
        {
            WasmHost.log_info(
                "speech capture soft limit reached: elapsed_ms>=600000, finishing as user stop",
            );
            let mut body = stop_inner(token)?;
            if let Some(object) = body.as_object_mut() {
                object.insert("autoFinished".to_string(), json!(true));
            }
            return Ok(body);
        }
    }

    let level = host::audio_level(&snapshot.stream_id).unwrap_or(Value::Null);
    let mut body = json!({
        "offset": next_offset,
        "bytes": bytes,
        "level": level,
        "truncated": truncated_state,
    });
    if let Some(report) = remote_report {
        body["provider"] = json!("xfyun-rtasr");
        body["sessionState"] = json!(report.phase.as_str());
        body["partialText"] = json!(report.text);
        body["committedText"] = json!(report.committed_text);
        body["tentativeText"] = json!(report.tentative_text);
        body["seq"] = json!(report.seq);
        body["noSpeech"] = json!(is_no_speech(&report));
        body["error"] = match &report.error {
            Some(error) => json!({
                "kind": error.kind(),
                "message": redact_secrets_in_text(&error.to_string()),
            }),
            None => Value::Null,
        };
    }
    Ok(body)
}

/// 保留最近 8 MiB 已上行 PCM，超出时只丢最旧部分并标记截断。
fn append_replay(state: &mut CaptureState, pcm: &[u8]) {
    if pcm.is_empty() {
        return;
    }
    state.replay_pcm.extend_from_slice(pcm);
    if state.replay_pcm.len() > REPLAY_MAX_BYTES {
        let excess = state.replay_pcm.len() - REPLAY_MAX_BYTES;
        state.replay_pcm.drain(..excess);
        if !state.replay_truncated {
            state.replay_truncated = true;
            WasmHost
                .log_warn("speech replay buffer truncated: keeping the most recent 8 MiB of PCM");
        }
    }
}

/// 同一份会话快照上的「未识别到语音」判定（正常收尾且文本为空）
fn is_no_speech(report: &SessionReport) -> bool {
    report.phase == SessionPhase::Completed && report.text.trim().is_empty()
}

fn log_phase_transition(
    previous: &mut Option<SessionPhase>,
    report: &SessionReport,
    bytes: u64,
    elapsed_ms: u64,
) {
    if previous.as_ref() == Some(&report.phase) {
        return;
    }
    *previous = Some(report.phase);
    WasmHost.log_info(&format!(
        "speech capture phase: provider=xfyun-rtasr state={} bytes={} seq={} elapsed_ms={}",
        report.phase.as_str(),
        bytes,
        report.seq,
        elapsed_ms
    ));
}

/// 停止录音、排空帧环并提交识别任务（页面入口）
pub fn stop() -> Result<Value, String> {
    stop_inner(None)
}

/// 停止录音（互调入口；校验会话令牌）
pub fn stop_owned(token: &str) -> Result<Value, String> {
    stop_inner(Some(token))
}

fn stop_inner(token: Option<&str>) -> Result<Value, String> {
    let state = {
        let mut guard = lock();
        let Some(state) = guard.as_ref() else {
            return Err("capture-not-running: 没有正在进行的录音".to_string());
        };
        verify_token(state, token)?;
        guard.take().expect("capture state checked above")
    };
    // state 已离开全局槽：排空失败时 abort() 再也找不到它。先留下会话与
    // 重放缓存坐标，失败路径据此统一释放宿主 / 讯飞会话，避免连接泄漏。
    let cache_token = state.token.clone();
    let kind = state.kind.clone();
    let result = match state.kind.clone() {
        CaptureKind::Local {
            session_id,
            model_id,
            language,
        } => stop_local(state, session_id, model_id, language),
        CaptureKind::Remote {
            session_id,
            language,
        } => stop_remote(state, session_id, language),
    };
    if result.is_err() {
        match &kind {
            CaptureKind::Local { session_id, .. } => {
                let _ = host::abort_session(session_id);
            }
            CaptureKind::Remote { session_id, .. } => {
                xfyun::abort_capture(*session_id);
            }
        }
        let _ = replay_cache::clear_one(&cache_token);
        WasmHost.log_warn("speech capture stop failed; session resources released");
    }
    result
}

fn stop_local(
    state: CaptureState,
    session_id: String,
    model_id: String,
    language: String,
) -> Result<Value, String> {
    let _cleanup = AudioCleanup::new(|| cleanup_audio(&state.stream_id));
    let mut offset = state.offset;
    let mut accepted = state.bytes;
    for _ in 0..DRAIN_ROUNDS {
        let (pcm, next_offset, truncated) =
            host::audio_fetch(&state.stream_id, offset, FETCH_CHUNK)?;
        if pcm.is_empty() {
            break;
        }
        accepted = host::append(&session_id, &pcm)?;
        offset = next_offset;
        if truncated {
            WasmHost.log_warn("speech capture ring truncated while draining");
            break;
        }
    }
    drop(_cleanup);
    let host_job = host::finalize(&session_id).inspect_err(|_error| {
        let _ = host::abort_session(&session_id);
    })?;
    let job = jobs::insert_local(
        host_job,
        model_id.clone(),
        Some(language.clone()).filter(|language| language != "auto"),
        accepted,
        None,
    );
    WasmHost.log_info(&format!(
        "speech capture stopped: job={job} bytes={accepted}"
    ));
    Ok(json!({
        "jobId": job,
        "channel": "local",
        "state": "running",
        "modelId": model_id,
        "audioBytes": accepted,
    }))
}

fn stop_remote(
    state: CaptureState,
    session_id: u64,
    language: Option<String>,
) -> Result<Value, String> {
    let stream_id = state.stream_id.clone();
    let _cleanup = AudioCleanup::new(|| cleanup_audio(&stream_id));
    let mut state = state;
    let mut offset = state.offset;
    let mut bytes = state.bytes;
    for _ in 0..DRAIN_ROUNDS {
        let (pcm, next_offset, truncated) =
            host::audio_fetch(&state.stream_id, offset, FETCH_CHUNK)?;
        if pcm.is_empty() {
            break;
        }
        append_replay(&mut state, &pcm);
        match xfyun::feed_capture(session_id, &pcm, xfyun::clock::now_ms()) {
            Ok(report) => bytes = report.audio_bytes,
            Err(error) => {
                WasmHost.log_warn(&format!(
                    "speech xfyun drain stopped: {}",
                    redact_secrets_in_text(&error)
                ));
                break;
            }
        }
        offset = next_offset;
        if truncated {
            WasmHost.log_warn("speech capture ring truncated while draining");
            break;
        }
    }
    drop(_cleanup);
    let now = xfyun::clock::now_ms();
    let _ = xfyun::finish_capture(session_id, now);
    let report = xfyun::capture_report(session_id);
    let Some(report) = report else {
        // FAIL-05：会话快照缺失也不能把已识别文本一起丢掉。
        let partial = state
            .last_report
            .as_ref()
            .map(|report| report.text.clone())
            .unwrap_or_default();
        let committed = state
            .last_report
            .as_ref()
            .map(|report| report.committed_text.clone())
            .unwrap_or_default();
        let tentative = state
            .last_report
            .as_ref()
            .map(|report| report.tentative_text.clone())
            .unwrap_or_default();
        let seq = state
            .last_report
            .as_ref()
            .map(|report| report.seq)
            .unwrap_or(0);
        let dropped = state
            .last_report
            .as_ref()
            .map(|report| report.dropped_interim_segments)
            .unwrap_or(0);
        let retryable = replay_cache::write(&state.token, &state.replay_pcm).is_ok();
        let job = jobs::insert_stream_failed(
            jobs::XFYUN_PROVIDER,
            "rtasr".to_string(),
            language,
            partial.clone(),
            committed,
            tentative,
            seq,
            dropped,
            "capture-not-running",
            "xfyun session ended before stop; partial text preserved",
            bytes,
            state.owner.clone(),
            state.owner_key.clone(),
            retryable,
        );
        WasmHost.log_warn(&format!(
            "speech capture stopped without session snapshot: job={job} state=failed bytes={bytes} error=capture-not-running: xfyun session ended before stop"
        ));
        return jobs::status(&job);
    };
    bytes = bytes.max(report.audio_bytes);
    let job = jobs::insert_streaming(
        jobs::XFYUN_PROVIDER,
        "rtasr".to_string(),
        language,
        bytes,
        state.owner.clone(),
        state.owner_key.clone(),
    );
    jobs::bind_stream_session(&job, session_id);
    xfyun::registry::bind_job(session_id, &job);
    jobs::attach_replay(&job, &state.token, &state.replay_pcm);
    jobs::advance_streaming(&job, &report, now);
    if report.phase.is_terminal() {
        if let Some(error) = &report.error {
            xfyun::registry::set_last_error(error.kind());
        } else {
            xfyun::registry::clear_last_error();
        }
        let mut transport = crate::xfyun::transport::HostTransport;
        xfyun::registry::finish_and_close(session_id, &mut transport);
    }
    let elapsed_ms = xfyun::capture_elapsed(session_id).unwrap_or(0);
    let detail = report
        .error
        .as_ref()
        .map(xfyun::error_detail)
        .unwrap_or_else(|| "none".to_string());
    WasmHost.log_info(&format!(
        "speech capture stopped (xfyun-rtasr): job={job} state={} bytes={} elapsed_ms={elapsed_ms} error={detail}",
        report.phase.as_str(),
        bytes
    ));
    jobs::status(&job)
}

/// 用失败会话缓存的 PCM 重新走同一条讯飞流式链路。
///
/// `owner` / `owner_key` 是重试调用方的归属标识，透传给新任务，保证记录面
/// 与跨应用视图能追溯到发起方。
pub fn retry(
    session_id: &str,
    owner: Option<&str>,
    owner_key: Option<&str>,
) -> Result<Value, String> {
    if lock().is_some() {
        return Err("capture-already-running: 已有录音在进行".to_string());
    }
    let pcm = replay_cache::open(session_id)?
        .ok_or_else(|| "replay-unavailable: no cached audio for this session".to_string())?;
    let settings = crate::settings::load()?;
    if !use_remote(&settings) {
        return Err(
            "replay-unavailable: cached audio belongs to the xfyun streaming channel".to_string(),
        );
    }
    ensure_remote_ready(&settings)?;
    let session = xfyun::create_capture_session(&settings)?;
    let now = xfyun::clock::now_ms();
    let feed = match xfyun::feed_capture(session, &pcm, now) {
        Ok(report) => report,
        Err(error) => {
            xfyun::abort_capture(session);
            return Err(error);
        }
    };
    let _ = xfyun::finish_capture(session, now);
    let report = xfyun::capture_report(session).unwrap_or(feed);
    let job = jobs::insert_streaming(
        jobs::XFYUN_PROVIDER,
        "rtasr".to_string(),
        language_option(&settings.remote.xfyun.language),
        pcm.len() as u64,
        owner.map(str::to_string),
        owner_key.map(str::to_string),
    );
    jobs::bind_stream_session(&job, session);
    xfyun::registry::bind_job(session, &job);
    jobs::attach_replay(&job, session_id, &pcm);
    jobs::advance_streaming(&job, &report, now);
    if report.phase.is_terminal() {
        if let Some(error) = &report.error {
            xfyun::registry::set_last_error(error.kind());
        } else {
            xfyun::registry::clear_last_error();
        }
        let mut transport = crate::xfyun::transport::HostTransport;
        xfyun::registry::finish_and_close(session, &mut transport);
    }
    WasmHost.log_info(&format!(
        "speech capture retried from cache: job={job} state={} bytes={}",
        report.phase.as_str(),
        pcm.len()
    ));
    jobs::status(&job)
}

/// 放弃录音（不创建任务；页面入口）
pub fn abort() -> Result<bool, String> {
    abort_inner(None)
}

/// 放弃录音（互调入口；校验会话令牌）
pub fn abort_owned(token: &str) -> Result<bool, String> {
    abort_inner(Some(token))
}

fn abort_inner(token: Option<&str>) -> Result<bool, String> {
    let Some(state) = ({
        let mut guard = lock();
        match guard.as_ref() {
            Some(state) => {
                verify_token(state, token)?;
            }
            None => return Ok(false),
        }
        guard.take()
    }) else {
        return Ok(false);
    };
    let cache_token = state.token.clone();
    match state.kind {
        CaptureKind::Local { session_id, .. } => {
            let _ = host::abort_session(&session_id);
        }
        CaptureKind::Remote { session_id, .. } => {
            xfyun::abort_capture(session_id);
        }
    }
    let _ = host::audio_stop(&state.stream_id);
    let _ = host::audio_close(&state.stream_id);
    let _ = replay_cache::clear_one(&cache_token);
    WasmHost.log_info("speech capture aborted");
    Ok(true)
}

fn verify_token(state: &CaptureState, token: Option<&str>) -> Result<(), String> {
    let Some(token) = token else {
        return Ok(());
    };
    if state.token == token {
        return Ok(());
    }
    Err("capture-not-running: 会话令牌不匹配（可能已被其他录音取代）".to_string())
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::AudioCleanup;

    #[test]
    fn cleanup_runs_once_when_drain_fails() {
        let calls = RefCell::new(Vec::new());
        let result = {
            let _cleanup = AudioCleanup::new(|| {
                calls.borrow_mut().extend(["stop", "close"]);
            });
            Err::<(), _>("drain failed")
        };
        assert_eq!(result.unwrap_err(), "drain failed");
        assert_eq!(*calls.borrow(), ["stop", "close"]);
    }

    #[test]
    fn cleanup_can_run_before_fallible_finalization() {
        let calls = RefCell::new(Vec::new());
        let result = {
            let cleanup = AudioCleanup::new(|| {
                calls.borrow_mut().extend(["stop", "close"]);
            });
            drop(cleanup);
            Err::<(), _>("finalize failed")
        };
        assert_eq!(result.unwrap_err(), "finalize failed");
        assert_eq!(*calls.borrow(), ["stop", "close"]);
    }
}
