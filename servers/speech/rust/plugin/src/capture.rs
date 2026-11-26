//! 服务页内诊断录音：host-audio 采集 → 本地 host-stt 或讯飞流式会话
//!
//! 只有服务自己的 UI 能开麦（互调 API 不暴露远程触发）；录音状态住 wasm 内存，
//! 停用 / 关闭时显式回收。讯飞分支的音频只经 wasm 转给宿主 WebSocket，不经前端。

use std::sync::{Mutex, MutexGuard, OnceLock, TryLockError};

use serde_json::{json, Value};
use wasmnest_plugin_api::host::HostLog;
use wasmnest_plugin_api::WasmHost;

use wasmnest_speech_core::xfyun::limits::RTASR_CAPTURE_SOFT_LIMIT_MS;
use wasmnest_speech_core::xfyun::session::{SessionPhase, SessionReport};
use wasmnest_speech_core::{redact_secrets_in_text, SpeechSettings};

use crate::host;
use crate::jobs;
use crate::xfyun;

const FETCH_CHUNK: u32 = 64 * 1024;
const DRAIN_ROUNDS: usize = 256;
const XFYUN_RING_BYTES: u32 = 1024 * 1024;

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
    stream_id: String,
    offset: u64,
    bytes: u64,
    truncated: bool,
    kind: CaptureKind,
}

static CAPTURE: OnceLock<Mutex<Option<CaptureState>>> = OnceLock::new();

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

/// 开始诊断录音
pub fn start(settings: &SpeechSettings) -> Result<Value, String> {
    if lock().is_some() {
        return Err("capture-already-running: 已有录音在进行".to_string());
    }
    if use_remote(settings) {
        start_remote(settings)
    } else {
        start_local(settings)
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

fn start_remote(settings: &SpeechSettings) -> Result<Value, String> {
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
    *lock() = Some(CaptureState {
        stream_id: stream_id.clone(),
        offset: 0,
        bytes: 0,
        truncated: false,
        kind: CaptureKind::Remote {
            session_id,
            language: language_option(&settings.remote.xfyun.language),
        },
    });
    WasmHost.log_info(
        "speech capture started (xfyun-rtasr): provider=xfyun-rtasr state=streaming bytes=0 elapsed_ms=0",
    );
    Ok(json!({
        "streamId": stream_id,
        "provider": "xfyun-rtasr",
        "sessionState": "streaming",
        "offset": 0,
        "bytes": 0,
    }))
}

fn start_local(settings: &SpeechSettings) -> Result<Value, String> {
    if !settings.local.enabled {
        return Err(format!(
            "{}: local channel is disabled",
            wasmnest_speech_core::SpeechError::NoChannel("local channel is disabled".to_string())
                .kind()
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
    *lock() = Some(CaptureState {
        stream_id: stream_id.clone(),
        offset: 0,
        bytes: 0,
        truncated: false,
        kind: CaptureKind::Local {
            session_id,
            model_id: settings.local.model_id.clone(),
            language: settings.local.language.clone(),
        },
    });
    WasmHost.log_info("speech capture started (diagnostic)");
    Ok(json!({
        "streamId": stream_id,
        "modelId": settings.local.model_id,
        "language": settings.local.language,
    }))
}

/// 拉取并追加一段 PCM，返回进度、电平与会话状态
pub fn pull() -> Result<Value, String> {
    let snapshot = {
        let state = try_lock()?;
        state
            .clone()
            .ok_or_else(|| "capture-not-running: 没有正在进行的录音".to_string())?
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
            let mut body = stop()?;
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
        body["seq"] = json!(report.seq);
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

/// 停止录音、排空帧环并提交识别任务
pub fn stop() -> Result<Value, String> {
    let state = lock()
        .take()
        .ok_or_else(|| "capture-not-running: 没有正在进行的录音".to_string())?;
    match state.kind.clone() {
        CaptureKind::Local {
            session_id,
            model_id,
            language,
        } => stop_local(state, session_id, model_id, language),
        CaptureKind::Remote {
            session_id,
            language,
        } => stop_remote(state, session_id, language),
    }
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
    let _cleanup = AudioCleanup::new(|| cleanup_audio(&state.stream_id));
    let mut offset = state.offset;
    let mut bytes = state.bytes;
    for _ in 0..DRAIN_ROUNDS {
        let (pcm, next_offset, truncated) =
            host::audio_fetch(&state.stream_id, offset, FETCH_CHUNK)?;
        if pcm.is_empty() {
            break;
        }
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
    let Some(report) = xfyun::capture_report(session_id) else {
        return Err("capture-not-running: xfyun session ended before stop".to_string());
    };
    bytes = bytes.max(report.audio_bytes);
    let job = jobs::insert_streaming("xfyun-rtasr", "rtasr".to_string(), language, bytes, None);
    jobs::bind_stream_session(&job, session_id);
    xfyun::registry::bind_job(session_id, &job);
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
    WasmHost.log_info(&format!(
        "speech capture stopped (xfyun-rtasr): job={job} state={} bytes={} elapsed_ms={elapsed_ms}",
        report.phase.as_str(),
        bytes
    ));
    jobs::status(&job)
}

/// 放弃录音（不创建任务）
pub fn abort() -> Result<bool, String> {
    let Some(state) = lock().take() else {
        return Ok(false);
    };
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
    WasmHost.log_info("speech capture aborted");
    Ok(true)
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
