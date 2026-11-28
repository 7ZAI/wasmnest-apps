//! 服务任务表：本地任务映射宿主机任务，远端 OpenAI 任务提交时同步完成，
//! 讯飞流式任务由回调/轮询双路推进到终态
//!
//! 任务表住 wasm 内存（停用即丢）；元数据由 [`crate::records`] 持久化。
//! 本地任务轮询 host-stt 的 `job-status / job-result` 并同步状态。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Value};
use wasmnest_plugin_api::host::HostLog;
use wasmnest_plugin_api::WasmHost;

use wasmnest_speech_core::redact_secrets_in_text;
use wasmnest_speech_core::xfyun::error_map::truncate_message;
use wasmnest_speech_core::xfyun::session::{SessionPhase, SessionReport};

use crate::host;
use crate::records::{self, RecordEntry};
use crate::replay_cache;

/// 讯飞流式任务的行协议供应商标识
pub const XFYUN_PROVIDER: &str = "xfyun-rtasr";

/// 任务状态
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum JobState {
    Running,
    Completed,
    Failed,
    Cancelled,
}

impl JobState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }

    fn is_finished(self) -> bool {
        !matches!(self, Self::Running)
    }
}

#[derive(Debug, Clone)]
struct JobEntry {
    id: String,
    channel: String,
    /// 远端供应商（旧任务为 None，按 openai 解释）
    provider: Option<String>,
    state: JobState,
    model_id: String,
    language: Option<String>,
    text: String,
    partial_text: String,
    committed_text: String,
    tentative_text: String,
    seq: u64,
    dropped_interim_segments: u32,
    session_state: Option<String>,

    segments: Vec<Value>,
    error_kind: Option<String>,
    error_message: Option<String>,
    elapsed_ms: u64,
    audio_bytes: u64,
    caller_tag: Option<String>,
    owner_key: Option<String>,
    retryable: bool,
    replay_available: bool,
    /// 失败时可写入缓存的已上行 PCM；成功或取消后清空
    replay_pcm: Vec<u8>,
    /// 缓存键（采集会话令牌）；不含文本或路径
    replay_token: Option<String>,
    created_at: u64,
    host_job_id: Option<String>,
    stream_session_id: Option<u64>,
    recorded: bool,
}

static JOBS: OnceLock<Mutex<HashMap<String, JobEntry>>> = OnceLock::new();
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

fn jobs() -> &'static Mutex<HashMap<String, JobEntry>> {
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lock() -> std::sync::MutexGuard<'static, HashMap<String, JobEntry>> {
    jobs().lock().unwrap_or_else(|error| error.into_inner())
}

fn next_job_id() -> String {
    format!("sp-{}", NEXT_ID.fetch_add(1, Ordering::Relaxed))
}

/// 登记一个本地任务（host-stt job 已提交）
pub fn insert_local(
    host_job_id: String,
    model_id: String,
    language: Option<String>,
    audio_bytes: u64,
    caller_tag: Option<String>,
) -> String {
    let id = next_job_id();
    lock().insert(
        id.clone(),
        JobEntry {
            id: id.clone(),
            channel: "local".to_string(),
            provider: None,
            state: JobState::Running,
            model_id,
            language,
            text: String::new(),
            partial_text: String::new(),
            committed_text: String::new(),
            tentative_text: String::new(),
            seq: 0,
            dropped_interim_segments: 0,
            session_state: None,

            segments: Vec::new(),
            error_kind: None,
            error_message: None,
            elapsed_ms: 0,
            audio_bytes,
            caller_tag,
            owner_key: None,
            retryable: false,
            replay_available: false,
            replay_pcm: Vec::new(),
            replay_token: None,
            created_at: records::now_ms(),
            host_job_id: Some(host_job_id),
            stream_session_id: None,
            recorded: false,
        },
    );
    id
}

