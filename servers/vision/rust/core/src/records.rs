//! 识别元数据记录：只存长度与分类，不存图片与文本
//!
//! 服务不是识图历史库；记录用于排查「这次为什么走远端 / 为什么失败」。

use serde::{Deserialize, Serialize};

/// 保留条数
pub const MAX_RECORDS: usize = 200;

/// 一条识别元数据
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordEntry {
    /// 任务 id
    pub id: String,
    /// 创建时间（epoch ms；未知为 0）
    pub created_at: u64,
    /// local | remote
    pub channel: String,
    /// 远端供应商（本地为 None）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    /// 模型 id / 供应商模型名
    pub model_id: String,
    /// 原始图片字节
    pub image_bytes: u64,
    /// 结果字符数（不存文本）
    pub text_chars: u64,
    /// 总耗时
    pub elapsed_ms: u64,
    /// 失败分类
    pub error_kind: Option<String>,
    /// 调用方自报标签
    pub caller_tag: Option<String>,
}

/// FIFO 裁剪
pub fn trim_records(records: &mut Vec<RecordEntry>) {
    if records.len() > MAX_RECORDS {
        let drop_count = records.len() - MAX_RECORDS;
        records.drain(0..drop_count);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(index: usize) -> RecordEntry {
        RecordEntry {
            id: format!("r{index}"),
            created_at: index as u64,
            channel: "remote".to_string(),
            provider: Some("qwen".to_string()),
            model_id: "qwen-vl-max-latest".to_string(),
            image_bytes: 10,
            text_chars: 3,
            elapsed_ms: 100,
            error_kind: None,
            caller_tag: None,
        }
    }

    #[test]
    fn trims_to_oldest_removed_first() {
        let mut records: Vec<_> = (0..MAX_RECORDS + 5).map(record).collect();
        trim_records(&mut records);
        assert_eq!(records.len(), MAX_RECORDS);
        assert_eq!(records.first().unwrap().id, "r5");
        assert_eq!(records.last().unwrap().id, format!("r{}", MAX_RECORDS + 4));
    }

    #[test]
    fn keeps_short_lists_untouched() {
        let mut records = vec![record(0)];
        trim_records(&mut records);
        assert_eq!(records.len(), 1);
    }

    #[test]
    fn serializes_camel_case_without_text_fields() {
        let value = serde_json::to_value(record(0)).unwrap();
        assert_eq!(value["imageBytes"], 10);
        assert_eq!(value["textChars"], 3);
        assert!(value.get("text").is_none());
        assert!(value.get("image").is_none());
    }
}
