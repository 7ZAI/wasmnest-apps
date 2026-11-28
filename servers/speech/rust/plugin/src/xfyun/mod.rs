//! 讯飞实时语音转写（RTASR）插件侧编排
//!
//! 这里只做“宿主调用 + 参数归一 + 任务/记录接线”；协议细节全部在核心 crate。
//! 凭据只在内存中短暂存在，日志仅输出长度与脱敏后的句柄。

pub mod clock;
pub mod credentials;
pub mod registry;
pub mod transport;

use serde_json::Value;
use wasmnest_plugin_api::host::HostLog;
use wasmnest_plugin_api::WasmHost;

use wasmnest_speech_core::audio::{parse_pcm_wav, validate_pcm_shape};
use wasmnest_speech_core::xfyun::limits::{RTASR_MAX_AUDIO_BYTES, RTASR_SAMPLE_RATE};
use wasmnest_speech_core::xfyun::session::{
    FinishReport, SessionConfig, SessionEngine, SessionPhase, SessionReport,
};
use wasmnest_speech_core::{
    redact_secrets_in_text, AudioInput, SpeechError, SpeechSettings, TranscribeInput,
};

use crate::jobs;
use transport::HostTransport;

/// 把服务错误转成命令面字符串（`kind: message`，消息已脱敏）
pub fn error_string(error: SpeechError) -> String {
    format!(
        "{}: {}",
        error.kind(),
        redact_secrets_in_text(&error.to_string())
    )
}

fn mask_handle(handle: &str) -> String {
    if handle.chars().count() <= 8 {
        return handle.to_string();
    }
    let prefix: String = handle.chars().take(8).collect();
    format!("{prefix}…")
}

/// 失败分类与脱敏后的原因，供终态日志定位
pub(crate) fn error_detail(error: &SpeechError) -> String {
    format!(
        "{}: {}",
        error.kind(),
        redact_secrets_in_text(&error.to_string())
    )
}

fn build_config(
    settings: &SpeechSettings,
    credentials: &credentials::XfyunCredentials,
) -> Result<SessionConfig, String> {
    let endpoint = settings.remote.endpoint.trim();
    if endpoint.is_empty() {
        return Err(error_string(SpeechError::ProviderNotConfigured(
            "xfyun endpoint is empty".to_string(),
        )));
    }
    if !endpoint.starts_with("wss://") {
        return Err(error_string(SpeechError::InvalidSettings(
            "xfyun endpoint must be a wss:// URL".to_string(),
        )));
    }
    Ok(SessionConfig::new(
        endpoint,
        credentials.app_id.clone(),
        credentials.api_key.clone(),
        settings.remote.xfyun.language.clone(),
    ))
}

/// 打开一条诊断录音的流式会话（签名建连），返回会话 id
pub fn create_capture_session(settings: &SpeechSettings) -> Result<u64, String> {
    let credentials = credentials::load().ok_or_else(|| {
        error_string(SpeechError::ProviderNotConfigured(
            "xfyun appid/apiKey incomplete".to_string(),
        ))
    })?;
    let config = build_config(settings, &credentials)?;
    let now = clock::now_ms();
    let mut engine = SessionEngine::new(config);
    let mut transport = HostTransport;
    engine.start(&mut transport, now).map_err(error_string)?;
    let handle = engine.handle().unwrap_or_default().to_string();
    let phase = engine.phase();
    let session_id = registry::begin(None, engine, now);
    WasmHost.log_info(&format!(
        "speech xfyun capture started: provider=xfyun-rtasr handle={} state={} bytes=0 elapsed_ms=0",
        mask_handle(&handle),
        phase.as_str()
    ));
    Ok(session_id)
}

/// 追加一段采集 PCM 并推动发送，返回喂入后的会话快照
pub fn feed_capture(session_id: u64, pcm: &[u8], now_ms: u64) -> Result<SessionReport, String> {
    registry::with(session_id, |session| {
        let mut transport = HostTransport;
        session.engine.feed_audio(pcm, &mut transport, now_ms);
        session.engine.report()
    })
    .ok_or_else(|| "capture-not-running: xfyun session is gone".to_string())
}