/// 登记一个远端任务（同步完成或失败）
#[allow(clippy::too_many_arguments)]
pub fn insert_remote(
    state: &str,
    model_id: String,
    language: Option<String>,
    text: String,
    segments: Vec<Value>,
    error: Option<(String, String)>,
    elapsed_ms: u64,
    audio_bytes: u64,
    caller_tag: Option<String>,
) -> String {
    let id = next_job_id();
    let state = match state {
        "completed" => JobState::Completed,
        "failed" => JobState::Failed,
        "cancelled" => JobState::Cancelled,
        _ => JobState::Running,
    };
    lock().insert(
        id.clone(),
        JobEntry {
            id: id.clone(),
            channel: "remote".to_string(),
            provider: None,
            state,
            model_id,
            language,
            text,
            partial_text: String::new(),
            committed_text: String::new(),
            tentative_text: String::new(),
            seq: 0,
            dropped_interim_segments: 0,
            session_state: None,

            segments,
            error_kind: error.as_ref().map(|(kind, _)| kind.clone()),
            error_message: error.map(|(_, message)| message),
            elapsed_ms,
            audio_bytes,
            caller_tag,
            owner_key: None,
            retryable: false,
            replay_available: false,
            replay_pcm: Vec::new(),
            replay_token: None,
            created_at: records::now_ms(),
            host_job_id: None,
            stream_session_id: None,
            recorded: false,
        },
    );
    id
}

/// 登记一个讯飞流式任务（返回 `running`，由回调/轮询推进）
pub fn insert_streaming(
    provider: &str,
    model_id: String,
    language: Option<String>,
    audio_bytes: u64,
    caller_tag: Option<String>,
    owner_key: Option<String>,
) -> String {
    let id = next_job_id();
    lock().insert(
        id.clone(),
        JobEntry {
            id: id.clone(),
            channel: "remote".to_string(),
            provider: Some(provider.to_string()),
            state: JobState::Running,
            model_id,
            language,
            text: String::new(),
            partial_text: String::new(),
            committed_text: String::new(),
            tentative_text: String::new(),
            seq: 0,
            dropped_interim_segments: 0,
            session_state: Some("connecting".to_string()),

            segments: Vec::new(),
            error_kind: None,
            error_message: None,
            elapsed_ms: 0,
            audio_bytes,
            caller_tag,
            owner_key,
            retryable: false,
            replay_available: false,
            replay_pcm: Vec::new(),
            replay_token: None,
            created_at: records::now_ms(),
            host_job_id: None,
            stream_session_id: None,
            recorded: false,
        },
    );
    id
}

/// 登记一个已失败的流式任务，保留停止时仍可取的已识别文本。
#[allow(clippy::too_many_arguments)]
pub fn insert_stream_failed(
    provider: &str,
    model_id: String,
    language: Option<String>,
    partial_text: String,
    committed_text: String,
    tentative_text: String,
    seq: u64,
    dropped_interim_segments: u32,
    error_kind: &str,
    error_message: &str,
    audio_bytes: u64,
    caller_tag: Option<String>,
    owner_key: Option<String>,
    retryable: bool,
) -> String {
    let id = next_job_id();
    lock().insert(
        id.clone(),
        JobEntry {
            id: id.clone(),
            channel: "remote".to_string(),
            provider: Some(provider.to_string()),
            state: JobState::Failed,
            model_id,
            language,
            text: String::new(),
            partial_text,
            committed_text,
            tentative_text,
            seq,
            dropped_interim_segments,
            session_state: Some("failed".to_string()),

            segments: Vec::new(),
            error_kind: Some(error_kind.to_string()),
            error_message: Some(truncate_message(
                &redact_secrets_in_text(error_message),
                200,
            )),
            elapsed_ms: 0,
            audio_bytes,
            caller_tag,
            owner_key,
            retryable,
            replay_available: retryable,
            replay_pcm: Vec::new(),
            replay_token: None,
            created_at: records::now_ms(),
            host_job_id: None,
            stream_session_id: None,
            recorded: false,
        },
    );
    id
}

/// 把流式会话绑定到任务
pub fn bind_stream_session(job_id: &str, session_id: u64) {
    if let Some(job) = lock().get_mut(job_id) {
        job.stream_session_id = Some(session_id);
    }
}

/// 任务对应的流式会话 id
pub fn stream_session(job_id: &str) -> Option<u64> {
    lock().get(job_id).and_then(|job| job.stream_session_id)
}

