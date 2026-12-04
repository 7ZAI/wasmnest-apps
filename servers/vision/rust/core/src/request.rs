//! 互调请求解析：`recognize-submit` 的公开形状
//!
//! ```jsonc
//! {
//!   "image": { "mime": "image/png", "dataBase64": "..." },
//!   "prompt": "请描述这张图片",              // 可选，缺省用内置提示词
//!   "preference": { "mode": "auto" },        // 只能覆盖 mode
//!   "maxTokens": 1024,                       // 可选，覆盖设置
//!   "callerTag": "bedcode"                   // 排障用，不参与路由
//! }
//! ```

use serde::Deserialize;
use serde_json::Value;

use crate::error::{Result, VisionError};
use crate::image::ImageInput;
use crate::settings::{Mode, MAX_MAX_TOKENS, MIN_MAX_TOKENS};

/// 内置提示词：没有调用方提示时用它，保证「图像识别」不是空跑
pub const DEFAULT_PROMPT: &str = "请详细描述这张图片的内容；如果图中有文字，请完整提取。";

/// 提示词长度上限（字符）
pub const MAX_PROMPT_CHARS: usize = 4096;

/// 解析后的识别请求
#[derive(Debug, Clone)]
pub struct VisionInput {
    /// 图片
    pub image: ImageInput,
    /// 提示词（None = 内置默认）
    pub prompt: Option<String>,
    /// 覆盖设置里的 mode
    pub mode_override: Option<Mode>,
    /// 覆盖设置里的输出上限
    pub max_tokens: Option<u32>,
    /// 调用方自报标签（仅排障）
    pub caller_tag: Option<String>,
}

impl VisionInput {
    /// 实际提示词
    pub fn effective_prompt(&self) -> &str {
        self.prompt.as_deref().unwrap_or(DEFAULT_PROMPT)
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRequest {
    image: RawImage,
    prompt: Option<String>,
    preference: Option<Preference>,
    max_tokens: Option<u32>,
    caller_tag: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawImage {
    #[serde(default)]
    mime: String,
    data_base64: String,
}

#[derive(Debug, Deserialize)]
struct Preference {
    mode: Option<Mode>,
}

/// 解析并校验请求
pub fn parse_request(value: &Value) -> Result<VisionInput> {
    let raw: RawRequest = serde_json::from_value(value.clone())
        .map_err(|err| VisionError::ImageInvalid(format!("invalid request: {err}")))?;
    let image = ImageInput::normalize(&raw.image.data_base64, &raw.image.mime)?;
    let prompt = match raw.prompt {
        None => None,
        Some(prompt) => {
            let prompt = prompt.trim().to_string();
            if prompt.is_empty() {
                None
            } else if prompt.chars().count() > MAX_PROMPT_CHARS {
                return Err(VisionError::InvalidSettings(format!(
                    "prompt exceeds {MAX_PROMPT_CHARS} characters"
                )));
            } else {
                Some(prompt)
            }
        }
    };
    if let Some(max_tokens) = raw.max_tokens {
        if !(MIN_MAX_TOKENS..=MAX_MAX_TOKENS).contains(&max_tokens) {
            return Err(VisionError::InvalidSettings(format!(
                "maxTokens must be within {MIN_MAX_TOKENS}..={MAX_MAX_TOKENS}"
            )));
        }
    }
    Ok(VisionInput {
        image,
        prompt,
        mode_override: raw.preference.and_then(|preference| preference.mode),
        max_tokens: raw.max_tokens,
        caller_tag: raw
            .caller_tag
            .map(|tag| tag.trim().to_string())
            .filter(|tag| !tag.is_empty()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request() -> Value {
        json!({
            "image": { "mime": "image/png", "dataBase64": "aGVsbG8=" }
        })
    }

    #[test]
    fn minimal_request_uses_default_prompt() {
        let input = parse_request(&request()).unwrap();
        assert_eq!(input.effective_prompt(), DEFAULT_PROMPT);
        assert_eq!(input.image.decoded_len(), 5);
        assert!(input.mode_override.is_none());
    }

    #[test]
    fn prompt_is_trimmed_and_max_tokens_checked() {
        let mut value = request();
        value["prompt"] = json!("  描述  ");
        value["maxTokens"] = json!(256);
        let input = parse_request(&value).unwrap();
        assert_eq!(input.effective_prompt(), "描述");
        assert_eq!(input.max_tokens, Some(256));
    }

    #[test]
    fn oversized_prompt_is_rejected() {
        let mut value = request();
        value["prompt"] = json!("x".repeat(MAX_PROMPT_CHARS + 1));
        assert_eq!(
            parse_request(&value).unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn missing_image_is_rejected() {
        let value = json!({ "prompt": "描述" });
        assert_eq!(
            parse_request(&value).unwrap_err().kind(),
            "image-invalid"
        );
    }

    #[test]
    fn mode_override_is_parsed() {
        let mut value = request();
        value["preference"] = json!({ "mode": "remote-only" });
        assert_eq!(
            parse_request(&value).unwrap().mode_override,
            Some(Mode::RemoteOnly)
        );
    }

    #[test]
    fn caller_tag_is_trimmed_and_blank_is_none() {
        let mut value = request();
        value["callerTag"] = json!("  bedcode  ");
        assert_eq!(
            parse_request(&value).unwrap().caller_tag.as_deref(),
            Some("bedcode")
        );
        value["callerTag"] = json!("   ");
        assert!(parse_request(&value).unwrap().caller_tag.is_none());
    }
}
