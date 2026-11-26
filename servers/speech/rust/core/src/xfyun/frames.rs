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

/// 从二次解析后的 `data` 提取 `(seg_id, type, text)` 三元组序列
///
/// 路径：`cn.st.rt[].seg_id` + `cn.st.rt[].ws[].cw[].w` 拼接 + `cn.st.type`
/// （0 = 最终 / 1 = 中间）。缺 `data` / `cn` / `st` / `seg_id` 不 panic，返回
/// 空表，由调用方计入连续解析失败。
pub fn extract_sentences(data: &Value) -> Vec<(u32, u8, String)> {
    let Some(rt) = data
        .get("cn")
        .and_then(|cn| cn.get("st"))
        .and_then(|st| st.get("rt"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    let sentence_type = data
        .get("cn")
        .and_then(|cn| cn.get("st"))
        .and_then(|st| st.get("type"))
        .and_then(Value::as_u64)
        .and_then(|value| u8::try_from(value).ok())
        .unwrap_or(1);
    let mut out = Vec::new();
    for segment in rt {
        let Some(seg_id) = segment
            .get("seg_id")
            .and_then(Value::as_u64)
            .and_then(|id| u32::try_from(id).ok())
        else {
            continue;
        };
        let text = segment
            .get("ws")
            .and_then(Value::as_array)
            .map(|words| {
                words
                    .iter()
                    .filter_map(|word| word.get("cw").and_then(Value::as_array))
                    .flat_map(|candidates| {
                        candidates
                            .iter()
                            .filter_map(|candidate| candidate.get("w").and_then(Value::as_str))
                    })
                    .collect::<String>()
            })
            .unwrap_or_default();
        out.push((seg_id, sentence_type, text));
    }
    out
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
        let sentences = extract_sentences(&data);
        assert_eq!(
            sentences,
            vec![
                (0u32, 0u8, "今天天气".to_string()),
                (1u32, 0u8, "不错".to_string()),
            ]
        );
    }

    #[test]
    fn extract_sentences_defaults_to_intermediate_type() {
        let data = json!({
            "cn": { "st": { "rt": [{ "seg_id": 3, "ws": [{ "cw": [{ "w": "x" }] }] }] } },
        });
        assert_eq!(extract_sentences(&data), vec![(3, 1, "x".to_string())]);
    }

    #[test]
    fn extract_sentences_tolerates_missing_levels_and_seg_id() {
        assert!(extract_sentences(&json!({})).is_empty());
        assert!(extract_sentences(&json!({ "cn": {} })).is_empty());
        assert!(extract_sentences(&json!({ "cn": { "st": {} } })).is_empty());
        let missing_seg_id = json!({
            "cn": { "st": { "type": 1, "rt": [{ "ws": [{ "cw": [{ "w": "x" }] }] }] } },
        });
        assert!(extract_sentences(&missing_seg_id).is_empty());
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
            vec![(2, 1, "kept".to_string())]
        );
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