/// 把采集 PCM 与会话令牌挂到任务；终态失败时才真正写缓存。
pub fn attach_replay(job_id: &str, token: &str, pcm: &[u8]) {
    if let Some(job) = lock().get_mut(job_id) {
        job.replay_token = Some(token.to_string());
        job.replay_pcm = pcm.to_vec();
    }
}

/// 用会话快照推进任务（终态时写记录）
pub fn advance_streaming(job_id: &str, report: &SessionReport, now_ms: u64) {
    let (snapshot, replay_token, replay_pcm, terminal) = {
        let mut jobs = lock();
        let Some(job) = jobs.get_mut(job_id) else {
            return;
        };
        job.session_state = Some(report.phase.as_str().to_string());
        job.partial_text = report.text.clone();
        job.committed_text = report.committed_text.clone();
        job.tentative_text = report.tentative_text.clone();
        job.seq = report.seq;
        job.dropped_interim_segments = report.dropped_interim_segments;

        job.audio_bytes = job.audio_bytes.max(report.audio_bytes);
        job.elapsed_ms = now_ms.saturating_sub(job.created_at);
        let terminal = match report.phase {
            SessionPhase::Completed => {
                job.state = JobState::Completed;
                job.text = report.text.clone();
                job.retryable = false;
                job.replay_available = false;
                true
            }
            SessionPhase::Failed => {
                job.state = JobState::Failed;
                job.retryable = false;
                job.replay_available = false;
                if let Some(error) = &report.error {
                    job.error_kind = Some(error.kind().to_string());
                    job.error_message = Some(truncate_message(
                        &redact_secrets_in_text(&error.to_string()),
                        200,
                    ));
                }
                true
            }
            SessionPhase::Cancelled => {
                job.state = JobState::Cancelled;
                job.retryable = false;
                job.replay_available = false;
                true
            }
            _ => false,
        };
        let token = terminal.then(|| job.replay_token.take()).flatten();
        let pcm = if terminal {
            std::mem::take(&mut job.replay_pcm)
        } else {
            Vec::new()
        };
        (job.clone(), token, pcm, terminal)
    };

    if terminal {
        match report.phase {
            SessionPhase::Failed => {
                let cached = replay_token
                    .as_deref()
                    .map(|token| replay_cache::write(token, &replay_pcm).is_ok())
                    .unwrap_or(false);
                if let Some(job) = lock().get_mut(job_id) {
                    job.retryable = cached;
                    job.replay_available = cached;
                }
                if !cached && !replay_pcm.is_empty() {
                    WasmHost.log_warn(&format!(
                        "speech replay cache write failed: token={} bytes={}",
                        replay_token.as_deref().unwrap_or("none"),
                        replay_pcm.len()
                    ));
                }
            }
            SessionPhase::Completed | SessionPhase::Cancelled => {
                if let Some(token) = replay_token.as_deref() {
                    let _ = replay_cache::clear_one(token);
                }
            }
            _ => {}
        }
    }
    record_if_finished(&snapshot);
}

/// 标记任务为已取消并写记录
pub fn mark_cancelled(job_id: &str) {
    let snapshot = {
        let mut jobs = lock();
        let Some(job) = jobs.get_mut(job_id) else {
            return;
        };
        job.state = JobState::Cancelled;
        job.session_state = Some("cancelled".to_string());
        job.elapsed_ms = records::now_ms().saturating_sub(job.created_at);
        job.clone()
    };
    record_if_finished(&snapshot);
}

/// 停用回收：把全部在跑的讯飞任务置为已取消
pub fn cancel_all_streaming() {
    let snapshots: Vec<JobEntry> = {
        let mut jobs = lock();
        jobs.values_mut()
            .filter(|job| {
                job.provider.as_deref() == Some(XFYUN_PROVIDER) && job.state == JobState::Running
            })
            .map(|job| {
                job.state = JobState::Cancelled;
                job.session_state = Some("cancelled".to_string());
                job.clone()
            })
            .collect()
    };
    for snapshot in snapshots {
        record_if_finished(&snapshot);
    }
}

