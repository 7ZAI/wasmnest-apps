//! 远端配置分享
//!
//! 桌面端把「当前 OpenAI 兼容供应商」编码成二维码载荷，移动端扫码导入。
//! 载荷只包含移动端可消费的字段；本地识别与讯飞字段不参与分享。
//! API Key 是分享的一部分，调用方必须在展示层做临时化与风险提示。

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::error::{Result, SpeechError};
use crate::mobile::{
    normalize_language, validate_endpoint, ADAPTER_CUSTOM, ADAPTER_OPENAI_COMPATIBLE,
    MAX_CONTEXT_PROMPT_CHARS, MOBILE_PROVIDER,
};
use crate::settings::{Provider, SpeechSettings};

/// 分享链接前缀（版本号在路径里，载荷里另带 `v` 用于二次校验）
pub const SHARE_URI_PREFIX: &str = "wasmnest://speech-remote/v1/";

/// 载荷版本
pub const SHARE_VERSION: u32 = 1;

/// API Key 最小字符数
pub const API_KEY_MIN_CHARS: usize = 8;

/// API Key 最大字符数
pub const API_KEY_MAX_CHARS: usize = 512;

/// 二维码载荷
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechRemoteShare {
    /// 载荷版本
    pub v: u32,
    /// 移动端唯一供应商标识
    pub provider: String,
    /// 适配器
    pub adapter: String,
    /// 识别端点
    pub endpoint: String,
    /// 模型名
    pub model: String,
    /// 语种
    pub language: String,
    /// 透传上下文提示
    #[serde(default)]
    pub context_prompt: String,
    /// API Key；空串表示不包含
    #[serde(default)]
    pub api_key: String,
    /// 是否允许明文 http（仅回环 / 私有网段）
    #[serde(default)]
    pub allow_insecure: bool,
    /// 生成时刻（epoch ms，仅展示与排障，不参与校验）
    #[serde(default)]
    pub generated_at: u64,
}

/// 分享命令输出（URI + 展示摘要）
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteShareView {
    /// 二维码原文
    pub uri: String,
    /// 识别端点
    pub endpoint: String,
    /// 模型名
    pub model: String,
    /// 语种
    pub language: String,
    /// 是否为明文 http
    pub insecure_http: bool,
    /// 生成时刻
    pub generated_at: u64,
}

fn normalize_adapter(adapter: &str) -> Result<String> {
    let adapter = adapter.trim();
    if adapter.is_empty() {
        return Ok(ADAPTER_OPENAI_COMPATIBLE.to_string());
    }
    if adapter != ADAPTER_OPENAI_COMPATIBLE && adapter != ADAPTER_CUSTOM {
        return Err(SpeechError::InvalidSettings(format!(
            "adapter must be {ADAPTER_OPENAI_COMPATIBLE} or {ADAPTER_CUSTOM}, got {adapter:?}"
        )));
    }
    Ok(adapter.to_string())
}

fn validate_api_key(api_key: &str) -> Result<String> {
    let api_key = api_key.trim();
    if api_key.is_empty() {
        return Err(SpeechError::ProviderNotConfigured(
            "remote api key is not set".to_string(),
        ));
    }
    if api_key.chars().any(char::is_control) {
        return Err(SpeechError::InvalidSettings(
            "remote api key must not contain control characters".to_string(),
        ));
    }
    let chars = api_key.chars().count();
    if !(API_KEY_MIN_CHARS..=API_KEY_MAX_CHARS).contains(&chars) {
        return Err(SpeechError::InvalidSettings(format!(
            "remote api key must be {API_KEY_MIN_CHARS}-{API_KEY_MAX_CHARS} characters, got {chars}"
        )));
    }
    Ok(api_key.to_string())
}

fn encode_payload(payload: &SpeechRemoteShare) -> Result<String> {
    let json = serde_json::to_vec(payload)
        .map_err(|error| SpeechError::Internal(format!("serialize share: {error}")))?;
    Ok(format!(
        "{SHARE_URI_PREFIX}{}",
        URL_SAFE_NO_PAD.encode(json)
    ))
}

