//! 远端配置分享
//!
//! 桌面端把当前远端供应商配置编码成二维码载荷，移动端扫码导入。v2 载荷
//! 同时支持 OpenAI 兼容与讯飞实时语音转写；v1 载荷只含 OpenAI 兼容配置，
//! 解析侧继续兼容。API Key（讯飞为 APPID + APIKey）是分享的一部分，调用方
//! 必须在展示层做临时化与风险提示。

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::error::{Result, SpeechError};
use crate::mobile::{
    normalize_language, normalize_xfyun_language, validate_endpoint, ADAPTER_CUSTOM,
    ADAPTER_OPENAI_COMPATIBLE, MAX_CONTEXT_PROMPT_CHARS, MOBILE_PROVIDER, MOBILE_PROVIDER_XFYUN,
    XFYUN_DEFAULT_ENDPOINT, XFYUN_DEFAULT_MODEL,
};
use crate::settings::{Provider, SpeechSettings};

/// v1 分享链接前缀（历史版本，只含 OpenAI 兼容配置）
pub const SHARE_URI_PREFIX_V1: &str = "wasmnest://speech-remote/v1/";
/// v2 分享链接前缀（双供应商）
pub const SHARE_URI_PREFIX_V2: &str = "wasmnest://speech-remote/v2/";
/// 当前分享链接前缀
pub const SHARE_URI_PREFIX: &str = SHARE_URI_PREFIX_V2;

/// 当前载荷版本
pub const SHARE_VERSION: u32 = 2;

/// API Key 最小字符数
pub const API_KEY_MIN_CHARS: usize = 8;

/// API Key 最大字符数
pub const API_KEY_MAX_CHARS: usize = 512;

/// 讯飞 APPID 固定字符数
pub const XFYUN_APP_ID_CHARS: usize = 8;

/// 讯飞 APIKey 固定字符数
pub const XFYUN_API_KEY_CHARS: usize = 32;

/// 二维码载荷
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechRemoteShare {
    /// 载荷版本
    pub v: u32,
    /// 供应商：`openai-compatible` / `xfyun-rtasr`
    pub provider: String,
    /// 适配器（OpenAI 分支）
    #[serde(default)]
    pub adapter: String,
    /// 识别端点（讯飞为 `ws://`）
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
    /// 讯飞 APPID；OpenAI 分支为空
    #[serde(default)]
    pub app_id: String,
    /// 是否允许明文 http（仅回环 / 私有网段）
    #[serde(default)]
    pub allow_insecure: bool,
    /// 生成时刻（epoch ms，仅展示与排障，不参与校验）
    #[serde(default)]
    pub generated_at: u64,
}

/// 分享凭据（由插件从 secret-store 读出后传入）
#[derive(Debug, Clone, Copy, Default)]
pub struct ShareCredentials<'a> {
    /// OpenAI API Key 或讯飞 APIKey
    pub api_key: &'a str,
    /// 讯飞 APPID（OpenAI 分支为空）
    pub app_id: &'a str,
}

