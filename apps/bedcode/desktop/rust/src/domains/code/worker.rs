//! 大纲解析的 worker 编排：提交 → 在途登记 → 终态回灌
//!
//! 解析搬进 worker 之后，`code.outline` 不再同步返回符号：命令只做「读文件 → 缓存
//! 判定 → 提交 job」，需要真解析时**立即返回 `{ pending: true, jobId }`**，终态经
//! 宿主投递的 `events-worker` 回调回来，这里落索引并把结果推给前端。
//!
//! **为什么不能在命令里等结果**：插件是单实例串行，终态事件的投递与命令执行共用
//! 同一把实例锁。在命令里同步等 job 结束，等的是一把自己正持有的锁——事件排在本次
//! 调用之后永远轮不到，直到燃料耗尽 trap。worker 也不提供宿主侧 join 原语。
//!
//! **在途登记用 jobId 而不是输入里的 token**：`submit` 返回 jobId 后立刻登记。宿主
//! 对同一实例串行投递，命令返回之前不会有终态事件进来，所以「先 submit 后登记」
//! 没有竞态；迟到的回调（插件停用又激活）查不到归属就放行，与进程回调同款口径。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

use super::model::Outline;
use super::ops;
use super::store::CodeIndex;

/// 推给前端的大纲终态事件名
pub const EVENT_OUTLINE: &str = "plugin:bedcode:outline";

/// manifest `workers[]` 里声明的 worker 名（`host-worker.submit` 的寻址键）
pub const WORKER_OUTLINE: &str = "outline";

/// 一个在途 job 的归属：终态回来时靠它落索引、推前端
pub(crate) struct PendingOutline {
    pub project_id: String,
    pub file_path: String,
    /// 提交时算好的内容哈希：终态回调里已经没有源码了（job 用完即弃），
    /// 再读一次盘只为算哈希等于把重计算搬回主插件
    pub content_hash: String,
    pub lang: String,
    /// 源文件字节数：写索引时 `code_files.size` 的真实语义
    pub size: u64,
}

static PENDING: OnceLock<Mutex<HashMap<String, PendingOutline>>> = OnceLock::new();

pub(crate) fn pending() -> &'static Mutex<HashMap<String, PendingOutline>> {
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 宿主投递的终态事件（`events-worker#on-worker-event` 的 event JSON）
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerEvent {
    job_id: String,
    /// `succeeded` | `failed` | `canceled`
    state: String,
    /// 仅 `succeeded`：worker `run` 的返回值（本模块的契约里就是 `Outline` 的 JSON）
    #[serde(default)]
    output: Option<String>,
    /// 仅 `failed`：宿主侧可读的失败原因
    #[serde(default)]
    error: Option<String>,
}

