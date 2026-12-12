//! 会话扫描的 worker 编排：提交 → 在途登记 → 终态回灌
//!
//! 解析搬进 worker 之后，扫描不再在 `on_process_done` 里一次跑完：主插件只
//! 读文件并提交 job，终态经 `events-worker` 回来后再落库并推进下一批。worker
//! 一 job 一线程一 Store、用完即弃——即使某个 job trap / OOM，也只失败该
//! job，主插件实例继续服务其它命令。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::Deserialize;
use wasmnest_plugin_api::host::HostWorker;
use wasmnest_plugin_api::wasm_host::WasmHost;

/// manifest `workers[]` 里声明的 worker 名（`host-worker.submit` 的寻址键）
pub(super) const WORKER_USAGE: &str = "usage";

/// 一个在途 job 的归属：终态回来时靠它落库
pub(super) struct PendingUsageJob {
    pub adapter: String,
    pub path: String,
    /// 提交时读到的文件字节数（水位写入用；终态回灌时不再读盘）
    pub size: usize,
}

static PENDING: OnceLock<Mutex<HashMap<String, PendingUsageJob>>> = OnceLock::new();

fn pending() -> &'static Mutex<HashMap<String, PendingUsageJob>> {
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 宿主投递的终态事件（`events-worker#on-worker-event` 的 event JSON）
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct WorkerEvent {
    pub job_id: String,
    /// `succeeded` | `failed` | `canceled`
    pub state: String,
    /// 仅 `succeeded`：worker `run` 的返回值（本模块的契约里是 `SessionSummary` 的 JSON）
    #[serde(default)]
    pub output: Option<String>,
    /// 仅 `failed`：宿主侧可读的失败原因
    #[serde(default)]
    pub error: Option<String>,
}

/// 提交一个文件解析 job 并登记归属；返回 jobId。
///
/// 受理失败（worker 未声明 / 输入超限 / 在途已满）原样上抛，由调用方回退到
/// 主插件 summary-only 解析——不把「这批没送进 worker」静默当成解析成功。
pub(super) fn submit(
    adapter: &str,
    path: &str,
    content: &str,
    size: usize,
) -> Result<String, String> {
    let input = serde_json::json!({ "adapter": adapter, "content": content }).to_string();
    let job_id = WasmHost
        .submit(WORKER_USAGE, &input)
        .map_err(|e| format!("usage worker submit failed ({}): {}", e.code, e.message))?;
    let mut jobs = pending()
        .lock()
        .map_err(|e| format!("usage worker pending map poisoned: {e}"))?;
    jobs.insert(
        job_id.clone(),
        PendingUsageJob {
            adapter: adapter.to_string(),
            path: path.to_string(),
            size,
        },
    );
    Ok(job_id)
}

/// 取走一个在途 job 的归属；未知 jobId（迟到回调 / 插件重载后）返回 None
///
/// 锁中毒时同样按「未知 jobId」放行：终态会继续路由到其它 worker 消费者，
/// 不在插件命令线程上 panic。
pub(super) fn take(job_id: &str) -> Option<PendingUsageJob> {
    match pending().lock() {
        Ok(mut jobs) => jobs.remove(job_id),
        Err(poisoned) => poisoned.into_inner().remove(job_id),
    }
}

/// 丢弃全部在途归属（新扫描开始 / 中止时调用）
///
/// 旧 job 的终态仍可能被宿主投递；清空后它们查不到归属，按未知 jobId 放行，
/// 不会把上一轮的计数记到新扫描上。锁中毒时也要清掉能拿到的部分。
pub(super) fn clear() {
    match pending().lock() {
        Ok(mut jobs) => jobs.clear(),
        Err(poisoned) => poisoned.into_inner().clear(),
    }
}
