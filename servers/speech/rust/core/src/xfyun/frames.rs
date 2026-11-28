//! 讯飞实时语音转写（RTASR）的下行帧解析与 PCM 切分
//!
//! 上行音频是二进制裸 PCM（切帧器输出即载荷），结束标识是 binary 帧精确
//! `{"end": true}`。下行全部是 text 帧：`action` 三值分派，`code` 为字符串，
//! `data` 是字符串化 JSON，需要二次解析后交由合并器提取句子。

use serde_json::Value;

use crate::error::{Result, SpeechError};

use super::limits::RTASR_FRAME_PCM_BYTES;

/// 结束标识 binary 帧载荷（形状精确，每会话只发一次）
pub const RTASR_END_FRAME_PAYLOAD: &[u8] = b"{\"end\": true}";

/// 下行动作三值
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RtasrAction {
    /// 握手确认（收到后才可发送音频）
    Started,
    /// 转写结果
    Result,
    /// 服务端错误（会话失败）
    Error,
}

/// 解析后的下行 text 帧；`data` 已完成二次 JSON 解析
#[derive(Debug, Clone)]
pub struct RtasrEvent {
    /// 下行动作
    pub action: RtasrAction,
    /// 业务码；成功为 `"0"`
    pub code: String,
    /// `data` 二次解析结果；缺失或二次解析失败为 `None`（由调用方计数）
    pub data: Option<Value>,
    /// 错误描述
    pub desc: Option<String>,
    /// 会话 id
    pub sid: Option<String>,
}

/// 解析一帧 text 响应；缺字段不 panic，结构错误返回 `protocol-mismatch`
pub fn parse_event(payload: &[u8]) -> Result<RtasrEvent> {
    let value: Value = serde_json::from_slice(payload)
        .map_err(|err| SpeechError::ProtocolMismatch(format!("invalid rtasr event: {err}")))?;
    let action = value
        .get("action")
        .and_then(Value::as_str)
        .ok_or_else(|| SpeechError::ProtocolMismatch("rtasr event missing action".to_string()))?;
    let action = match action {
        "started" => RtasrAction::Started,
        "result" => RtasrAction::Result,
        "error" => RtasrAction::Error,
        other => {
            return Err(SpeechError::ProtocolMismatch(format!(
                "unknown rtasr action: {other}"
            )))
        }
    };
    let code = value
        .get("code")
        .and_then(Value::as_str)
        .ok_or_else(|| SpeechError::ProtocolMismatch("rtasr event missing code".to_string()))?
        .to_string();
    let data = value
        .get("data")
        .and_then(Value::as_str)
        .and_then(|raw| serde_json::from_str(raw).ok());
    let desc = value
        .get("desc")
        .and_then(Value::as_str)
        .map(str::to_string);
    let sid = value.get("sid").and_then(Value::as_str).map(str::to_string);
    Ok(RtasrEvent {
        action,
        code,
        data,
        desc,
        sid,
    })
}

/// 一帧 `data` 的句子提取结果
///
/// `NoText` 表示协议结构合法但该帧没有可用文本（空 `rt` 或句文本全空），
/// 调用方不得把它当作解析失败，也不得用它清空既有文本。`Malformed` 表示
/// 结构或关键字段不可用，调用方计入连续解析失败。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SentenceExtraction {
    /// 至少提取到一句可用文本
    Sentences(Vec<(u32, u8, String)>),
    /// 结构合法但没有文本
    NoText,
    /// 结构或关键字段不可用
    Malformed,
}

