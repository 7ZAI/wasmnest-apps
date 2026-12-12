//! 会话聚合快照：扫描落库与 worker 输出的跨边界形状
//!
//! 扫描只需要 `usage_session` 的聚合字段；会话事件流由详情页现读现解析。
//! worker 与主插件共用本类型（worker 经 `#[path]` 编同一份源码），JSON 字段
//! 名保持 camelCase，两端序列化 / 反序列化不会漂移。

use super::types::{ModelUsage, ParsedSession, TokenUsage};
use serde::{Deserialize, Serialize};

/// 单文件扫描结果（不含事件流）
#[derive(Default, Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionSummary {
    pub cli_session_id: String,
    pub project: Option<String>,
    pub title: Option<String>,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
    pub models: Vec<ModelUsage>,
    pub tokens: TokenUsage,
    pub cost_total: Option<f64>,
    pub skipped_lines: u32,
}

impl SessionSummary {
    /// 主导模型：按输出 token 量最大者（无任何助手消息时 None）
    pub(crate) fn dominant_model(&self) -> Option<&str> {
        self.models
            .iter()
            .max_by_key(|m| (m.tokens.output, m.tokens.input, m.messages))
            .map(|m| m.model.as_str())
    }
}

impl From<&ParsedSession> for SessionSummary {
    fn from(session: &ParsedSession) -> Self {
        Self {
            cli_session_id: session.cli_session_id.clone(),
            project: session.project.clone(),
            title: session.title.clone(),
            started_at: session.started_at,
            ended_at: session.ended_at,
            models: session.models.clone(),
            tokens: session.tokens,
            cost_total: session.cost_total,
            skipped_lines: session.skipped_lines,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_serde_uses_camel_case_and_round_trips() {
        let summary = SessionSummary {
            cli_session_id: "s-1".to_string(),
            project: Some("/w".to_string()),
            title: Some("标题".to_string()),
            started_at: Some(1),
            ended_at: Some(2),
            models: vec![ModelUsage {
                model: "m".to_string(),
                messages: 1,
                tokens: TokenUsage {
                    input: 3,
                    output: 4,
                    cache_read: 0,
                    cache_write: 0,
                    reasoning: 0,
                },
            }],
            tokens: TokenUsage {
                input: 3,
                output: 4,
                cache_read: 0,
                cache_write: 0,
                reasoning: 0,
            },
            cost_total: Some(0.5),
            skipped_lines: 2,
        };
        let raw = serde_json::to_string(&summary).expect("serialize");
        assert!(raw.contains("\"cliSessionId\":\"s-1\""));
        assert!(raw.contains("\"startedAt\":1"));
        assert!(raw.contains("\"skippedLines\":2"));
        let back: SessionSummary = serde_json::from_str(&raw).expect("deserialize");
        assert_eq!(back, summary);
    }

    #[test]
    fn from_parsed_session_drops_events() {
        let mut parsed = ParsedSession::default();
        parsed.cli_session_id = "s-1".to_string();
        parsed.skipped_lines = 3;
        let summary = SessionSummary::from(&parsed);
        assert_eq!(summary.cli_session_id, "s-1");
        assert_eq!(summary.skipped_lines, 3);
    }
}
