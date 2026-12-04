//! 国内供应商预设与协议构造
//!
//! 服务不提供通用的「兼容模式」适配器：每家供应商有固定预设（端点 / 默认模型 /
//! 协议形状），用户在服务页只选供应商、按需覆盖端点与模型。预设按 2026-12 各家
//! 公开文档核对；文档变化时改这里，不动上层业务。
//!
//! 协议两类：
//! - [`Protocol::DashScope`]：阿里云百炼多模态原生接口（`input.messages` +
//!   `content[].image` / `.text`，结果在 `output.choices[].message.content`）；
//! - [`Protocol::ChatCompletions`]：智谱 / 火山方舟 / 腾讯混元的视觉对话接口
//!   （`messages[].content[]`，结果在 `choices[].message.content`）。
//!
//! 本地通道走 Ollama 原生 `/api/chat`（`images` 为裸 base64），不依赖任何兼容层。

use serde_json::{json, Value};

use crate::error::{Result, VisionError};
use crate::image::ImageInput;

/// 供应商
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Provider {
    /// 阿里云百炼 · 通义千问 VL
    Qwen,
    /// 智谱 · GLM 视觉
    Zhipu,
    /// 火山方舟 · 豆包视觉
    Doubao,
    /// 腾讯混元 · 视觉理解
    Hunyuan,
}

impl Default for Provider {
    fn default() -> Self {
        Self::Qwen
    }
}

impl Provider {
    /// 稳定标识（设置 / 记录 / 前端 i18n key）
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Qwen => "qwen",
            Self::Zhipu => "zhipu",
            Self::Doubao => "doubao",
            Self::Hunyuan => "hunyuan",
        }
    }

    /// 供应商显示名
    pub fn display_name(self) -> &'static str {
        match self {
            Self::Qwen => "阿里云百炼 · 通义千问 VL",
            Self::Zhipu => "智谱 · GLM 视觉",
            Self::Doubao => "火山方舟 · 豆包视觉",
            Self::Hunyuan => "腾讯混元 · 视觉理解",
        }
    }

    /// 默认端点
    pub fn default_endpoint(self) -> &'static str {
        match self {
            Self::Qwen => {
                "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"
            }
            Self::Zhipu => "https://open.bigmodel.cn/api/paas/v4/chat/completions",
            Self::Doubao => "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
            Self::Hunyuan => "https://tokenhub.tencentmaas.com/v1/chat/completions",
        }
    }

    /// 默认模型
    pub fn default_model(self) -> &'static str {
        match self {
            Self::Qwen => "qwen-vl-max-latest",
            Self::Zhipu => "glm-4.6v-flash",
            Self::Doubao => "doubao-seed-1-6-vision-250815",
            Self::Hunyuan => "hy-vision-2.0-instruct",
        }
    }

    /// 协议形状
    pub fn protocol(self) -> Protocol {
        match self {
            Self::Qwen => Protocol::DashScope,
            Self::Zhipu | Self::Doubao | Self::Hunyuan => Protocol::ChatCompletions,
        }
    }

    /// 解析用户输入；未知值显性报错（不静默回落成默认供应商）
    pub fn parse(value: &str) -> Result<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "qwen" | "dashscope" | "qwen-vl" => Ok(Self::Qwen),
            "zhipu" | "glm" | "glm-4v" => Ok(Self::Zhipu),
            "doubao" | "ark" | "volcengine" => Ok(Self::Doubao),
            "hunyuan" | "tencent" => Ok(Self::Hunyuan),
            other => Err(VisionError::InvalidSettings(format!(
                "unknown provider: {other:?}; expected qwen | zhipu | doubao | hunyuan"
            ))),
        }
    }

    /// 全部预设（前端可用同一份清单渲染选项）
    pub fn all() -> [Self; 4] {
        [Self::Qwen, Self::Zhipu, Self::Doubao, Self::Hunyuan]
    }
}