/// 停止采集并发出末帧
pub fn finish_capture(session_id: u64, now_ms: u64) -> Option<FinishReport> {
    registry::with(session_id, |session| {
        let mut transport = HostTransport;
        session.engine.finish(&mut transport, now_ms)
    })
}

/// 读取会话快照
pub fn capture_report(session_id: u64) -> Option<SessionReport> {
    registry::with(session_id, |session| session.engine.report())
}

/// 会话已运行毫秒数
pub fn capture_elapsed(session_id: u64) -> Option<u64> {
    registry::with(session_id, |session| {
        clock::now_ms().saturating_sub(session.started_ms)
    })
}

/// 放弃会话（尽力末帧 + 关闭连接，不建任务）
pub fn abort_capture(session_id: u64) {
    if let Some(mut session) = registry::finish(session_id) {
        let mut transport = HostTransport;
        session.engine.abort(&mut transport);
    }
}

/// 互调任务轮询时推进会话并同步任务视图
pub fn sync_job(job_id: &str) -> Result<(), String> {
    let Some(session_id) = jobs::stream_session(job_id) else {
        return Ok(());
    };
    let now = clock::now_ms();
    let report = registry::with(session_id, |session| {
        let mut transport = HostTransport;
        session.engine.tick(now, &mut transport);
        session.engine.report()
    });
    let Some(report) = report else {
        return Ok(());
    };
    jobs::advance_streaming(job_id, &report, now);
    if report.phase.is_terminal() {
        let detail = report
            .error
            .as_ref()
            .map(error_detail)
            .unwrap_or_else(|| "none".to_string());
        if let Some(error) = &report.error {
            registry::set_last_error(error.kind());
        } else {
            registry::clear_last_error();
        }
        let elapsed_ms = capture_elapsed(session_id).unwrap_or(0);
        let mut transport = HostTransport;
        registry::finish_and_close(session_id, &mut transport);
        WasmHost.log_info(&format!(
            "speech xfyun job session finished: provider=xfyun-rtasr job={job_id} state={} bytes={} seq={} elapsed_ms={} error={detail}",
            report.phase.as_str(),
            report.audio_bytes,
            report.seq,
            elapsed_ms
        ));
    }
    Ok(())
}

/// 记录一帧的可容忍告警（脱敏；告警串本身不含识别文本）
fn log_frame_warning(warning: &str) {
    WasmHost.log_warn(&redact_secrets_in_text(warning));
}

/// 回调入口：只处理文本帧与已知句柄
pub fn on_ws_message(handle: &str, kind: &str, payload: &[u8]) -> anyhow::Result<()> {
    if kind != "text" {
        return Ok(());
    }
    let Some(session_id) = registry::find_by_handle(handle) else {
        WasmHost.log_warn(&format!(
            "speech xfyun: frame for unknown handle {}",
            mask_handle(handle)
        ));
        return Ok(());
    };
    let now = clock::now_ms();
    let outcome = registry::with(session_id, |session| {
        let frame = session.engine.on_frame(payload);
        let mut transport = HostTransport;
        session.engine.pump(&mut transport, 16);
        (
            session.job_id.clone(),
            session.engine.report(),
            frame.warning,
        )
    });
    let Some((job_id, report, warning)) = outcome else {
        return Ok(());
    };
    if let Some(warning) = warning {
        log_frame_warning(&warning);
    }
    if let Some(job_id) = job_id {
        jobs::advance_streaming(&job_id, &report, now);
    }
    if report.phase.is_terminal() {
        let detail = report
            .error
            .as_ref()
            .map(error_detail)
            .unwrap_or_else(|| "none".to_string());
        if let Some(error) = &report.error {
            registry::set_last_error(error.kind());
        } else {
            registry::clear_last_error();
        }
        let elapsed_ms = capture_elapsed(session_id).unwrap_or(0);
        let mut transport = HostTransport;
        registry::finish_and_close(session_id, &mut transport);
        WasmHost.log_info(&format!(
            "speech xfyun session finished: provider=xfyun-rtasr handle={} state={} bytes={} seq={} elapsed_ms={} error={detail}",
            mask_handle(handle),
            report.phase.as_str(),
            report.audio_bytes,
            report.seq,
            elapsed_ms
        ));
    }
    Ok(())
}

