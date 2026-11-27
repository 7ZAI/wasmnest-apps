//! 终端语音输入：宿主麦克风采集 → 语音服务转写 → 文本回填终端。
//!
//! 桌面端录音走 `host-audio`（16 kHz 单声道 S16LE），停止后封装为 WAV 交给
//! `com.wasmnest.speech` 的互调 api；移动端在 WebView 内录好音频后经本插件的
//! HTTP 面直传，复用同一条识别链路。语音服务自己的采集 / 模型 / 远端供应商
//! 配置仍是唯一真源，本模块不复制这些语义。
//!
//! 失败一律显性上抛（语音服务未就绪 / 录音过长 / 音频为空 / 转写失败），
//! 音频与识别文本都不进日志。

#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

#[cfg(target_arch = "wasm32")]
use std::sync::{Mutex, MutexGuard, OnceLock};

use serde_json::{json, Value};

/// 移动端语音面（JWT 保护）：提交音频 + 查询任务
#[allow(dead_code)]
pub const VOICE_HTTP_PATHS: &[&str] = &["voice/transcribe", "voice/result"];

const SPEECH_PLUGIN_ID: &str = "com.wasmnest.speech";

/// 采集帧环容量：3 MiB ≈ 96 秒 16 kHz 单声道 PCM。
/// 前端会在 60 秒自动停止；留出余量避免短时调度抖动丢掉开头。
const CAPTURE_RING_BYTES: u32 = 3 * 1024 * 1024;

/// 单次录音允许的最大 PCM 字节（3 MiB）：同时约束插件内存峰值。
const MAX_CAPTURE_BYTES: usize = 3 * 1024 * 1024;

/// 语音服务对单次请求的音频上限（原始字节，8 MiB）。
const MAX_SUBMIT_BYTES: usize = 8 * 1024 * 1024;

/// 8 MiB 原始字节对应 base64 的长度上限（`ceil(n / 3) * 4`）。
const MAX_SUBMIT_BASE64_CHARS: usize = MAX_SUBMIT_BYTES.div_ceil(3) * 4;

/// 提交互调超时：远端供应商同步转写可能占用数十秒。
const SUBMIT_TIMEOUT_MS: u64 = 120_000;

/// 查询互调超时：任务表查询是本地内存读，慢只说明服务异常，应尽快报错。
const RESULT_TIMEOUT_MS: u64 = 15_000;

/// 就绪探测超时：只读判定，失败应尽快把「服务没起 / 没配」交给用户。
const PROBE_TIMEOUT_MS: u64 = 5_000;

const FETCH_CHUNK: u32 = 64 * 1024;
const DRAIN_ROUNDS: usize = 128;

/// 语音服务接受的音频容器白名单（与 speech 的 core 校验同词表）
const SUBMIT_CONTAINERS: &[&str] = &["wav", "mp3", "m4a", "webm", "ogg", "pcm"];

/// 采集状态（只存在于 wasm 运行时；插件停用即丢）
#[cfg(target_arch = "wasm32")]
#[derive(Debug, Clone)]
struct CaptureState {
    stream_id: String,
    offset: u64,
}

#[cfg(target_arch = "wasm32")]
static CAPTURE: OnceLock<Mutex<Option<CaptureState>>> = OnceLock::new();

#[cfg(target_arch = "wasm32")]
fn capture() -> &'static Mutex<Option<CaptureState>> {
    CAPTURE.get_or_init(|| Mutex::new(None))
}

#[cfg(target_arch = "wasm32")]
fn lock() -> MutexGuard<'static, Option<CaptureState>> {
    capture().lock().unwrap_or_else(|error| error.into_inner())
}

#[cfg(target_arch = "wasm32")]
struct AudioCleanup {
    stream_id: Option<String>,
}

#[cfg(target_arch = "wasm32")]
impl AudioCleanup {
    fn new(stream_id: &str) -> Self {
        Self {
            stream_id: Some(stream_id.to_string()),
        }
    }
}