/// 构建分享载荷与二维码原文。
///
/// `api_key` 由插件从 secret-store 读出后传入；空值或超出移动端长度边界
/// 时显性失败，不生成缺少凭据的半截配置。
pub fn create_remote_share(
    settings: &SpeechSettings,
    api_key: &str,
    generated_at: u64,
) -> Result<RemoteShareView> {
    if settings.remote.provider != Provider::OpenAi {
        return Err(SpeechError::ProviderUnsupportedOnMobile(
            "share requires an OpenAI-compatible provider".to_string(),
        ));
    }
    let endpoint = settings.remote.endpoint.trim();
    if endpoint.is_empty() {
        return Err(SpeechError::ProviderNotConfigured(
            "remote endpoint is not set".to_string(),
        ));
    }
    let model = settings.remote.model.trim();
    if model.is_empty() {
        return Err(SpeechError::ProviderNotConfigured(
            "remote model is not set".to_string(),
        ));
    }
    let adapter = normalize_adapter(&settings.remote.adapter)?;
    let language = normalize_language(&settings.local.language)?;
    let api_key = validate_api_key(api_key)?;
    let insecure_http = endpoint.to_ascii_lowercase().starts_with("http://");
    validate_endpoint(endpoint, insecure_http)?;

    let payload = SpeechRemoteShare {
        v: SHARE_VERSION,
        provider: MOBILE_PROVIDER.to_string(),
        adapter,
        endpoint: endpoint.to_string(),
        model: model.to_string(),
        language,
        context_prompt: String::new(),
        api_key,
        allow_insecure: insecure_http,
        generated_at,
    };
    let uri = encode_payload(&payload)?;
    Ok(RemoteShareView {
        uri,
        endpoint: payload.endpoint,
        model: payload.model,
        language: payload.language,
        insecure_http,
        generated_at,
    })
}

/// 解析并校验二维码原文。
pub fn parse_share_uri(uri: &str) -> Result<SpeechRemoteShare> {
    let encoded = uri.trim().strip_prefix(SHARE_URI_PREFIX).ok_or_else(|| {
        SpeechError::InvalidSettings("share uri has an unknown prefix or version".to_string())
    })?;
    let json = URL_SAFE_NO_PAD.decode(encoded).map_err(|error| {
        SpeechError::InvalidSettings(format!("share payload is not valid base64url: {error}"))
    })?;
    let payload: SpeechRemoteShare = serde_json::from_slice(&json).map_err(|error| {
        SpeechError::InvalidSettings(format!("share payload is unreadable: {error}"))
    })?;
    validate_share(&payload)?;
    Ok(payload)
}

