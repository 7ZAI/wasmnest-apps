//! 远端供应商（OpenAI 兼容 multipart）请求与响应归一
//!
//! 音频以 multipart 组装后经 `bodyBase64` 交给宿主发出（宿主把 JSON 字段解码为
//! 字节）；这避开了 host-http 只接受字符串 body 的限制，同时不改 WIT。
//! Key 只从 secret-store 读取，不进日志、不进请求记录。

use serde_json::{json, Value};
use wasmnest_plugin_api::host::{HostHttp, HostLog};
use wasmnest_plugin_api::WasmHost;

use wasmnest_speech_core::{
    build_multipart, encode_base64, map_http_status, redact_secrets_in_text, AudioInput,
    MultipartAudio, SpeechError, SpeechSettings,
};

/// 远端结果
#[derive(Debug, Clone)]
pub struct RemoteOutcome {
    /// 全文
    pub text: String,
    /// 分段（camelCase JSON）
    pub segments: Vec<Value>,
    /// 语种
    pub language: Option<String>,
    /// 耗时
    pub elapsed_ms: u64,
}

/// 执行一次远端识别（同步；v1 不流式）
pub fn transcribe(
    settings: &SpeechSettings,
    audio: &AudioInput,
    language: Option<&str>,
    prompt: Option<&str>,
) -> Result<RemoteOutcome, SpeechError> {
    if !settings.remote.enabled {
        return Err(SpeechError::ProviderNotConfigured(
            "remote channel is disabled".to_string(),
        ));
    }
    let endpoint = settings.remote.endpoint.trim();
    if endpoint.is_empty() {
        return Err(SpeechError::ProviderNotConfigured(
            "remote endpoint is empty".to_string(),
        ));
    }
    let adapter = settings.remote.adapter.trim();
    if !(adapter.starts_with("openai") || adapter == "custom") {
        return Err(SpeechError::ProtocolMismatch(format!(
            "unsupported remote adapter: {adapter}"
        )));
    }
    let key = crate::settings::remote_key().ok_or_else(|| {
        SpeechError::ProviderNotConfigured("remote api key is not set".to_string())
    })?;
    let (bytes, filename, mime) = audio.to_remote_body()?;
    let multipart = build_multipart(
        &multipart_boundary()?,
        settings.remote.model.trim(),
        language,
        prompt,
        &MultipartAudio {
            filename: &filename,
            mime,
            bytes: &bytes,
        },
    )?;
    let started = std::time::Instant::now();

    let request = json!({
        "method": "POST",
        "url": endpoint,
        "headers": {
            "Authorization": format!("Bearer {key}"),
            "Content-Type": multipart.content_type,
        },
        "bodyBase64": encode_base64(&multipart.body),
    });
    let envelope = WasmHost
        .http_fetch(&request)
        .map_err(|err| {
            SpeechError::Network(format!(
                "remote request failed: {}",
                redact_secrets_in_text(&err.to_string())
            ))
        })?
        .ok_or_else(|| SpeechError::Network("remote request returned empty result".to_string()))?;
    let status = envelope
        .get("status")
        .and_then(|value| value.as_u64())
        .unwrap_or(0) as u16;
    let response_body = envelope
        .get("body")
        .and_then(|value| value.as_str())
        .unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(map_http_status(status, response_body.len()));
    }
    let parsed: Value = serde_json::from_str(response_body)
        .map_err(|err| SpeechError::ProtocolMismatch(format!("invalid JSON body: {err}")))?;
    let (text, segments) = parse_transcript(&parsed)?;
    let language = parsed
        .get("language")
        .and_then(|value| value.as_str())
        .map(str::to_string)
        .or_else(|| language.map(str::to_string));
    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    WasmHost.log_info(&format!(
        "speech remote transcription ok: status={status} bytes={} chars={} elapsed_ms={elapsed_ms}",
        bytes.len(),
        text.chars().count()
    ));
    Ok(RemoteOutcome {
        text,
        segments,
        language,
        elapsed_ms,
    })
}

fn multipart_boundary() -> Result<String, SpeechError> {
    let mut random = [0u8; 16];
    getrandom::fill(&mut random).map_err(|_| {
        SpeechError::Internal("multipart boundary randomness unavailable".to_string())
    })?;
    Ok(random.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn parse_transcript(parsed: &Value) -> Result<(String, Vec<Value>), SpeechError> {
    let segments = parsed
        .get("segments")
        .and_then(|value| value.as_array())
        .map(|segments| {
            segments
                .iter()
                .filter_map(|segment| {
                    let text = segment.get("text")?.as_str()?.trim().to_string();
                    if text.is_empty() {
                        return None;
                    }
                    let start_ms = segment
                        .get("startMs")
                        .and_then(|value| value.as_u64())
                        .or_else(|| {
                            segment
                                .get("start")
                                .and_then(|value| value.as_f64())
                                .map(|seconds| (seconds * 1000.0) as u64)
                        })
                        .unwrap_or(0);
                    let end_ms = segment
                        .get("endMs")
                        .and_then(|value| value.as_u64())
                        .or_else(|| {
                            segment
                                .get("end")
                                .and_then(|value| value.as_f64())
                                .map(|seconds| (seconds * 1000.0) as u64)
                        })
                        .unwrap_or(start_ms);
                    Some(json!({
                        "text": text,
                        "startMs": start_ms,
                        "endMs": end_ms,
                        "isFinal": true,
                    }))
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let text = parsed
        .get("text")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| {
            let joined = segments
                .iter()
                .filter_map(|segment| segment.get("text").and_then(|value| value.as_str()))
                .collect::<Vec<_>>()
                .join(" ");
            (!joined.trim().is_empty()).then_some(joined)
        })
        .ok_or_else(|| {
            SpeechError::ProtocolMismatch("response has neither text nor segments".to_string())
        })?;
    Ok((text, segments))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multipart_boundaries_are_unique_hex_values() {
        let first = multipart_boundary().unwrap();
        let second = multipart_boundary().unwrap();

        assert_eq!(first.len(), 32);
        assert!(first.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(first, second);
    }
}