#[cfg(target_arch = "wasm32")]
impl Drop for AudioCleanup {
    fn drop(&mut self) {
        if let Some(stream_id) = self.stream_id.take() {
            let _ = host_audio::stop(&stream_id);
            let _ = host_audio::close(&stream_id);
        }
    }
}

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostBus, HostLog};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::plugin_api;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm::wasmnest::audio::host_audio;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 语音服务互调消费面（只镜像本模块真正调用的三条，避免跟演对侧新增）
#[cfg(target_arch = "wasm32")]
#[plugin_api(manifest = "../../../../servers/speech/desktop/plugin.json")]
#[allow(dead_code)]
trait SpeechApi {
    #[api("transcribe-submit")]
    fn transcribe_submit(request: Value) -> Result<Value, String>;

    #[api("transcribe-result")]
    fn transcribe_result(job_id: String) -> Result<Value, String>;

    #[api("channels-probe")]
    fn channels_probe() -> Result<Value, String>;
}

/// 命令面失败返回结构化结果：宿主命令错误的 detail 只进日志，前端拿不到，
/// 语音输入需要把「服务未配置 / 没录到音 / 录音过长」等可操作原因带回 UI。
fn voice_failure(error: &str) -> Value {
    let code = error
        .split_once(':')
        .map(|(head, _)| head.trim())
        .filter(|head| head.starts_with("voice-"))
        .unwrap_or("voice-failed");
    json!({ "ok": false, "code": code, "message": error })
}

fn voice_ok(mut view: Value) -> Value {
    if let Some(object) = view.as_object_mut() {
        object.insert("ok".to_string(), Value::Bool(true));
    }
    view
}

/// 语音服务是否至少有一条可用通道。
pub fn probe() -> Value {
    match probe_result() {
        Ok(view) => voice_ok(view),
        Err(error) => voice_failure(&error),
    }
}

fn probe_result() -> Result<Value, String> {
    #[cfg(target_arch = "wasm32")]
    {
        let reply = SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(PROBE_TIMEOUT_MS)
            .channels_probe()
            .map_err(|error| format!("voice-service-unavailable: {error}"))?;
        probe_reply(&reply)
    }
    #[cfg(not(target_arch = "wasm32"))]
    Err(voice_runtime_unavailable())
}

/// 开始录音。
pub fn capture_start() -> Value {
    match capture_start_result() {
        Ok(view) => voice_ok(view),
        Err(error) => voice_failure(&error),
    }
}

fn capture_start_result() -> Result<Value, String> {
    #[cfg(target_arch = "wasm32")]
    {
        if lock().is_some() {
            return Err("voice-already-recording: 已有一段录音在进行".to_string());
        }
        let config = json!({
            "targetSampleRate": 16_000,
            "targetChannels": 1,
            "ringBytes": CAPTURE_RING_BYTES,
        });
        let stream_id = host_audio::open(&config.to_string())
            .map_err(|error| format!("voice-capture-open: {error}"))?;
        if let Err(error) = host_audio::start(&stream_id) {
            let _ = host_audio::close(&stream_id);
            return Err(format!("voice-capture-start: {error}"));
        }
        *lock() = Some(CaptureState {
            stream_id,
            offset: 0,
        });
        WasmHost.log_info("bedcode voice capture started");
        Ok(json!({ "recording": true }))
    }
    #[cfg(not(target_arch = "wasm32"))]
    Err(voice_runtime_unavailable())
}

/// 停止录音 → 封 WAV → 提交语音服务，返回任务视图（本地通道异步，需再查询）。
pub fn capture_stop() -> Value {
    match capture_stop_result() {
        Ok(view) => voice_ok(view),
        Err(error) => voice_failure(&error),
    }
}