/// 校验已解析的分享载荷。
pub fn validate_share(payload: &SpeechRemoteShare) -> Result<()> {
    if payload.v != SHARE_VERSION {
        return Err(SpeechError::InvalidSettings(format!(
            "share payload version {} is unsupported",
            payload.v
        )));
    }
    if payload.provider != MOBILE_PROVIDER {
        return Err(SpeechError::InvalidSettings(format!(
            "share payload provider must be {MOBILE_PROVIDER}, got {:?}",
            payload.provider
        )));
    }
    normalize_adapter(&payload.adapter)?;
    let endpoint = payload.endpoint.trim();
    if endpoint.is_empty() {
        return Err(SpeechError::InvalidSettings(
            "share payload endpoint must not be empty".to_string(),
        ));
    }
    if payload.model.trim().is_empty() {
        return Err(SpeechError::InvalidSettings(
            "share payload model must not be empty".to_string(),
        ));
    }
    normalize_language(&payload.language)?;
    if payload.context_prompt.chars().count() > MAX_CONTEXT_PROMPT_CHARS {
        return Err(SpeechError::InvalidSettings(format!(
            "share payload context prompt must be at most {MAX_CONTEXT_PROMPT_CHARS} characters"
        )));
    }
    if !payload.api_key.is_empty() {
        validate_api_key(&payload.api_key)?;
    }
    validate_endpoint(endpoint, payload.allow_insecure)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{LocalSettings, RemoteSettings};
    use serde_json::json;

    const KEY: &str = "sk-test-12345678";

    fn openai_settings() -> SpeechSettings {
        SpeechSettings {
            local: LocalSettings {
                language: "zh".to_string(),
                ..LocalSettings::default()
            },
            remote: RemoteSettings {
                enabled: true,
                provider: Provider::OpenAi,
                endpoint: "https://api.example.com/v1/audio/transcriptions".to_string(),
                adapter: "openai-compatible".to_string(),
                model: "whisper-1".to_string(),
                ..RemoteSettings::default()
            },
            ..SpeechSettings::default()
        }
    }

    #[test]
    fn build_and_parse_roundtrip() {
        let share = create_remote_share(&openai_settings(), KEY, 1_700_000_000_000).unwrap();
        assert!(share.uri.starts_with(SHARE_URI_PREFIX));
        assert_eq!(
            share.endpoint,
            "https://api.example.com/v1/audio/transcriptions"
        );
        assert_eq!(share.model, "whisper-1");
        assert_eq!(share.language, "zh");
        assert!(!share.insecure_http);

        let payload = parse_share_uri(&share.uri).unwrap();
        assert_eq!(payload.v, SHARE_VERSION);
        assert_eq!(payload.provider, MOBILE_PROVIDER);
        assert_eq!(payload.endpoint, share.endpoint);
        assert_eq!(payload.api_key, KEY);
        assert_eq!(payload.generated_at, 1_700_000_000_000);
    }

    #[test]
    fn xfyun_provider_is_rejected() {
        let mut settings = openai_settings();
        settings.remote.provider = Provider::XfyunRtasr;
        let error = create_remote_share(&settings, KEY, 0).unwrap_err();
        assert_eq!(error.kind(), "provider-unsupported-on-mobile");
    }

    #[test]
    fn missing_endpoint_or_key_is_rejected() {
        let mut settings = openai_settings();
        settings.remote.endpoint.clear();
        assert_eq!(
            create_remote_share(&settings, KEY, 0).unwrap_err().kind(),
            "provider-not-configured"
        );

        let settings = openai_settings();
        assert_eq!(
            create_remote_share(&settings, "", 0).unwrap_err().kind(),
            "provider-not-configured"
        );
    }

    #[test]
    fn api_key_bounds_and_control_chars_are_enforced() {
        let settings = openai_settings();
        for key in ["short", &"k".repeat(API_KEY_MAX_CHARS + 1)] {
            assert_eq!(
                create_remote_share(&settings, key, 0).unwrap_err().kind(),
                "invalid-settings"
            );
        }
        assert_eq!(
            create_remote_share(&settings, "sk-test-\u{0007}bad", 0)
                .unwrap_err()
                .kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn private_http_endpoint_is_shared_with_confirmation_flag() {
        let mut settings = openai_settings();
        settings.remote.endpoint = "http://192.168.1.10:8080/v1/audio/transcriptions".to_string();
        let share = create_remote_share(&settings, KEY, 0).unwrap();
        assert!(share.insecure_http);
        let payload = parse_share_uri(&share.uri).unwrap();
        assert!(payload.allow_insecure);
    }

    #[test]
    fn public_http_endpoint_is_rejected() {
        let mut settings = openai_settings();
        settings.remote.endpoint = "http://api.example.com/v1/audio/transcriptions".to_string();
        assert_eq!(
            create_remote_share(&settings, KEY, 0).unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn unknown_prefix_version_and_bad_payload_fail_closed() {
        for uri in [
            "https://example.com/config",
            "wasmnest://speech-remote/v2/abc",
            "wasmnest://speech-remote/v1/%%%",
        ] {
            assert_eq!(
                parse_share_uri(uri).unwrap_err().kind(),
                "invalid-settings",
                "{uri}"
            );
        }
    }

    #[test]
    fn payload_validation_rejects_unsupported_provider_and_version() {
        let base = json!({
            "v": 1,
            "provider": "openai-compatible",
            "adapter": "openai-compatible",
            "endpoint": "https://api.example.com/v1/audio/transcriptions",
            "model": "whisper-1",
            "language": "auto",
            "contextPrompt": "",
            "apiKey": "sk-test-12345678",
            "allowInsecure": false,
            "generatedAt": 0
        });
        let payload: SpeechRemoteShare = serde_json::from_value(base.clone()).unwrap();
        validate_share(&payload).unwrap();

        let mut wrong_provider = payload.clone();
        wrong_provider.provider = "xfyun-rtasr".to_string();
        assert_eq!(
            validate_share(&wrong_provider).unwrap_err().kind(),
            "invalid-settings"
        );

        let mut wrong_version = payload;
        wrong_version.v = 2;
        assert_eq!(
            validate_share(&wrong_version).unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn payload_rejects_public_http_and_oversized_prompt() {
        let payload: SpeechRemoteShare = serde_json::from_value(json!({
            "v": 1,
            "provider": "openai-compatible",
            "adapter": "openai-compatible",
            "endpoint": "http://api.example.com/v1",
            "model": "whisper-1",
            "language": "auto",
            "contextPrompt": "",
            "apiKey": "",
            "allowInsecure": true,
            "generatedAt": 0
        }))
        .unwrap();
        assert_eq!(
            validate_share(&payload).unwrap_err().kind(),
            "invalid-settings"
        );

        let payload: SpeechRemoteShare = serde_json::from_value(json!({
            "v": 1,
            "provider": "openai-compatible",
            "adapter": "openai-compatible",
            "endpoint": "https://api.example.com/v1",
            "model": "whisper-1",
            "language": "auto",
            "contextPrompt": "字".repeat(MAX_CONTEXT_PROMPT_CHARS + 1),
            "apiKey": "",
            "allowInsecure": false,
            "generatedAt": 0
        }))
        .unwrap();
        assert_eq!(
            validate_share(&payload).unwrap_err().kind(),
            "invalid-settings"
        );
    }
}
