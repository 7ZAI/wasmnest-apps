//! 远端转写响应归一
//!
//! 兼容两种常见响应形态：顶层 `text`，或 `segments[]`（含秒制或毫秒制时间）。
//! 两者都没有时显性报 `protocol-mismatch`，不返回空文本冒充成功。

use serde::Serialize;
use serde_json::Value;

use crate::error::{Result, SpeechError};

/// 统一分段
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSegment {
    /// 分段文本
    pub text: String,
    /// 起始毫秒
    pub start_ms: u64,
    /// 结束毫秒
    pub end_ms: u64,
    /// 是否为终态分段（一次性转写恒为 true）
    pub is_final: bool,
}

/// 归一后的转写结果
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Transcript {
    /// 全文
    pub text: String,
    /// 分段
    pub segments: Vec<TranscriptSegment>,
    /// 响应声明的语种
    pub language: Option<String>,
}

/// 解析响应 JSON
pub fn parse_transcript(parsed: &Value, fallback_language: Option<&str>) -> Result<Transcript> {
    let segments = parse_segments(parsed);
    let text = parsed
        .get("text")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| {
            let joined = segments
                .iter()
                .map(|segment| segment.text.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            (!joined.trim().is_empty()).then_some(joined)
        })
        .ok_or_else(|| {
            SpeechError::ProtocolMismatch(
                "response has neither text nor non-empty segments".to_string(),
            )
        })?;
    let language = parsed
        .get("language")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| fallback_language.map(str::to_string));
    Ok(Transcript {
        text,
        segments,
        language,
    })
}

fn parse_segments(parsed: &Value) -> Vec<TranscriptSegment> {
    parsed
        .get("segments")
        .and_then(Value::as_array)
        .map(|segments| {
            segments
                .iter()
                .filter_map(|segment| {
                    let text = segment.get("text")?.as_str()?.trim();
                    if text.is_empty() {
                        return None;
                    }
                    let start_ms = millis(segment, "startMs", "start").unwrap_or(0);
                    let end_ms = millis(segment, "endMs", "end").unwrap_or(start_ms);
                    Some(TranscriptSegment {
                        text: text.to_string(),
                        start_ms,
                        end_ms,
                        is_final: true,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn millis(segment: &Value, millis_key: &str, seconds_key: &str) -> Option<u64> {
    if let Some(value) = segment.get(millis_key).and_then(Value::as_u64) {
        return Some(value);
    }
    segment
        .get(seconds_key)
        .and_then(Value::as_f64)
        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
        .map(|seconds| (seconds * 1000.0).round() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn top_level_text_is_used() {
        let parsed = json!({ "text": " 你好世界 ", "language": "zh" });
        let transcript = parse_transcript(&parsed, Some("en")).unwrap();
        assert_eq!(transcript.text, "你好世界");
        assert_eq!(transcript.language.as_deref(), Some("zh"));
        assert!(transcript.segments.is_empty());
    }

    #[test]
    fn milliseconds_segments_are_normalized() {
        let parsed = json!({
            "segments": [
                { "text": "第一段", "startMs": 100, "endMs": 900 },
                { "text": "第二段", "startMs": 900, "endMs": 1800 }
            ]
        });
        let transcript = parse_transcript(&parsed, None).unwrap();
        assert_eq!(transcript.text, "第一段 第二段");
        assert_eq!(transcript.segments.len(), 2);
        assert_eq!(
            transcript.segments[0],
            TranscriptSegment {
                text: "第一段".to_string(),
                start_ms: 100,
                end_ms: 900,
                is_final: true,
            }
        );
    }

    #[test]
    fn seconds_segments_are_converted() {
        let parsed = json!({
            "segments": [{ "text": "hello", "start": 1.25, "end": 2.5 }]
        });
        let transcript = parse_transcript(&parsed, None).unwrap();
        assert_eq!(transcript.segments[0].start_ms, 1250);
        assert_eq!(transcript.segments[0].end_ms, 2500);
    }

    #[test]
    fn empty_segments_are_dropped() {
        let parsed = json!({
            "segments": [
                { "text": "  ", "startMs": 0, "endMs": 10 },
                { "text": "有效", "startMs": 10, "endMs": 20 }
            ]
        });
        let transcript = parse_transcript(&parsed, None).unwrap();
        assert_eq!(transcript.segments.len(), 1);
        assert_eq!(transcript.text, "有效");
    }

    #[test]
    fn empty_response_is_protocol_mismatch() {
        for parsed in [json!({}), json!({ "text": "" }), json!({ "segments": [] })] {
            assert_eq!(
                parse_transcript(&parsed, None).unwrap_err().kind(),
                "protocol-mismatch",
                "payload={parsed}"
            );
        }
    }

    #[test]
    fn fallback_language_is_used_when_response_omits_it() {
        let parsed = json!({ "text": "hi" });
        assert_eq!(
            parse_transcript(&parsed, Some("en"))
                .unwrap()
                .language
                .as_deref(),
            Some("en")
        );
    }
}