fn capture_stop_result() -> Result<Value, String> {
    #[cfg(target_arch = "wasm32")]
    {
        let state = lock()
            .take()
            .ok_or_else(|| "voice-not-recording: 没有正在进行的录音".to_string())?;
        let _cleanup = AudioCleanup::new(&state.stream_id);
        let pcm = drain_audio(&state.stream_id, state.offset)?;
        let wav = pcm_to_wav(&pcm)?;
        drop(pcm);
        let reply = submit_audio_request(json!({
            "audio": {
                "container": "wav",
                "sampleRate": 16_000,
                "channels": 1,
                "dataBase64": encode_base64(&wav),
            },
            "language": "auto",
            "callerTag": "bedcode",
        }))?;
        WasmHost.log_info("bedcode voice capture stopped and submitted");
        Ok(job_view(&reply))
    }
    #[cfg(not(target_arch = "wasm32"))]
    Err(voice_runtime_unavailable())
}

/// 取消录音（不提交识别）。
pub fn capture_cancel() -> Value {
    #[cfg(target_arch = "wasm32")]
    {
        if let Some(state) = lock().take() {
            let _ = host_audio::stop(&state.stream_id);
            let _ = host_audio::close(&state.stream_id);
        }
    }
    voice_ok(json!({ "cancelled": true }))
}

/// 查询识别任务（转给语音服务）。
pub fn transcribe_result(job_id: &str) -> Value {
    match transcribe_result_result(job_id) {
        Ok(view) => voice_ok(view),
        Err(error) => voice_failure(&error),
    }
}

fn transcribe_result_result(job_id: &str) -> Result<Value, String> {
    if job_id.trim().is_empty() {
        return Err("voice-invalid-request: jobId required".to_string());
    }
    #[cfg(target_arch = "wasm32")]
    {
        let reply = SpeechApiClient::new(SPEECH_PLUGIN_ID)
            .with_timeout(RESULT_TIMEOUT_MS)
            .transcribe_result(job_id.to_string())
            .map_err(|error| format!("voice-service-unavailable: {error}"))?;
        Ok(job_view(&reply))
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = job_id;
        Err(voice_runtime_unavailable())
    }
}

/// 移动端 HTTP 面：POST /api/voice/transcribe
pub fn submit_mobile_audio(request: &Value) -> Result<Value, String> {
    let sanitized = validate_submit_request(request)?;
    // 先做就绪探测：语音服务未激活 / 未配置时快速失败，不让移动端 HTTP
    // 请求陪跑提交侧的 120 秒超时。
    probe_result()?;
    let reply = submit_audio_request(sanitized)?;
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
fn probe_reply(reply: &Value) -> Result<Value, String> {
    let channels = reply
        .get("channels")
        .and_then(Value::as_array)
        .ok_or_else(|| "voice-service-unavailable: invalid channels-probe reply".to_string())?;
    let available = channels
        .iter()
        .any(|channel| channel.get("available").and_then(Value::as_bool) == Some(true));
    if available {
        return Ok(json!({ "available": true }));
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
    Err(format!("voice-service-not-ready: {detail}"))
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
        "state": field("state"),
        "text": field("text"),
        "error": field("error"),
        "audioBytes": field("audioBytes"),
    })
}

/// PCM(S16LE / 16 kHz / mono) → WAV 字节
fn pcm_to_wav(pcm: &[u8]) -> Result<Vec<u8>, String> {
    if pcm.is_empty() {
        return Err("voice-empty-audio: no audio captured".to_string());
    }
    if pcm.len() > MAX_CAPTURE_BYTES {
        return Err("voice-too-long: audio exceeds the capture limit".to_string());
    }
    if !pcm.len().is_multiple_of(2) {
        return Err("voice-invalid-audio: PCM byte length must be even".to_string());
    }
    let data_len = u32::try_from(pcm.len())
        .map_err(|_| "voice-too-long: audio exceeds the WAV limit".to_string())?;
    let riff_len = data_len
        .checked_add(36)
        .ok_or_else(|| "voice-too-long: audio exceeds the WAV limit".to_string())?;
    let mut wav = Vec::with_capacity(pcm.len() + 44);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&riff_len.to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
    wav.extend_from_slice(&1u16.to_le_bytes()); // mono
    wav.extend_from_slice(&16_000u32.to_le_bytes());
    wav.extend_from_slice(&32_000u32.to_le_bytes()); // byte rate
    wav.extend_from_slice(&2u16.to_le_bytes()); // block align
    wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_len.to_le_bytes());
    wav.extend_from_slice(pcm);
    Ok(wav)
}

