//! 识别元数据记录模型与 FIFO 裁剪
//!
//! 记录只保留排障所需的长度与分类，不存音频、不存识别文本。

use serde::{Deserialize, Serialize};

/// 保留条数上限
pub const MAX_RECORDS: usize = 200;

/// 全部稳定错误分类
pub const ERROR_KINDS: [&str; 15] = [
    "audio-too-large",
    "audio-invalid",
    "audio-unsupported-local",
    "no-channel",
    "invalid-settings",
    "provider-not-configured",
    "auth-failed",
    "rate-limited",
    "provider-error",
    "protocol-mismatch",
    "network",
    "internal",
    "local-unavailable-on-mobile",
    "provider-unsupported-on-mobile",
    "egress-denied",
];

/// 一条识别元数据
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordEntry {
    /// 唯一 id
    pub id: String,
    /// 创建时间（epoch ms）
    pub created_at: u64,
    /// 通道（移动端恒为 `remote`）
    pub channel: String,
    /// 供应商
    pub provider: String,
    /// 模型
    pub model_id: String,
    /// 语种
    pub language: Option<String>,
    /// 原始音频字节
    pub audio_bytes: u64,
    /// 文本字符数（不存文本）
    pub text_chars: u64,
    /// 总耗时
    pub elapsed_ms: u64,
    /// 失败分类
    pub error_kind: Option<String>,
    /// 调用方标签
    pub caller: Option<String>,
}

/// 错误分类是否属于固定集合
pub fn is_known_error_kind(kind: &str) -> bool {
    ERROR_KINDS.contains(&kind)
}

/// 追加一条记录并按 FIFO 裁掉最旧
pub fn append_record(records: &mut Vec<RecordEntry>, entry: RecordEntry) {
    records.push(entry);
    trim_records(records);
}

/// 把记录数裁到上限
pub fn trim_records(records: &mut Vec<RecordEntry>) {
    if records.len() > MAX_RECORDS {
        let drop_count = records.len() - MAX_RECORDS;
        records.drain(0..drop_count);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(index: usize) -> RecordEntry {
        RecordEntry {
            id: format!("r{index}"),
            created_at: index as u64,
            channel: "remote".to_string(),
            provider: "openai-compatible".to_string(),
            model_id: "whisper-1".to_string(),
            language: Some("zh".to_string()),
            audio_bytes: 1024,
            text_chars: 12,
            elapsed_ms: 300,
            error_kind: None,
            caller: Some("bedcode".to_string()),
        }
    }

    #[test]
    fn append_keeps_order_and_trims_oldest() {
        let mut records = Vec::new();
        for index in 0..(MAX_RECORDS + 5) {
            append_record(&mut records, entry(index));
        }
        assert_eq!(records.len(), MAX_RECORDS);
        assert_eq!(records.first().unwrap().id, "r5");
        assert_eq!(records.last().unwrap().id, format!("r{}", MAX_RECORDS + 4));
    }

    #[test]
    fn record_shape_has_no_text_or_audio_payload() {
        let serialized = serde_json::to_value(entry(1)).unwrap();
        for key in [
            "textChars",
            "audioBytes",
            "elapsedMs",
            "errorKind",
            "caller",
        ] {
            assert!(serialized.get(key).is_some(), "缺少字段 {key}");
        }
        for forbidden in ["text", "audio", "dataBase64", "apiKey"] {
            assert!(
                serialized.get(forbidden).is_none(),
                "记录不得包含 {forbidden}"
            );
        }
    }

    #[test]
    fn error_kinds_are_closed_set() {
        for kind in ERROR_KINDS {
            assert!(is_known_error_kind(kind));
        }
        assert!(!is_known_error_kind("unknown-kind"));
    }

    #[test]
    fn failure_record_carries_error_kind() {
        let mut failed = entry(1);
        failed.error_kind = Some("auth-failed".to_string());
        failed.text_chars = 0;
        let serialized = serde_json::to_value(&failed).unwrap();
        assert_eq!(serialized["errorKind"], "auth-failed");
        assert_eq!(serialized["textChars"], 0);
        assert!(is_known_error_kind(failed.error_kind.as_deref().unwrap()));
    }
}