/// 任务视图（状态 + 结果/错误）
pub fn status(job_id: &str) -> Result<Value, String> {
    sync_local(job_id)?;
    let snapshot = {
        let jobs = lock();
        jobs.get(job_id)
            .cloned()
            .ok_or_else(|| format!("job not found: {job_id}"))?
    };
    record_if_finished(&snapshot);
    Ok(view(&snapshot))
}

/// 取消任务
pub fn cancel(job_id: &str) -> Result<Value, String> {
    let snapshot = {
        let jobs = lock();
        jobs.get(job_id)
            .cloned()
            .ok_or_else(|| format!("job not found: {job_id}"))?
    };
    if snapshot.channel == "local" {
        if !snapshot.state.is_finished() {
            if let Some(host_job) = snapshot.host_job_id.as_deref() {
                let cancelled = host::job_cancel(host_job).unwrap_or(false);
                if let Some(job) = lock().get_mut(job_id) {
                    if cancelled {
                        job.state = JobState::Cancelled;
                    }
                }
            }
        }
        let state = lock()
            .get(job_id)
            .map(|job| job.state.as_str())
            .unwrap_or("unknown");
        return Ok(json!({ "jobId": job_id, "cancelled": true, "state": state }));
    }
    if snapshot.provider.as_deref() == Some(XFYUN_PROVIDER) {
        if snapshot.state.is_finished() {
            return Ok(json!({
                "jobId": job_id,
                "cancelled": false,
                "state": snapshot.state.as_str(),
            }));
        }
        let cancelled = crate::xfyun::abort_job(job_id);
        let state = lock()
            .get(job_id)
            .map(|job| job.state.as_str())
            .unwrap_or("cancelled");
        return Ok(json!({ "jobId": job_id, "cancelled": cancelled, "state": state }));
    }
    Ok(json!({ "jobId": job_id, "cancelled": false, "state": snapshot.state.as_str() }))
}

fn sync_local(job_id: &str) -> Result<(), String> {
    let snapshot = {
        let jobs = lock();
        match jobs.get(job_id) {
            Some(job) => job.clone(),
            None => return Err(format!("job not found: {job_id}")),
        }
    };
    if snapshot.channel != "local" || snapshot.state.is_finished() {
        return Ok(());
    }
    let Some(host_job) = snapshot.host_job_id.as_deref() else {
        return Ok(());
    };
    let status = host::job_status(host_job)?;
    let state = status
        .get("state")
        .and_then(|value| value.as_str())
        .unwrap_or("running");
    let elapsed = status
        .get("elapsedMs")
        .and_then(|value| value.as_u64())
        .unwrap_or(0);
    match state {
        "completed" => {
            let result = host::job_result(host_job)?;
            let text = result
                .get("text")
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_string();
            let language = result
                .get("language")
                .and_then(|value| value.as_str())
                .map(str::to_string)
                .or_else(|| snapshot.language.clone());
            let segments = result
                .get("segments")
                .and_then(|value| value.as_array())
                .cloned()
                .unwrap_or_default();
            if let Some(job) = lock().get_mut(job_id) {
                job.state = JobState::Completed;
                job.text = text;
                job.language = language;
                job.segments = segments;
                job.elapsed_ms = elapsed;
            }
        }
        "failed" => {
            let error = status.get("error").cloned().unwrap_or(Value::Null);
            if let Some(job) = lock().get_mut(job_id) {
                job.state = JobState::Failed;
                job.error_kind = error
                    .get("kind")
                    .and_then(|value| value.as_str())
                    .map(str::to_string);
                job.error_message = error
                    .get("message")
                    .and_then(|value| value.as_str())
                    .map(str::to_string);
                job.elapsed_ms = elapsed;
            }
        }
        "cancelled" => {
            if let Some(job) = lock().get_mut(job_id) {
                job.state = JobState::Cancelled;
                job.elapsed_ms = elapsed;
            }
        }
        _ => {
            if let Some(job) = lock().get_mut(job_id) {
                job.elapsed_ms = elapsed;
            }
        }
    }
    Ok(())
}