/// 请求 / 响应协议
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    /// 阿里云百炼多模态原生接口
    DashScope,
    /// 视觉对话接口
    ChatCompletions,
    /// 本地 Ollama 原生接口
    Ollama,
}

/// 一次调用的目标
#[derive(Debug, Clone)]
pub struct CallTarget<'a> {
    /// 供应商（本地通道为 None）
    pub provider: Option<Provider>,
    /// 实际端点（已按预设回落）
    pub endpoint: &'a str,
    /// 实际模型（已按预设回落）
    pub model: &'a str,
    /// 凭据（空 = 不带 Authorization）
    pub api_key: Option<&'a str>,
    /// 输出 token 上限
    pub max_tokens: u32,
}

/// 构造宿主 `http_fetch` 请求体。
///
/// 图片以 data URL 交给供应商（本地 Ollama 用裸 base64）；请求体是 UTF-8 JSON
/// 字符串——宿主只接受字符串 body，二进制上传不在本服务的输入形状内。
pub fn build_http_request(target: &CallTarget<'_>, image: &ImageInput, prompt: &str) -> Value {
    let protocol = match target.provider {
        Some(provider) => provider.protocol(),
        None => Protocol::Ollama,
    };
    let body = match protocol {
        Protocol::DashScope => json!({
            "model": target.model,
            "input": {
                "messages": [{
                    "role": "user",
                    "content": [
                        { "image": image.data_url() },
                        { "text": prompt },
                    ],
                }],
            },
            "parameters": {
                "result_format": "message",
                "max_tokens": target.max_tokens,
            },
        }),
        Protocol::ChatCompletions => json!({
            "model": target.model,
            "messages": [{
                "role": "user",
                "content": [
                    { "type": "image_url", "image_url": { "url": image.data_url() } },
                    { "type": "text", "text": prompt },
                ],
            }],
            "max_tokens": target.max_tokens,
            "stream": false,
        }),
        Protocol::Ollama => json!({
            "model": target.model,
            "messages": [{
                "role": "user",
                "content": prompt,
                "images": [image.data_base64()],
            }],
            "stream": false,
            "options": { "num_predict": target.max_tokens },
        }),
    };
    let mut headers = json!({ "Content-Type": "application/json" });
    if let Some(key) = target.api_key.map(str::trim).filter(|key| !key.is_empty()) {
        headers["Authorization"] = json!(format!("Bearer {key}"));
    }
    json!({
        "method": "POST",
        "url": target.endpoint,
        "headers": headers,
        "body": body.to_string(),
    })
}

/// 供应商返回的可读结果
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderOutcome {
    /// 正文
    pub text: String,
    /// 供应商回报的模型名（缺省用请求模型）
    pub model: Option<String>,
}

/// 解析成功响应体。
pub fn parse_response(provider: Option<Provider>, body: &str) -> Result<ProviderOutcome> {
    let parsed: Value = serde_json::from_str(body)
        .map_err(|err| VisionError::ProtocolMismatch(format!("invalid JSON body: {err}")))?;
    if let Some(error) = parsed.get("error") {
        return Err(provider_error_from_body(error));
    }
    let protocol = match provider {
        Some(provider) => provider.protocol(),
        None => Protocol::Ollama,
    };
    let (text, model) = match protocol {
        Protocol::DashScope => parse_dashscope(&parsed)?,
        Protocol::ChatCompletions => parse_chat_completions(&parsed)?,
        Protocol::Ollama => parse_ollama(&parsed)?,
    };
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err(VisionError::ProtocolMismatch(
            "provider returned an empty answer".to_string(),
        ));
    }
    Ok(ProviderOutcome { text, model })
}

