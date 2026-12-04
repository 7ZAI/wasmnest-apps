//! 识别元数据记录：只存长度与分类，不存图片与文本

use serde_json::Value;
use wasmnest_plugin_api::host::{HostLog, HostStorage};
use wasmnest_plugin_api::WasmHost;

use wasmnest_vision_core::{RecordEntry, MAX_RECORDS};

/// KV 键
pub const RECORDS_KEY: &str = "vision.records";

/// 追加一条记录（超过上限裁掉最旧）
pub fn append(entry: RecordEntry) {
    let mut records = load();
    records.push(entry);
    wasmnest_vision_core::trim_records(&mut records);
    let value = match serde_json::to_value(&records) {
        Ok(value) => value,
        Err(err) => {
            WasmHost.log_warn(&format!("vision: record serialize failed: {err}"));
            return;
        }
    };
    if let Err(err) = WasmHost.storage_set(RECORDS_KEY, &value) {
        WasmHost.log_warn(&format!("vision: record save failed: {err}"));
    }
}

/// 最近 N 条（新到旧）
pub fn list(limit: usize) -> Vec<Value> {
    let records = load();
    records
        .iter()
        .rev()
        .take(limit)
        .filter_map(|record| serde_json::to_value(record).ok())
        .collect()
}

fn load() -> Vec<RecordEntry> {
    match WasmHost.storage_get(RECORDS_KEY) {
        Ok(Some(value)) => serde_json::from_value(value).unwrap_or_else(|err| {
            WasmHost.log_warn(&format!(
                "vision: records unreadable, starting empty: {err}"
            ));
            Vec::new()
        }),
        Ok(None) => Vec::new(),
        Err(err) => {
            WasmHost.log_warn(&format!("vision: records read failed: {err}"));
            Vec::new()
        }
    }
}

/// 当前时间（epoch ms；wasm 无系统时钟时回落 0）
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// 记录条数上限（与核心共享）
pub const fn max_records() -> usize {
    MAX_RECORDS
}