/// 从二次解析后的 `data` 提取 `(seg_id, type, text)` 三元组序列
///
/// RTASR 标准结果的句子序号在 `data.seg_id`，`cn.st.type` 为字符串形式的
/// 0（最终）/ 1（中间）；同一句的所有词都在 `cn.st.rt[].ws[].cw[].w`。
/// 兼容部分实现把 `seg_id` 放在每个 `rt[]` 元素上的形状。
///
/// 分类口径：缺 `cn` / `st`、`rt` 非数组、句文本非空但缺 `seg_id` 且无可
/// 回退的顶层 `seg_id`、`st.type` 存在但不可解析 → [`SentenceExtraction::Malformed`]；
/// 空 `rt`、句文本全空且 `type` 合法 → [`SentenceExtraction::NoText`]。
pub fn extract_sentences(data: &Value) -> SentenceExtraction {
    let Some(st) = data.get("cn").and_then(|cn| cn.get("st")) else {
        return SentenceExtraction::Malformed;
    };
    let Some(rt) = st.get("rt").and_then(Value::as_array) else {
        return SentenceExtraction::Malformed;
    };
    if rt.is_empty() {
        return SentenceExtraction::NoText;
    }
    let sentence_type = match st.get("type") {
        None => 1,
        Some(value) => match number_as_u8(value) {
            Some(sentence_type) => sentence_type,
            None => return SentenceExtraction::Malformed,
        },
    };
    let frame_seg_id = data.get("seg_id").and_then(number_as_u32);
    let has_element_seg_id = rt.iter().any(|segment| segment.get("seg_id").is_some());
    let mut out = Vec::new();
    let mut text_without_seg_id = false;

    if has_element_seg_id {
        for segment in rt {
            let text = join_words(std::slice::from_ref(segment));
            if text.is_empty() {
                continue;
            }
            match segment
                .get("seg_id")
                .and_then(number_as_u32)
                .or(frame_seg_id)
            {
                Some(seg_id) => out.push((seg_id, sentence_type, text)),
                None => text_without_seg_id = true,
            }
        }
    } else {
        let text = join_words(rt);
        if !text.is_empty() {
            match frame_seg_id {
                Some(seg_id) => out.push((seg_id, sentence_type, text)),
                None => text_without_seg_id = true,
            }
        }
    }

    if text_without_seg_id {
        return SentenceExtraction::Malformed;
    }
    if out.is_empty() {
        return SentenceExtraction::NoText;
    }
    SentenceExtraction::Sentences(out)
}

/// 数字或十进制字符串 → u32；其他形状返回 None
fn number_as_u32(value: &Value) -> Option<u32> {
    value
        .as_u64()
        .and_then(|number| u32::try_from(number).ok())
        .or_else(|| {
            value
                .as_str()
                .and_then(|raw| raw.trim().parse::<u32>().ok())
        })
}

/// 数字或十进制字符串 → u8；其他形状返回 None
fn number_as_u8(value: &Value) -> Option<u8> {
    value
        .as_u64()
        .and_then(|number| u8::try_from(number).ok())
        .or_else(|| value.as_str().and_then(|raw| raw.trim().parse::<u8>().ok()))
}

/// 拼接一组 `rt` 元素里的全部候选词
fn join_words(segments: &[Value]) -> String {
    segments
        .iter()
        .filter_map(|segment| segment.get("ws").and_then(Value::as_array))
        .flat_map(|words| words.iter())
        .filter_map(|word| word.get("cw").and_then(Value::as_array))
        .flat_map(|candidates| candidates.iter())
        .filter_map(|candidate| candidate.get("w").and_then(Value::as_str))
        .collect()
}

/// 把一段 PCM 切成完整帧，余量单独返回
pub fn split_pcm(pcm: &[u8]) -> (Vec<Vec<u8>>, Vec<u8>) {
    let mut splitter = FrameSplitter::new();
    let frames = splitter.push(pcm);
    (frames, splitter.flush().unwrap_or_default())
}

/// 跨调用保留余量的增量切帧器
#[derive(Debug, Clone, Default)]
pub struct FrameSplitter {
    pending: Vec<u8>,
}

impl FrameSplitter {
    /// 新建空切帧器
    pub fn new() -> Self {
        Self::default()
    }