/// 推给前端的大纲终态载荷
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OutlineEvent {
    job_id: String,
    project_id: String,
    file_path: String,
    state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    outline: Option<Outline>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

/// 提交一个解析 job 并登记归属；返回 jobId。
///
/// 受理失败（worker 未声明 / 输入超限 / 在途已满）由宿主同步返回 `Err`，这里原样
/// 上抛——**不静默回落到进程内解析**：验证期要让问题显形，而不是被一次「看起来
/// 正常」的兜底掩盖。
pub(crate) fn submit(
    project_id: &str,
    file_path: &str,
    source: &str,
    content_hash: &str,
    lang: &str,
    size: u64,
) -> Result<String, String> {
    use wasmnest_plugin_api::host::HostWorker;
    use wasmnest_plugin_api::wasm_host::WasmHost;

    let input = serde_json::json!({ "filePath": file_path, "source": source }).to_string();
    // HostError 带状态码与消息两段；受理失败要原样上抛（不静默回落进程内解析），
    // 状态码保留下来才能区分「权限门拒绝」与「输入超限」。
    let job_id = WasmHost
        .submit(WORKER_OUTLINE, &input)
        .map_err(|e| format!("worker submit failed ({}): {}", e.code, e.message))?;

    pending()
        .lock()
        .map_err(|e| format!("outline worker: poisoned pending map: {e}"))?
        .insert(
            job_id.clone(),
            PendingOutline {
                project_id: project_id.to_string(),
                file_path: file_path.to_string(),
                content_hash: content_hash.to_string(),
                lang: lang.to_string(),
                size,
            },
        );
    Ok(job_id)
}

/// 终态回调：落索引 + 推前端。查不到归属（迟到回调 / 已撤销）即放行。
pub(crate) fn on_worker_event(index: &impl CodeIndex, event_json: &str) -> anyhow::Result<()> {
    use wasmnest_plugin_api::host::{HostEvents, HostLog};
    use wasmnest_plugin_api::wasm_host::WasmHost;

    let event: WorkerEvent = serde_json::from_str(event_json)
        .map_err(|e| anyhow::anyhow!("outline worker: malformed terminal event: {e}"))?;

    let entry = pending()
        .lock()
        .map_err(|e| anyhow::anyhow!("outline worker: poisoned pending map: {e}"))?
        .remove(&event.job_id);
    let Some(entry) = entry else {
        // 插件停用 / 重新激活后的迟到回调：没有消费方，放行
        return Ok(());
    };

    let payload = match event.state.as_str() {
        "succeeded" => {
            let output = event
                .output
                .as_deref()
                .ok_or_else(|| anyhow::anyhow!("outline worker: succeeded without output"))?;
            let outline: Outline = serde_json::from_str(output)
                .map_err(|e| anyhow::anyhow!("outline worker: output is not an Outline: {e}"))?;
            // 索引是派生物：写不进去只丢缓存，不影响这一次的大纲
            if let Some(error) = ops::write_index(
                index,
                &entry.project_id,
                &entry.file_path,
                &entry.content_hash,
                &entry.lang,
                entry.size,
                &outline.symbols,
            ) {
                WasmHost.log_warn(&format!(
                    "code index write failed for {}: {error}",
                    entry.file_path
                ));
            }
            OutlineEvent {
                job_id: event.job_id,
                project_id: entry.project_id,
                file_path: entry.file_path,
                state: event.state,
                outline: Some(outline),
                error: None,
            }
        }
        other => OutlineEvent {
            job_id: event.job_id,
            project_id: entry.project_id,
            file_path: entry.file_path,
            state: other.to_string(),
            outline: None,
            error: event.error,
        },
    };

    let value = serde_json::to_value(&payload)
        .map_err(|e| anyhow::anyhow!("outline worker: event serialization failed: {e}"))?;
    WasmHost.emit_event(EVENT_OUTLINE, &value);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_event_shape_matches_the_host_contract() {
        let event: WorkerEvent = serde_json::from_str(
            r#"{"jobId":"job-1","state":"succeeded","output":"{\"lang\":\"rust\"}"}"#,
        )
        .expect("succeeded event parses");
        assert_eq!(event.job_id, "job-1");
        assert_eq!(event.state, "succeeded");
        assert_eq!(event.output.as_deref(), Some(r#"{"lang":"rust"}"#));
        assert!(event.error.is_none());

        let failed: WorkerEvent =
            serde_json::from_str(r#"{"jobId":"job-2","state":"failed","error":"trap"}"#)
                .expect("failed event parses");
        assert_eq!(failed.state, "failed");
        assert_eq!(failed.error.as_deref(), Some("trap"));
        assert!(failed.output.is_none());

        let canceled: WorkerEvent =
            serde_json::from_str(r#"{"jobId":"job-3","state":"canceled"}"#).expect("parses");
        assert_eq!(canceled.state, "canceled");
    }

    #[test]
    fn frontend_payload_is_camel_case_and_omits_absent_fields() {
        let payload = OutlineEvent {
            job_id: "job-1".to_string(),
            project_id: "p-1".to_string(),
            file_path: "src/a.rs".to_string(),
            state: "failed".to_string(),
            outline: None,
            error: Some("trap".to_string()),
        };
        let value = serde_json::to_value(&payload).expect("serializes");
        assert_eq!(value["jobId"], "job-1");
        assert_eq!(value["projectId"], "p-1");
        assert_eq!(value["filePath"], "src/a.rs");
        assert_eq!(value["state"], "failed");
        assert_eq!(value["error"], "trap");
        assert!(value.get("outline").is_none(), "缺 outline 时不写该键");
    }

    #[test]
    fn pending_registry_round_trips_by_job_id() {
        let job = "job-test-round-trip";
        pending().lock().expect("pending map").insert(
            job.to_string(),
            PendingOutline {
                project_id: "p-1".to_string(),
                file_path: "src/a.rs".to_string(),
                content_hash: "abc".to_string(),
                lang: "rust".to_string(),
                size: 42,
            },
        );
        let entry = pending().lock().expect("pending map").remove(job);
        let entry = entry.expect("entry should be present");
        assert_eq!(entry.file_path, "src/a.rs");
        assert!(
            pending().lock().expect("pending map").remove(job).is_none(),
            "终态处理必须把归属摘掉，否则登记表只增不减"
        );
    }
}