#[cfg(target_arch = "wasm32")]
fn encode_base64(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    STANDARD.encode(bytes)
}

#[cfg(target_arch = "wasm32")]
fn submit_audio_request(request: Value) -> Result<Value, String> {
    SpeechApiClient::new(SPEECH_PLUGIN_ID)
        .with_timeout(SUBMIT_TIMEOUT_MS)
        .transcribe_submit(request)
        .map_err(|error| format!("voice-service-unavailable: {error}"))
}

#[cfg(not(target_arch = "wasm32"))]
fn submit_audio_request(_request: Value) -> Result<Value, String> {
    Err(voice_runtime_unavailable())
}

#[cfg(target_arch = "wasm32")]
fn drain_audio(stream_id: &str, from_offset: u64) -> Result<Vec<u8>, String> {
    let mut offset = from_offset;
    let mut pcm = Vec::new();
    let mut truncated = false;
    for _ in 0..DRAIN_ROUNDS {
        let result = host_audio::ring_fetch(stream_id, offset, FETCH_CHUNK)
            .map_err(|error| format!("voice-capture-read: {error}"))?;
        if result.truncated {
            truncated = true;
        }
        if result.data.is_empty() {
            break;
        }
        if pcm.len() + result.data.len() > MAX_CAPTURE_BYTES {
            return Err("voice-too-long: audio exceeds the capture limit".to_string());
        }
        offset = result.next_offset;
        pcm.extend_from_slice(&result.data);
    }
    if truncated {
        return Err("voice-audio-truncated: recording is too long".to_string());
    }
    if pcm.is_empty() {
        return Err("voice-empty-audio: no audio captured".to_string());
    }
    Ok(pcm)
}

#[cfg(not(target_arch = "wasm32"))]
fn voice_runtime_unavailable() -> String {
    "voice-runtime-unavailable: voice input requires the wasm host".to_string()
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
        assert_eq!(probe_reply(&ready).unwrap(), json!({ "available": true }));

        let not_ready = json!({
            "channels": [
                { "channel": "local", "available": false, "reason": "local channel disabled" },
                { "channel": "remote", "available": false, "reason": "missing-credentials" },
            ]
        });
        let error = probe_reply(&not_ready).expect_err("must fail");
        assert!(error.starts_with("voice-service-not-ready"), "got: {error}");
        assert!(error.contains("local channel disabled"), "got: {error}");
        assert!(error.contains("missing-credentials"), "got: {error}");
    }

    #[test]
    fn probe_rejects_malformed_reply() {
        let error = probe_reply(&json!({ "unexpected": true })).expect_err("must fail");
        assert_eq!(
            error,
            "voice-service-unavailable: invalid channels-probe reply"
        );
    }

    #[test]
    fn wav_header_encodes_16khz_mono_pcm() {
        let pcm = vec![0u8, 0u8, 1u8, 0u8];
        let wav = pcm_to_wav(&pcm).expect("valid pcm");
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(wav[4..8].try_into().unwrap()), 40);
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(&wav[12..16], b"fmt ");
        assert_eq!(u16::from_le_bytes(wav[20..22].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(wav[22..24].try_into().unwrap()), 1);
        assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 16_000);
        assert_eq!(u32::from_le_bytes(wav[28..32].try_into().unwrap()), 32_000);
        assert_eq!(u16::from_le_bytes(wav[32..34].try_into().unwrap()), 2);
        assert_eq!(u16::from_le_bytes(wav[34..36].try_into().unwrap()), 16);
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), 4);
        assert_eq!(&wav[44..], &pcm[..]);
    }

    #[test]
    fn wav_rejects_empty_and_odd_pcm() {
        assert!(pcm_to_wav(&[])
            .expect_err("empty")
            .contains("voice-empty-audio"));
        assert!(pcm_to_wav(&[1u8])
            .expect_err("odd")
            .contains("voice-invalid-audio"));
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
}