fn parse_dashscope(parsed: &Value) -> Result<(String, Option<String>)> {
    if let Some(code) = parsed.get("code").and_then(Value::as_str) {
        let message = parsed
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("provider returned an error");
        return Err(map_provider_code(code, message));
    }
    let model = parsed
        .get("model")
        .and_then(Value::as_str)
        .map(str::to_string);
    if let Some(content) = parsed
        .pointer("/output/choices/0/message/content")
        .cloned()
    {
        return Ok((content_to_text(&content), model));
    }
    if let Some(text) = parsed.pointer("/output/text").and_then(Value::as_str) {
        return Ok((text.to_string(), model));
    }
    Err(VisionError::ProtocolMismatch(
        "DashScope response has no output.choices[0].message.content".to_string(),
    ))
}

fn parse_chat_completions(parsed: &Value) -> Result<(String, Option<String>)> {
    let content = parsed
        .pointer("/choices/0/message/content")
        .ok_or_else(|| {
            VisionError::ProtocolMismatch(
                "response has no choices[0].message.content".to_string(),
            )
        })?;
    let model = parsed
        .get("model")
        .and_then(Value::as_str)
        .map(str::to_string);
    Ok((content_to_text(content), model))
}

fn parse_ollama(parsed: &Value) -> Result<(String, Option<String>)> {
    if let Some(error) = parsed.get("error").and_then(Value::as_str) {
        return Err(VisionError::ProviderError(error.to_string()));
    }
    let content = parsed
        .pointer("/message/content")
        .ok_or_else(|| {
            VisionError::ProtocolMismatch("response has no message.content".to_string())
        })?;
    let model = parsed
        .get("model")
        .and_then(Value::as_str)
        .map(str::to_string);
    Ok((content_to_text(content), model))
}

/// 内容字段可能是字符串，也可能是 `[{ "type": "text", "text": "..." }]`
fn content_to_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(items) => items
            .iter()
            .filter_map(|item| {
                item.get("text")
                    .and_then(Value::as_str)
                    .or_else(|| item.get("content").and_then(Value::as_str))
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Object(map) => map
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        _ => String::new(),
    }
}

fn provider_error_from_body(error: &Value) -> VisionError {
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .or_else(|| error.as_str())
        .unwrap_or("provider returned an error");
    let code = error
        .get("code")
        .and_then(|value| {
            value
                .as_str()
                .map(str::to_string)
                .or_else(|| value.as_i64().map(|code| code.to_string()))
        })
        .unwrap_or_default();
    map_provider_code(&code, message)
}

/// 供应商业务码 → 稳定分类
pub fn map_provider_code(code: &str, message: &str) -> VisionError {
    let lower = format!("{code} {}", message).to_ascii_lowercase();
    if lower.contains("invalid_api_key")
        || lower.contains("invalid api key")
        || lower.contains("unauthorized")
        || lower.contains("authentication")
        || lower.contains("1000001")
        || lower.contains("1000002")
    {
        return VisionError::AuthFailed(message.to_string());
    }
    if lower.contains("rate") || lower.contains("quota") || lower.contains("limit") {
        return VisionError::RateLimited(message.to_string());
    }
    VisionError::ProviderError(format!("{code}: {message}"))
}