fn view(job: &JobEntry) -> Value {
    let completed = job.state == JobState::Completed;
    json!({
        "jobId": job.id,
        "state": job.state.as_str(),
        "channel": job.channel,
        "provider": job.provider,
        "modelId": job.model_id,
        "language": job.language,
        "text": if completed { Value::String(job.text.clone()) } else { Value::Null },
        "partialText": if job.partial_text.is_empty() { Value::Null } else { Value::String(job.partial_text.clone()) },
        "committedText": if job.committed_text.is_empty() { Value::Null } else { Value::String(job.committed_text.clone()) },
        "tentativeText": if job.tentative_text.is_empty() { Value::Null } else { Value::String(job.tentative_text.clone()) },
        "seq": job.seq,
        "droppedInterimSegments": job.dropped_interim_segments,
        "ownerKey": job.owner_key,
        "retryable": job.retryable,
        "replayAvailable": job.replay_available,
        "noSpeech": completed && job.text.trim().is_empty(),
        "sessionState": job.session_state,

        "segments": if completed { Value::Array(job.segments.clone()) } else { Value::Array(Vec::new()) },
        "error": if job.state == JobState::Failed {
            json!({
                "kind": job.error_kind.clone().unwrap_or_else(|| "internal".to_string()),
                "message": job.error_message.clone().unwrap_or_default(),
            })
        } else { Value::Null },
        "elapsedMs": job.elapsed_ms,
        "audioBytes": job.audio_bytes,
    })
}

fn record_if_finished(job: &JobEntry) {
    if !job.state.is_finished() || job.recorded {
        return;
    }
    let entry = RecordEntry {
        id: job.id.clone(),
        created_at: job.created_at,
        channel: job.channel.clone(),
        provider: job.provider.clone(),
        model_id: job.model_id.clone(),
        language: job.language.clone(),
        audio_bytes: job.audio_bytes,
        text_chars: job.text.chars().count() as u64,
        elapsed_ms: job.elapsed_ms,
        error_kind: job.error_kind.clone(),
        caller_tag: job.caller_tag.clone(),
    };
    records::append(entry);
    if let Some(stored) = lock().get_mut(&job.id) {
        stored.recorded = true;
    }
    let error_detail = if job.state == JobState::Failed {
        let kind = job.error_kind.as_deref().unwrap_or("internal");
        let message = truncate_message(
            &redact_secrets_in_text(job.error_message.as_deref().unwrap_or("")),
            200,
        );
        format!("{kind}: {message}")
    } else {
        "none".to_string()
    };
    WasmHost.log_info(&format!(
        "speech job finished: id={} channel={} provider={} state={} error={error_detail}",
        job.id,
        job.channel,
        job.provider.as_deref().unwrap_or("openai"),
        job.state.as_str()
    ));
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn failed_fallback_job_view_carries_three_texts_and_retry_flag() {
        let job = insert_stream_failed(
            XFYUN_PROVIDER,
            "rtasr".to_string(),
            Some("zh".to_string()),
            "今天天气".to_string(),
            "今天".to_string(),
            "天气".to_string(),
            3,
            1,
            "network",
            "upstream reset",
            1_280,
            None,
            Some("terminal-1".to_string()),
            true,
        );
        let view = {
            let jobs = lock();
            view(jobs.get(&job).expect("job exists"))
        };
        assert_eq!(view["state"], json!("failed"));
        assert_eq!(view["partialText"], json!("今天天气"));
        assert_eq!(view["committedText"], json!("今天"));
        assert_eq!(view["tentativeText"], json!("天气"));
        assert_eq!(view["seq"], json!(3));
        assert_eq!(view["droppedInterimSegments"], json!(1));
        assert_eq!(view["ownerKey"], json!("terminal-1"));
        assert_eq!(view["retryable"], json!(true));
        assert_eq!(view["replayAvailable"], json!(true));
    }

    #[test]
    fn failed_fallback_job_without_cache_is_not_retryable() {
        let job = insert_stream_failed(
            XFYUN_PROVIDER,
            "rtasr".to_string(),
            None,
            "文本".to_string(),
            String::new(),
            String::new(),
            1,
            0,
            "network",
            "upstream reset",
            0,
            None,
            None,
            false,
        );
        let view = {
            let jobs = lock();
            view(jobs.get(&job).expect("job exists"))
        };
        assert_eq!(view["retryable"], json!(false));
        assert_eq!(view["replayAvailable"], json!(false));
    }
}