/// 互调提交：建连 + 首批发帧后返回 running
pub fn submit(
    settings: &SpeechSettings,
    input: &TranscribeInput,
    language: Option<String>,
) -> Result<Value, String> {
    let credentials = credentials::load().ok_or_else(|| {
        error_string(SpeechError::ProviderNotConfigured(
            "xfyun appid/apiKey incomplete".to_string(),
        ))
    })?;
    let config = build_config(settings, &credentials)?;
    let pcm = normalize_pcm(&input.audio).map_err(error_string)?;
    if pcm.len() > RTASR_MAX_AUDIO_BYTES {
        return Err(error_string(SpeechError::AudioTooLarge {
            bytes: pcm.len(),
            limit: RTASR_MAX_AUDIO_BYTES,
        }));
    }
    let now = clock::now_ms();
    let mut engine = SessionEngine::new(config);
    let mut transport = HostTransport;
    if let Err(error) = engine.start(&mut transport, now) {
        registry::set_last_error(error.kind());
        let job = jobs::insert_remote(
            "failed",
            "rtasr".to_string(),
            language,
            String::new(),
            Vec::new(),
            Some((
                error.kind().to_string(),
                redact_secrets_in_text(&error.to_string()),
            )),
            0,
            pcm.len() as u64,
            input.caller_tag.clone(),
        );
        return jobs::status(&job);
    }
    let report = engine.feed_audio(&pcm, &mut transport, now);
    let session_id = registry::begin(None, engine, now);
    let job = jobs::insert_streaming(
        "xfyun-rtasr",
        "rtasr".to_string(),
        language,
        pcm.len() as u64,
        input.caller_tag.clone(),
        None,
    );
    jobs::bind_stream_session(&job, session_id);
    registry::bind_job(session_id, &job);
    if report.phase == SessionPhase::Failed {
        if let Some(report) = registry::with(session_id, |session| session.engine.report()) {
            jobs::advance_streaming(&job, &report, now);
            if let Some(error) = &report.error {
                registry::set_last_error(error.kind());
            }
        }
        let mut transport = HostTransport;
        registry::finish_and_close(session_id, &mut transport);
    }
    jobs::status(&job)
}

/// 取消流式任务（尽力发末帧并关闭）
pub fn abort_job(job_id: &str) -> bool {
    let Some(session_id) = jobs::stream_session(job_id) else {
        return false;
    };
    if let Some(mut session) = registry::finish(session_id) {
        let mut transport = HostTransport;
        session.engine.abort(&mut transport);
    }
    jobs::mark_cancelled(job_id);
    WasmHost.log_info(&format!(
        "speech xfyun job cancelled: provider=xfyun-rtasr job={job_id}"
    ));
    true
}

/// 停用回收：关闭全部会话、取消在跑流式任务、清除最近失败
pub fn deactivate() {
    let count = registry::finish_all();
    jobs::cancel_all_streaming();
    registry::clear_last_error();
    if count > 0 {
        WasmHost.log_info(&format!("speech xfyun sessions released: count={count}"));
    }
}

fn normalize_pcm(audio: &AudioInput) -> Result<Vec<u8>, SpeechError> {
    let container = audio.container.trim().to_ascii_lowercase();
    match container.as_str() {
        "wav" => {
            let bytes = audio.decode()?;
            parse_pcm_wav(&bytes)
        }
        "pcm" => {
            let bytes = audio.decode()?;
            let sample_rate = audio.sample_rate.unwrap_or(RTASR_SAMPLE_RATE);
            let channels = audio.channels.unwrap_or(1);
            validate_pcm_shape(&bytes, sample_rate, channels)?;
            Ok(bytes)
        }
        other => Err(SpeechError::AudioInvalid(format!(
            "xfyun accepts pcm or wav, got {other}"
        ))),
    }
}

/// 最近一次会话失败分类
pub fn last_error() -> Option<String> {
    registry::last_error()
}