/// HTTP 状态码 → 稳定分类
pub fn map_http_status(status: u16, body_len: usize) -> VisionError {
    match status {
        401 | 403 => VisionError::AuthFailed(format!("provider returned HTTP {status}")),
        429 => VisionError::RateLimited("provider returned HTTP 429".to_string()),
        400..=499 => VisionError::ProviderError(format!(
            "provider rejected the request (HTTP {status}, {body_len} bytes)"
        )),
        _ => VisionError::ProviderError(format!(
            "provider failed (HTTP {status}, {body_len} bytes)"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image::ImageInput;

    fn image() -> ImageInput {
        ImageInput {
            data_base64: "aGVsbG8=".to_string(),
            mime: "image/png".to_string(),
        }
    }

    fn target(provider: Option<Provider>) -> CallTarget<'static> {
        let (endpoint, model) = match provider {
            Some(provider) => (provider.default_endpoint(), provider.default_model()),
            None => ("http://127.0.0.1:11434/api/chat", "qwen2.5vl:7b"),
        };
        CallTarget {
            provider,
            endpoint,
            model,
            api_key: Some("test-key"),
            max_tokens: 256,
        }
    }

    #[test]
    fn presets_are_stable_and_domestic() {
        assert_eq!(Provider::default(), Provider::Qwen);
        for provider in Provider::all() {
            assert!(!provider.default_endpoint().is_empty());
            assert!(!provider.default_model().is_empty());
            assert_eq!(Provider::parse(provider.as_str()).unwrap(), provider);
        }
    }

    #[test]
    fn unknown_provider_is_rejected() {
        assert_eq!(
            Provider::parse("openai").unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn dashscope_request_uses_native_shape() {
        let request = build_http_request(&target(Some(Provider::Qwen)), &image(), "描述");
        let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
        assert_eq!(body["model"], "qwen-vl-max-latest");
        assert_eq!(body["input"]["messages"][0]["content"][0]["image"], "data:image/png;base64,aGVsbG8=");
        assert_eq!(body["input"]["messages"][0]["content"][1]["text"], "描述");
        assert_eq!(request["headers"]["Authorization"], "Bearer test-key");
    }

    #[test]
    fn chat_completions_request_uses_content_blocks() {
        let request = build_http_request(&target(Some(Provider::Zhipu)), &image(), "描述");
        let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
        assert_eq!(body["messages"][0]["content"][1]["text"], "描述");
        assert_eq!(body["messages"][0]["content"][0]["type"], "image_url");
    }

    #[test]
    fn ollama_request_uses_raw_base64_images() {
        let request = build_http_request(&target(None), &image(), "描述");
        let body: Value = serde_json::from_str(request["body"].as_str().unwrap()).unwrap();
        assert_eq!(body["messages"][0]["images"][0], "aGVsbG8=");
        assert_eq!(request["headers"]["Authorization"], "Bearer test-key");
    }

    #[test]
    fn dashscope_response_content_array_is_joined() {
        let body = json!({
            "output": { "choices": [{ "message": { "content": [
                { "text": "第一段" }, { "text": "第二段" }
            ] } }] },
            "model": "qwen-vl-max-latest"
        })
        .to_string();
        let outcome = parse_response(Some(Provider::Qwen), &body).unwrap();
        assert_eq!(outcome.text, "第一段\n第二段");
        assert_eq!(outcome.model.as_deref(), Some("qwen-vl-max-latest"));
    }

    #[test]
    fn chat_completions_response_string_is_used() {
        let body = json!({
            "choices": [{ "message": { "content": "图中是一杯咖啡" } }]
        })
        .to_string();
        assert_eq!(
            parse_response(Some(Provider::Doubao), &body).unwrap().text,
            "图中是一杯咖啡"
        );
    }

    #[test]
    fn ollama_response_is_parsed() {
        let body = json!({ "message": { "content": "一只猫" }, "model": "qwen2.5vl:7b" }).to_string();
        let outcome = parse_response(None, &body).unwrap();
        assert_eq!(outcome.text, "一只猫");
        assert_eq!(outcome.model.as_deref(), Some("qwen2.5vl:7b"));
    }

    #[test]
    fn empty_answer_is_protocol_mismatch() {
        let body = json!({ "choices": [{ "message": { "content": "   " } }] }).to_string();
        assert_eq!(
            parse_response(Some(Provider::Zhipu), &body)
                .unwrap_err()
                .kind(),
            "protocol-mismatch"
        );
    }

    #[test]
    fn provider_error_body_is_classified() {
        let body = json!({
            "error": { "code": "invalid_api_key", "message": "bad key" }
        })
        .to_string();
        assert_eq!(
            parse_response(Some(Provider::Hunyuan), &body)
                .unwrap_err()
                .kind(),
            "auth-failed"
        );
    }

    #[test]
    fn http_status_is_classified() {
        assert_eq!(map_http_status(401, 0).kind(), "auth-failed");
        assert_eq!(map_http_status(429, 0).kind(), "rate-limited");
        assert_eq!(map_http_status(500, 0).kind(), "provider-error");
    }
}