    /// 追加 PCM，返回本次可切出的完整帧
    pub fn push(&mut self, pcm: &[u8]) -> Vec<Vec<u8>> {
        self.pending.extend_from_slice(pcm);
        let complete = self.pending.len() / RTASR_FRAME_PCM_BYTES;
        let mut frames = Vec::with_capacity(complete);
        for index in 0..complete {
            let start = index * RTASR_FRAME_PCM_BYTES;
            let end = start + RTASR_FRAME_PCM_BYTES;
            frames.push(self.pending[start..end].to_vec());
        }
        self.pending.drain(..complete * RTASR_FRAME_PCM_BYTES);
        frames
    }

    /// 把余量作为最后一帧返回并清空（不做静音填充）
    pub fn flush(&mut self) -> Option<Vec<u8>> {
        if self.pending.is_empty() {
            return None;
        }
        Some(std::mem::take(&mut self.pending))
    }

    /// 当前余量字节数
    pub fn pending_len(&self) -> usize {
        self.pending.len()
    }

    /// 清空余量
    pub fn reset(&mut self) {
        self.pending.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn end_frame_payload_is_exact() {
        assert_eq!(RTASR_END_FRAME_PAYLOAD, br#"{"end": true}"#);
    }

    #[test]
    fn parse_event_dispatches_three_actions() {
        let started = parse_event(br#"{"action":"started","code":"0","sid":"s1"}"#).unwrap();
        assert_eq!(started.action, RtasrAction::Started);
        assert_eq!(started.code, "0");
        assert_eq!(started.sid.as_deref(), Some("s1"));
        assert!(started.data.is_none());

        let error =
            parse_event(br#"{"action":"error","code":"10105","desc":"appid invalid","sid":"s2"}"#)
                .unwrap();
        assert_eq!(error.action, RtasrAction::Error);
        assert_eq!(error.code, "10105");
        assert_eq!(error.desc.as_deref(), Some("appid invalid"));
    }

    #[test]
    fn parse_event_parses_stringified_data_twice() {
        let payload = r#"{"action":"result","code":"0","data":"{\"cn\":{\"st\":{\"type\":1,\"rt\":[{\"seg_id\":0,\"ws\":[{\"cw\":[{\"w\":\"你好\"}]}]}]}},\"seg_id\":0}"}"#;
        let event = parse_event(payload.as_bytes()).unwrap();
        assert_eq!(event.action, RtasrAction::Result);
        let data = event.data.expect("data parses");
        assert_eq!(data["cn"]["st"]["type"], 1);
        assert_eq!(data["cn"]["st"]["rt"][0]["seg_id"], 0);
    }

    #[test]
    fn parse_event_rejects_non_json_missing_action_unknown_action_and_missing_code() {
        assert_eq!(
            parse_event(b"not json").unwrap_err().kind(),
            "protocol-mismatch"
        );
        assert_eq!(
            parse_event(br#"{"code":"0"}"#).unwrap_err().kind(),
            "protocol-mismatch"
        );
        assert_eq!(
            parse_event(br#"{"action":"other","code":"0"}"#)
                .unwrap_err()
                .kind(),
            "protocol-mismatch"
        );
        assert_eq!(
            parse_event(br#"{"action":"started"}"#).unwrap_err().kind(),
            "protocol-mismatch"
        );
    }

    #[test]
    fn parse_event_tolerates_missing_or_broken_data() {
        let event = parse_event(br#"{"action":"result","code":"0"}"#).unwrap();
        assert!(event.data.is_none());
        let event = parse_event(br#"{"action":"result","code":"0","data":"not json"}"#).unwrap();
        assert!(event.data.is_none());
    }

    fn sentences(extraction: SentenceExtraction) -> Vec<(u32, u8, String)> {
        match extraction {
            SentenceExtraction::Sentences(sentences) => sentences,
            other => panic!("expected sentences, got {other:?}"),
        }
    }

    #[test]
    fn extract_sentences_joins_words_and_carries_type() {
        let data = json!({
            "cn": {
                "st": {
                    "type": 0,
                    "rt": [
                        {
                            "seg_id": 0,
                            "ws": [{ "cw": [{ "w": "今天" }, { "w": "天气" }] }],
                        },
                        {
                            "seg_id": 1,
                            "ws": [{ "cw": [{ "w": "不错" }] }],
                        },
                    ],
                },
            },
        });
        let sentences = sentences(extract_sentences(&data));
        assert_eq!(
            sentences,
            vec![
                (0u32, 0u8, "今天天气".to_string()),
                (1u32, 0u8, "不错".to_string()),
            ]
        );
    }

    #[test]
    fn extract_sentences_reads_rtasr_result_with_top_level_seg_id() {
        let payload = r#"{"action":"result","code":"0","data":"{\"cn\":{\"st\":{\"bg\":\"820\",\"ed\":\"0\",\"rt\":[{\"ws\":[{\"cw\":[{\"w\":\"啊\",\"wp\":\"n\"}],\"wb\":0,\"we\":0},{\"cw\":[{\"w\":\"喂\",\"wp\":\"n\"}],\"wb\":0,\"we\":0},{\"cw\":[{\"w\":\"！\",\"wp\":\"p\"}],\"wb\":0,\"we\":0},{\"cw\":[{\"w\":\"你好\",\"wp\":\"n\"}],\"wb\":0,\"we\":0}]},{\"ws\":[{\"cw\":[{\"w\":\"世界\",\"wp\":\"n\"}],\"wb\":0,\"we\":0}]}],\"type\":\"1\"}},\"seg_id\":5}\n","desc":"success","sid":"rta-1"}"#;
        let event = parse_event(payload.as_bytes()).expect("official result frame parses");
        assert_eq!(event.action, RtasrAction::Result);
        assert_eq!(event.code, "0");
        let data = event.data.expect("stringified data parses");
        assert_eq!(
            extract_sentences(&data),
            SentenceExtraction::Sentences(vec![(5u32, 1u8, "啊喂！你好世界".to_string())])
        );
    }

    #[test]
    fn extract_sentences_classifies_empty_rt_and_empty_text_as_no_text() {
        assert_eq!(
            extract_sentences(&json!({
                "cn": { "st": { "type": "1", "rt": [] } },
                "seg_id": 1,
            })),
            SentenceExtraction::NoText
        );
        assert_eq!(
            extract_sentences(&json!({
                "cn": { "st": { "type": "1", "rt": [{ "ws": [] }] } },
                "seg_id": 1,
            })),
            SentenceExtraction::NoText
        );
    }

    #[test]
    fn extract_sentences_defaults_to_intermediate_type() {
        let data = json!({
            "cn": { "st": { "rt": [{ "seg_id": 3, "ws": [{ "cw": [{ "w": "x" }] }] }] } },
        });
        assert_eq!(
            extract_sentences(&data),
            SentenceExtraction::Sentences(vec![(3, 1, "x".to_string())])
        );
    }

    #[test]
    fn extract_sentences_marks_missing_structure_and_seg_id_as_malformed() {
        assert_eq!(extract_sentences(&json!({})), SentenceExtraction::Malformed);
        assert_eq!(
            extract_sentences(&json!({ "cn": {} })),
            SentenceExtraction::Malformed
        );
        assert_eq!(
            extract_sentences(&json!({ "cn": { "st": {} } })),
            SentenceExtraction::Malformed
        );
        assert_eq!(
            extract_sentences(&json!({ "cn": { "st": { "type": 1, "rt": "not-an-array" } } })),
            SentenceExtraction::Malformed
        );
        let missing_seg_id = json!({
            "cn": { "st": { "type": 1, "rt": [{ "ws": [{ "cw": [{ "w": "x" }] }] }] } },
        });
        assert_eq!(
            extract_sentences(&missing_seg_id),
            SentenceExtraction::Malformed
        );
        let partially_broken = json!({
            "cn": {
                "st": {
                    "type": 1,
                    "rt": [
                        { "ws": [{ "cw": [{ "w": "dropped" }] }] },
                        { "seg_id": 2, "ws": [{ "cw": [{ "w": "kept" }] }] },
                    ],
                },
            },
        });
        assert_eq!(
            extract_sentences(&partially_broken),
            SentenceExtraction::Malformed
        );
    }

    #[test]
    fn extract_sentences_rejects_unparseable_sentence_type_with_text() {
        let data = json!({
            "cn": {
                "st": {
                    "type": "final",
                    "rt": [{ "seg_id": 0, "ws": [{ "cw": [{ "w": "x" }] }] }],
                },
            },
            "seg_id": 0,
        });
        assert_eq!(extract_sentences(&data), SentenceExtraction::Malformed);
    }

    #[test]
    fn extract_sentences_table_covers_six_input_classes() {
        let cases = [
            (
                json!({ "cn": { "st": { "type": 1, "rt": [] } } }),
                SentenceExtraction::NoText,
            ),
            (
                json!({ "cn": { "st": { "type": 1, "rt": [{ "ws": [] }] } } }),
                SentenceExtraction::NoText,
            ),
            (json!({}), SentenceExtraction::Malformed),
            (
                json!({ "cn": { "st": { "type": 1, "rt": "bad" } } }),
                SentenceExtraction::Malformed,
            ),
            (
                json!({ "cn": { "st": { "type": 1, "rt": [{ "ws": [{ "cw": [{ "w": "x" }] }] }] } } }),
                SentenceExtraction::Malformed,
            ),
            (
                json!({ "cn": { "st": { "type": 1, "rt": [{ "seg_id": 0, "ws": [{ "cw": [{ "w": "x" }] }] }] } } }),
                SentenceExtraction::Sentences(vec![(0, 1, "x".to_string())]),
            ),
        ];
        for (input, expected) in cases {
            assert_eq!(extract_sentences(&input), expected, "input {input}");
        }
    }

    #[test]
    fn split_eight_thousand_bytes_into_six_frames() {
        let (frames, tail) = split_pcm(&vec![7u8; 8_000]);
        assert_eq!(frames.len(), 6);
        assert!(frames
            .iter()
            .all(|frame| frame.len() == RTASR_FRAME_PCM_BYTES));
        assert_eq!(tail.len(), 320);
    }

    #[test]
    fn split_sixty_four_kib_into_fifty_one_frames() {
        let (frames, tail) = split_pcm(&vec![0u8; 65_536]);
        assert_eq!(frames.len(), 51);
        assert_eq!(tail.len(), 256);
    }

    #[test]
    fn splitter_accumulates_remainder_across_pushes() {
        let mut splitter = FrameSplitter::new();
        assert!(splitter.push(&[0u8; 1_279]).is_empty());
        assert_eq!(splitter.pending_len(), 1_279);
        let frames = splitter.push(&[0u8; 3]);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].len(), 1_280);
        assert_eq!(splitter.pending_len(), 2);
        assert_eq!(splitter.flush().unwrap().len(), 2);
        assert_eq!(splitter.flush(), None);
    }

    #[test]
    fn flush_returns_remainder_without_padding() {
        let mut splitter = FrameSplitter::new();
        splitter.push(&[1u8; 2_560]);
        assert_eq!(splitter.pending_len(), 0);
        let mut splitter = FrameSplitter::new();
        splitter.push(&[1u8; 1_281]);
        let tail = splitter.flush().unwrap();
        assert_eq!(tail.len(), 1);
    }

    #[test]
    fn frames_reassemble_to_original_pcm() {
        let input: Vec<u8> = (0..65_536).map(|value| (value % 251) as u8).collect();
        let mut splitter = FrameSplitter::new();
        let mut frames = splitter.push(&input);
        if let Some(tail) = splitter.flush() {
            frames.push(tail);
        }
        let joined: Vec<u8> = frames.concat();
        assert_eq!(joined, input);
    }
}
