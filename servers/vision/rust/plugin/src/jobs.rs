//! 服务任务表
//!
//! 视觉识别是同步调用（宿主 `http_fetch` 阻塞到响应），因此任务在返回时即已
//! 终态；任务表仍保留「提交 → 轮询结果」的两段式形状，调用方与页面走同一套
//! 接口。任务表住 wasm 内存（停用即丢），元数据由 [`crate::records`] 持久化。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Value};

use wasmnest_vision_core::{redact_secrets_in_text, VisionError};

use crate::records;

/// 任务表上限（防止长驻进程无限增长）
const MAX_JOBS: usize = 200;

/// 任务状态
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum JobState {
    Completed,
    Failed,
}

impl JobState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone)]
struct JobEntry {
    id: String,
    channel: &'static str,
    provider: Option<String>,
    state: JobState,
    model_id: String,
    text: String,
    error_kind: Option<String>,
    error_message: Option<String>,
    elapsed_ms: u64,
    image_bytes: u64,
    caller_tag: Option<String>,
    created_at: u64,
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
    format!("vj-{}", NEXT_ID.fetch_add(1, Ordering::Relaxed))
}

fn trim() {
    let mut map = lock();
    if map.len() <= MAX_JOBS {
        return;
    }
    let mut ids: Vec<(u64, String)> = map
        .values()
        .map(|entry| (entry.created_at, entry.id.clone()))
        .collect();
    ids.sort();
    for (_, id) in ids.into_iter().take(map.len() - MAX_JOBS) {
        map.remove(&id);
    }
}

fn insert(entry: JobEntry) -> String {
    let id = entry.id.clone();
    lock().insert(id.clone(), entry);
    trim();
    id
}

/// 登记一次成功的识别
pub fn insert_completed(
    channel: &'static str,
    provider: Option<&str>,
    model_id: &str,
    text: String,
    elapsed_ms: u64,
    image_bytes: u64,
    caller_tag: Option<String>,
) -> String {
    insert(JobEntry {
        id: next_job_id(),
        channel,
        provider: provider.map(str::to_string),
        state: JobState::Completed,
        model_id: model_id.to_string(),
        text,
        error_kind: None,
        error_message: None,
        elapsed_ms,
        image_bytes,
        caller_tag,
        created_at: records::now_ms(),
    })
}

/// 登记一次失败的识别
pub fn insert_failed(
    channel: &'static str,
    provider: Option<&str>,
    model_id: &str,
    error: &VisionError,
    image_bytes: u64,
    caller_tag: Option<String>,
) -> String {
    insert(JobEntry {
        id: next_job_id(),
        channel,
        provider: provider.map(str::to_string),
        state: JobState::Failed,
        model_id: model_id.to_string(),
        text: String::new(),
        error_kind: Some(error.kind().to_string()),
        error_message: Some(redact_secrets_in_text(&error.to_string())),
        elapsed_ms: 0,
        image_bytes,
        caller_tag,
        created_at: records::now_ms(),
    })
}

/// 任务状态快照
pub fn status(job_id: &str) -> Result<Value, String> {
    let map = lock();
    let entry = map
        .get(job_id)
        .ok_or_else(|| format!("job-not-found: {job_id}"))?;
    let mut value = json!({
        "jobId": entry.id,
        "state": entry.state.as_str(),
        "channel": entry.channel,
        "provider": entry.provider,
        "modelId": entry.model_id,
        "elapsedMs": entry.elapsed_ms,
        "imageBytes": entry.image_bytes,
        "callerTag": entry.caller_tag,
    });
    if let (Some(kind), Some(message)) = (&entry.error_kind, &entry.error_message) {
        value["error"] = json!({ "kind": kind, "message": message });
    }
    Ok(value)
}

/// 任务结果（未完成 / 失败返回 Err，先查 status 取原因）
pub fn result(job_id: &str) -> Result<Value, String> {
    let map = lock();
    let entry = map
        .get(job_id)
        .ok_or_else(|| format!("job-not-found: {job_id}"))?;
    match entry.state {
        JobState::Completed => Ok(json!({
            "jobId": entry.id,
            "text": entry.text,
            "model": entry.model_id,
            "elapsedMs": entry.elapsed_ms,
            "imageBytes": entry.image_bytes,
            "callerTag": entry.caller_tag,
        })),
        JobState::Failed => Err(format!(
            "{}: {}",
            entry.error_kind.as_deref().unwrap_or("provider-error"),
            entry
                .error_message
                .as_deref()
                .unwrap_or("recognition failed")
        )),
    }
}

/// 请求取消任务。
///
/// 同步调用不存在「在途可中断」窗口：任务已经终态时返回 `cancelled: false`，
/// 不假装取消成功。
pub fn cancel(job_id: &str) -> Result<Value, String> {
    let mut map = lock();
    let entry = map
        .get_mut(job_id)
        .ok_or_else(|| format!("job-not-found: {job_id}"))?;
    Ok(json!({
        "jobId": job_id,
        "cancelled": false,
        "state": entry.state.as_str(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completed_job_exposes_result_and_no_text_in_status() {
        let id = insert_completed(
            "remote",
            Some("qwen"),
            "qwen-vl-max-latest",
            "一只猫".to_string(),
            120,
            1024,
            Some("bedcode".to_string()),
        );
        let status = status(&id).unwrap();
        assert_eq!(status["state"], "completed");
        assert!(status.get("text").is_none());
        let result = result(&id).unwrap();
        assert_eq!(result["text"], "一只猫");
        assert_eq!(result["imageBytes"], 1024);
    }

    #[test]
    fn failed_job_reports_kind_and_hides_text() {
        let id = insert_failed(
            "remote",
            Some("zhipu"),
            "glm-4.6v-flash",
            &VisionError::AuthFailed("bad key".to_string()),
            32,
            None,
        );
        let status = status(&id).unwrap();
        assert_eq!(status["state"], "failed");
        assert_eq!(status["error"]["kind"], "auth-failed");
        assert_eq!(
            result(&id).unwrap_err(),
            "auth-failed: provider auth failed: bad key"
        );
    }

    #[test]
    fn unknown_job_is_visible() {
        assert_eq!(
            status("vj-missing").unwrap_err(),
            "job-not-found: vj-missing"
        );
    }

    #[test]
    fn cancel_reports_false_for_finished_jobs() {
        let id = insert_completed("local", None, "qwen2.5vl:7b", "猫".to_string(), 1, 1, None);
        let value = cancel(&id).unwrap();
        assert_eq!(value["cancelled"], false);
    }
}