/// 分享命令输出（URI + 展示摘要）
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteShareView {
    /// 二维码原文
    pub uri: String,
    /// 供应商
    pub provider: String,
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

fn validate_xfyun_credential(
    app_id: &str,
    api_key: &str,
    required: bool,
) -> Result<(String, String)> {
    let app_id = app_id.trim();
    let api_key = api_key.trim();
    if !required && app_id.is_empty() && api_key.is_empty() {
        return Ok((String::new(), String::new()));
    }
    if app_id.is_empty() || api_key.is_empty() {
        return Err(SpeechError::ProviderNotConfigured(
            "xfyun appid and api key are both required".to_string(),
        ));
    }
    if app_id.chars().any(char::is_control) || api_key.chars().any(char::is_control) {
        return Err(SpeechError::InvalidSettings(
            "xfyun credentials must not contain control characters".to_string(),
        ));
    }
    let app_chars = app_id.chars().count();
    if app_chars != XFYUN_APP_ID_CHARS {
        return Err(SpeechError::InvalidSettings(format!(
            "xfyun appid must be {XFYUN_APP_ID_CHARS} characters, got {app_chars}"
        )));
    }
    let key_chars = api_key.chars().count();
    if key_chars != XFYUN_API_KEY_CHARS {
        return Err(SpeechError::InvalidSettings(format!(
            "xfyun api key must be {XFYUN_API_KEY_CHARS} characters, got {key_chars}"
        )));
    }
    Ok((app_id.to_string(), api_key.to_string()))
}

/// 桌面 `wss://` 配置转移动端可用的 `ws://` 端点
fn mobile_xfyun_endpoint(endpoint: &str) -> Result<String> {
    let endpoint = endpoint.trim();
    if endpoint.is_empty() {
        return Ok(XFYUN_DEFAULT_ENDPOINT.to_string());
    }
    if let Some(rest) = endpoint.strip_prefix("wss://") {
        return Ok(format!("ws://{rest}"));
    }
    if endpoint.starts_with("ws://") {
        return Ok(endpoint.to_string());
    }
    Err(SpeechError::InvalidSettings(
        "xfyun endpoint must be a ws:// or wss:// URL".to_string(),
    ))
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
/// `credentials` 由插件从 secret-store 读出后传入；缺少当前供应商所需凭据、
/// 端点或模型时显性失败，不生成半截配置。
pub fn create_remote_share(
    settings: &SpeechSettings,
    credentials: &ShareCredentials<'_>,
    generated_at: u64,
) -> Result<RemoteShareView> {
    let (provider, adapter, endpoint, model, language, api_key, app_id, insecure_http) =
        match settings.remote.provider {
            Provider::OpenAi => {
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
                let api_key = validate_api_key(credentials.api_key)?;
                let insecure_http = endpoint.to_ascii_lowercase().starts_with("http://");
                validate_endpoint(endpoint, insecure_http)?;
                (
                    MOBILE_PROVIDER,
                    adapter,
                    endpoint.to_string(),
                    model.to_string(),
                    language,
                    api_key,
                    String::new(),
                    insecure_http,
                )
            }
            Provider::XfyunRtasr => {
                let endpoint = mobile_xfyun_endpoint(&settings.remote.endpoint)?;
                crate::mobile::validate_xfyun_endpoint(&endpoint)?;
                let model = settings.remote.model.trim();
                let model = if model.is_empty() {
                    XFYUN_DEFAULT_MODEL
                } else {
                    model
                };
                let language = normalize_xfyun_language(&settings.remote.xfyun.language)?;
                let (app_id, api_key) =
                    validate_xfyun_credential(credentials.app_id, credentials.api_key, true)?;
                (
                    MOBILE_PROVIDER_XFYUN,
                    ADAPTER_OPENAI_COMPATIBLE.to_string(),
                    endpoint,
                    model.to_string(),
                    language,
                    api_key,
                    app_id,
                    false,
                )
            }
        };

    let payload = SpeechRemoteShare {
        v: SHARE_VERSION,
        provider: provider.to_string(),
        adapter,
        endpoint: endpoint.clone(),
        model: model.clone(),
        language: language.clone(),
        context_prompt: String::new(),
        api_key,
        app_id,
        allow_insecure: insecure_http,
        generated_at,
    };
    let uri = encode_payload(&payload)?;
    Ok(RemoteShareView {
        uri,
        provider: payload.provider,
        endpoint,
        model,
        language,
        insecure_http,
        generated_at,
    })
}

/// 解析并校验二维码原文。
pub fn parse_share_uri(uri: &str) -> Result<SpeechRemoteShare> {
    let raw = uri.trim();
    let (version, encoded) = if let Some(encoded) = raw.strip_prefix(SHARE_URI_PREFIX_V2) {
        (2, encoded)
    } else if let Some(encoded) = raw.strip_prefix(SHARE_URI_PREFIX_V1) {
        (1, encoded)
    } else {
        return Err(SpeechError::InvalidSettings(
            "share uri has an unknown prefix or version".to_string(),
        ));
    };
    let json = URL_SAFE_NO_PAD.decode(encoded).map_err(|error| {
        SpeechError::InvalidSettings(format!("share payload is not valid base64url: {error}"))
    })?;
    let payload: SpeechRemoteShare = serde_json::from_slice(&json).map_err(|error| {
        SpeechError::InvalidSettings(format!("share payload is unreadable: {error}"))
    })?;
    if payload.v != version {
        return Err(SpeechError::InvalidSettings(format!(
            "share payload version {} does not match uri version {version}",
            payload.v
        )));
    }
    validate_share(&payload)?;
    Ok(payload)
}

/// 校验已解析的分享载荷。
pub fn validate_share(payload: &SpeechRemoteShare) -> Result<()> {
    if payload.v != 1 && payload.v != SHARE_VERSION {
        return Err(SpeechError::InvalidSettings(format!(
            "share payload version {} is unsupported",
            payload.v
        )));
    }
    let provider = payload.provider.trim();
    if payload.v == 1 && provider != MOBILE_PROVIDER {
        return Err(SpeechError::InvalidSettings(format!(
            "v1 share payload provider must be {MOBILE_PROVIDER}, got {provider:?}"
        )));
    }
    match provider {
        MOBILE_PROVIDER => {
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
            if !payload.api_key.is_empty() {
                validate_api_key(&payload.api_key)?;
            }
            validate_endpoint(endpoint, payload.allow_insecure)?;
        }
        MOBILE_PROVIDER_XFYUN if payload.v >= 2 => {
            let endpoint = payload.endpoint.trim();
            crate::mobile::validate_xfyun_endpoint(endpoint)?;
            if payload.model.trim().is_empty() {
                return Err(SpeechError::InvalidSettings(
                    "share payload model must not be empty".to_string(),
                ));
            }
            normalize_xfyun_language(&payload.language)?;
            validate_xfyun_credential(&payload.app_id, &payload.api_key, false)?;
        }
        other => {
            return Err(SpeechError::InvalidSettings(format!(
                "share payload provider is unsupported: {other:?}"
            )))
        }
    }
    if payload.context_prompt.chars().count() > MAX_CONTEXT_PROMPT_CHARS {
        return Err(SpeechError::InvalidSettings(format!(
            "share payload context prompt must be at most {MAX_CONTEXT_PROMPT_CHARS} characters"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{LocalSettings, RemoteSettings, XfyunSettings};
    use serde_json::json;

    const KEY: &str = "sk-test-12345678";
    const XFYUN_APP_ID: &str = "appid123";
    const XFYUN_KEY: &str = "abcdefghijklmnopqrstuvwxyz012345";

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

    fn xfyun_settings() -> SpeechSettings {
        SpeechSettings {
            remote: RemoteSettings {
                enabled: true,
                provider: Provider::XfyunRtasr,
                endpoint: "wss://rtasr.xfyun.cn/v1/ws".to_string(),
                model: "rtasr".to_string(),
                xfyun: XfyunSettings {
                    language: "zh".to_string(),
                },
                ..RemoteSettings::default()
            },
            ..SpeechSettings::default()
        }
    }

    #[test]
    fn build_and_parse_openai_roundtrip() {
        let share = create_remote_share(
            &openai_settings(),
            &ShareCredentials {
                api_key: KEY,
                app_id: "",
            },
            1_700_000_000_000,
        )
        .unwrap();
        assert!(share.uri.starts_with(SHARE_URI_PREFIX));
        assert_eq!(share.provider, MOBILE_PROVIDER);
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
    fn build_and_parse_xfyun_roundtrip_downgrades_to_ws() {
        let share = create_remote_share(
            &xfyun_settings(),
            &ShareCredentials {
                api_key: XFYUN_KEY,
                app_id: XFYUN_APP_ID,
            },
            42,
        )
        .unwrap();
        assert_eq!(share.provider, MOBILE_PROVIDER_XFYUN);
        assert_eq!(share.endpoint, "ws://rtasr.xfyun.cn/v1/ws");
        assert_eq!(share.model, "rtasr");
        assert_eq!(share.language, "zh");

        let payload = parse_share_uri(&share.uri).unwrap();
        assert_eq!(payload.provider, MOBILE_PROVIDER_XFYUN);
        assert_eq!(payload.app_id, XFYUN_APP_ID);
        assert_eq!(payload.api_key, XFYUN_KEY);
    }

    #[test]
    fn xfyun_share_requires_both_credentials() {
        let error = create_remote_share(
            &xfyun_settings(),
            &ShareCredentials {
                api_key: XFYUN_KEY,
                app_id: "",
            },
            0,
        )
        .unwrap_err();
        assert_eq!(error.kind(), "provider-not-configured");
    }

    #[test]
    fn missing_endpoint_or_key_is_rejected() {
        let mut settings = openai_settings();
        settings.remote.endpoint.clear();
        assert_eq!(
            create_remote_share(&settings, &ShareCredentials::default(), 0)
                .unwrap_err()
                .kind(),
            "provider-not-configured"
        );

        let settings = openai_settings();
        assert_eq!(
            create_remote_share(&settings, &ShareCredentials::default(), 0)
                .unwrap_err()
                .kind(),
            "provider-not-configured"
        );
    }

    #[test]
    fn api_key_bounds_and_control_chars_are_enforced() {
        let settings = openai_settings();
        for key in ["short", &"k".repeat(API_KEY_MAX_CHARS + 1)] {
            assert_eq!(
                create_remote_share(
                    &settings,
                    &ShareCredentials {
                        api_key: key,
                        app_id: "",
                    },
                    0
                )
                .unwrap_err()
                .kind(),
                "invalid-settings"
            );
        }
        assert_eq!(
            create_remote_share(
                &settings,
                &ShareCredentials {
                    api_key: "sk-test-\u{0007}bad",
                    app_id: "",
                },
                0
            )
            .unwrap_err()
            .kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn private_http_endpoint_is_shared_with_confirmation_flag() {
        let mut settings = openai_settings();
        settings.remote.endpoint = "http://192.168.1.10:8080/v1/audio/transcriptions".to_string();
        let share = create_remote_share(
            &settings,
            &ShareCredentials {
                api_key: KEY,
                app_id: "",
            },
            0,
        )
        .unwrap();
        assert!(share.insecure_http);
        let payload = parse_share_uri(&share.uri).unwrap();
        assert!(payload.allow_insecure);
    }

    #[test]
    fn public_http_endpoint_is_rejected() {
        let mut settings = openai_settings();
        settings.remote.endpoint = "http://api.example.com/v1/audio/transcriptions".to_string();
        assert_eq!(
            create_remote_share(
                &settings,
                &ShareCredentials {
                    api_key: KEY,
                    app_id: "",
                },
                0
            )
            .unwrap_err()
            .kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn v1_share_still_parses_and_rejects_xfyun() {
        let v1 = json!({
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
        let encoded = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&v1).unwrap());
        let uri = format!("{SHARE_URI_PREFIX_V1}{encoded}");
        let payload = parse_share_uri(&uri).unwrap();
        assert_eq!(payload.v, 1);
        assert_eq!(payload.provider, MOBILE_PROVIDER);

        let mut bad = v1;
        bad["provider"] = json!(MOBILE_PROVIDER_XFYUN);
        let encoded = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&bad).unwrap());
        assert!(parse_share_uri(&format!("{SHARE_URI_PREFIX_V1}{encoded}")).is_err());
    }

    #[test]
    fn unknown_prefix_version_and_bad_payload_fail_closed() {
        for uri in [
            "https://example.com/config",
            "wasmnest://speech-remote/v3/abc",
            "wasmnest://speech-remote/v2/%%%",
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
            "v": 2,
            "provider": "openai-compatible",
            "adapter": "openai-compatible",
            "endpoint": "https://api.example.com/v1/audio/transcriptions",
            "model": "whisper-1",
            "language": "auto",
            "contextPrompt": "",
            "apiKey": "sk-test-12345678",
            "appId": "",
            "allowInsecure": false,
            "generatedAt": 0
        });
        let payload: SpeechRemoteShare = serde_json::from_value(base.clone()).unwrap();
        validate_share(&payload).unwrap();

        let mut wrong_provider = payload.clone();
        wrong_provider.provider = "some-other".to_string();
        assert_eq!(
            validate_share(&wrong_provider).unwrap_err().kind(),
            "invalid-settings"
        );

        let mut wrong_version = payload;
        wrong_version.v = 3;
        assert_eq!(
            validate_share(&wrong_version).unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn xfyun_payload_rejects_wss_and_bad_credentials() {
        let base = json!({
            "v": 2,
            "provider": "xfyun-rtasr",
            "adapter": "openai-compatible",
            "endpoint": "ws://rtasr.xfyun.cn/v1/ws",
            "model": "rtasr",
            "language": "auto",
            "contextPrompt": "",
            "apiKey": XFYUN_KEY,
            "appId": XFYUN_APP_ID,
            "allowInsecure": false,
            "generatedAt": 0
        });
        let payload: SpeechRemoteShare = serde_json::from_value(base.clone()).unwrap();
        validate_share(&payload).unwrap();

        let mut wss = payload.clone();
        wss.endpoint = "wss://rtasr.xfyun.cn/v1/ws".to_string();
        assert_eq!(validate_share(&wss).unwrap_err().kind(), "invalid-settings");

        let mut bad_app = payload;
        bad_app.app_id = "short".to_string();
        assert_eq!(
            validate_share(&bad_app).unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn payload_rejects_public_http_and_oversized_prompt() {
        let payload: SpeechRemoteShare = serde_json::from_value(json!({
            "v": 2,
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
            "v": 2,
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
