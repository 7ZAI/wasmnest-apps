//! 一次视觉识别调用：请求构造 → 宿主 `http_fetch` → 响应归一
//!
//! 凭据只在本模块的一次调用内存里出现，不进日志、不进记录。本地与远端共用这条
//! 链路，区别只在目标（provider / endpoint / model / key）。

use serde_json::Value;
use wasmnest_plugin_api::host::{HostHttp, HostLog};
use wasmnest_plugin_api::WasmHost;

use wasmnest_vision_core::{
    build_http_request, map_http_status, parse_response, redact_secrets_in_text, CallTarget,
    ImageInput, VisionError,
};

/// 一次调用的结果
#[derive(Debug, Clone)]
pub struct Outcome {
    /// 正文
    pub text: String,
    /// 实际模型（供应商回报优先）
    pub model: String,
    /// 耗时
    pub elapsed_ms: u64,
}

/// 执行一次识别（同步；图片只在本进程内存里）
pub fn recognize(
    target: &CallTarget<'_>,
    image: &ImageInput,
    prompt: &str,
) -> Result<Outcome, VisionError> {
    let request = build_http_request(target, image, prompt);
    let started = std::time::Instant::now();
    let envelope = WasmHost.http_fetch(&request).map_err(|err| {
        let message = redact_secrets_in_text(&err.to_string());
        if message.to_ascii_lowercase().contains("denied") {
            VisionError::EgressDenied(message)
        } else {
            VisionError::Network(format!("request failed: {message}"))
        }
    })?;
    let envelope = envelope.ok_or_else(|| {
        VisionError::Network("request returned an empty result".to_string())
    })?;
    let status = envelope
        .get("status")
        .and_then(Value::as_u64)
        .unwrap_or(0) as u16;
    let body = envelope
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(map_http_status(status, body.len()));
    }
    let outcome = parse_response(target.provider, body)?;
    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    WasmHost.log_info(&format!(
        "vision recognize ok: channel={} provider={} model={} image_bytes={} chars={} elapsed_ms={elapsed_ms}",
        if target.provider.is_some() { "remote" } else { "local" },
        target.provider.map(|provider| provider.as_str()).unwrap_or("ollama"),
        target.model,
        image.decoded_len(),
        outcome.text.chars().count(),
    ));
    Ok(Outcome {
        text: outcome.text,
        model: outcome.model.unwrap_or_else(|| target.model.to_string()),
        elapsed_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasmnest_vision_core::Provider;

    #[test]
    fn error_messages_do_not_leak_keys() {
        let text = redact_secrets_in_text(
            "authorization failed: Bearer sk-abcdefghijklmnopqrstuvwxyz",
        );
        assert!(!text.contains("abcdefghij"));
    }

    #[test]
    fn target_can_be_local_or_remote() {
        let local = CallTarget {
            provider: None,
            endpoint: "http://127.0.0.1:11434/api/chat",
            model: "qwen2.5vl:7b",
            api_key: None,
            max_tokens: 128,
        };
        assert!(local.provider.is_none());
        let remote = CallTarget {
            provider: Some(Provider::Qwen),
            endpoint: Provider::Qwen.default_endpoint(),
            model: Provider::Qwen.default_model(),
            api_key: Some("k"),
            max_tokens: 128,
        };
        assert_eq!(remote.provider, Some(Provider::Qwen));
    }
}
