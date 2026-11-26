//! 移动端仅远端设置模型与就绪判定
//!
//! 移动宿主没有本地识别能力，设置面因此只有远端供应商一项；读取桌面形态的
//! 旧配置时忽略本地与讯飞字段，把供应商归一为 `openai-compatible`，新写入
//! 也只产生该值。凭据不进入本结构，由插件以密文单独持久化。

use serde::{Deserialize, Serialize};

use crate::error::{Result, SpeechError};

/// 移动端唯一供应商标识
pub const MOBILE_PROVIDER: &str = "openai-compatible";

/// 默认适配器
pub const ADAPTER_OPENAI_COMPATIBLE: &str = "openai-compatible";

/// 自定义适配器
pub const ADAPTER_CUSTOM: &str = "custom";

/// 上下文提示长度上限（字符）
pub const MAX_CONTEXT_PROMPT_CHARS: usize = 4096;

/// 语种默认值
pub const DEFAULT_LANGUAGE: &str = "auto";

/// 默认模型
pub const DEFAULT_MODEL: &str = "whisper-1";

/// 远端凭据状态（只表达存在性，不含明文）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CredentialState {
    /// 已写入且可解密
    Set,
    /// 未写入
    Unset,
    /// 已写入但无法解密（密钥丢失或密文损坏）
    Unreadable,
}

impl CredentialState {
    /// 线协议字符串
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Set => "set",
            Self::Unset => "unset",
            Self::Unreadable => "unreadable",
        }
    }
}

/// 移动端远端设置
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileRemoteSettings {
    /// 是否启用远端通道
    #[serde(default)]
    pub enabled: bool,
    /// 供应商；移动端只有 `openai-compatible`
    #[serde(default = "default_provider")]
    pub provider: String,
    /// 适配器：`openai-compatible` 或 `custom`
    #[serde(default = "default_adapter")]
    pub adapter: String,
    /// 识别端点
    #[serde(default)]
    pub endpoint: String,
    /// 模型名
    #[serde(default = "default_model")]
    pub model: String,
    /// 语种：`auto` 或 2-3 字母 ISO 代码
    #[serde(default = "default_language")]
    pub language: String,
    /// 透传给供应商的上下文提示
    #[serde(default)]
    pub context_prompt: String,
    /// 用户是否已确认允许明文 `http://`（仅回环 / 私有网段生效）
    #[serde(default)]
    pub allow_insecure: bool,
}

fn default_provider() -> String {
    MOBILE_PROVIDER.to_string()
}

fn default_adapter() -> String {
    ADAPTER_OPENAI_COMPATIBLE.to_string()
}

fn default_model() -> String {
    DEFAULT_MODEL.to_string()
}

fn default_language() -> String {
    DEFAULT_LANGUAGE.to_string()
}

impl Default for MobileRemoteSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: default_provider(),
            adapter: default_adapter(),
            endpoint: String::new(),
            model: default_model(),
            language: default_language(),
            context_prompt: String::new(),
            allow_insecure: false,
        }
    }
}

/// 移动端完整设置
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileSettings {
    /// 远端通道
    #[serde(default)]
    pub remote: MobileRemoteSettings,
}

impl MobileSettings {
    /// 把历史形态归一为仅远端语义
    ///
    /// 旧 blob 里的 `mode` / `local` / `xfyun` 字段被忽略；`provider` 无论
    /// 是 `openai`、`xfyun-*` 还是缺失，都归一为 `openai-compatible`。
    /// 不因未知字段报错，也不改写用户已保存的端点、模型与语种。
    pub fn normalize(mut self) -> Self {
        self.remote.provider = MOBILE_PROVIDER.to_string();
        self.remote.endpoint = self.remote.endpoint.trim().to_string();
        self.remote.model = self.remote.model.trim().to_string();
        self.remote.adapter = self.remote.adapter.trim().to_string();
        if self.remote.adapter.is_empty() {
            self.remote.adapter = default_adapter();
        }
        self.remote.language = self.remote.language.trim().to_ascii_lowercase();
        if self.remote.language.is_empty() {
            self.remote.language = default_language();
        }
        self.remote.context_prompt = self.remote.context_prompt.trim().to_string();
        self
    }
}

/// 远端设置补丁（字段缺省 = 不修改）
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileRemotePatch {
    /// 是否启用
    pub enabled: Option<bool>,
    /// 供应商（只接受 `openai-compatible`）
    pub provider: Option<String>,
    /// 适配器
    pub adapter: Option<String>,
    /// 端点
    pub endpoint: Option<String>,
    /// 模型
    pub model: Option<String>,
    /// 语种
    pub language: Option<String>,
    /// 上下文提示
    pub context_prompt: Option<String>,
}

/// 设置补丁（含一次性的凭据写入意图）
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileSettingsPatch {
    /// 远端设置
    pub remote: Option<MobileRemotePatch>,
    /// 明文端点的二次确认
    pub allow_insecure: Option<bool>,
    /// API Key 写入意图：缺省 = 不改；空串 = 删除；非空 = 覆盖
    pub api_key: Option<String>,
    /// 与 API Key 同一次调用携带的 nonce（hex）
    pub api_key_nonce: Option<String>,
}

impl MobileSettingsPatch {
    /// 合并到现有设置并做全量校验
    pub fn apply(&self, base: &MobileSettings) -> Result<MobileSettings> {
        let mut next = base.clone().normalize();
        if let Some(remote) = &self.remote {
            if let Some(enabled) = remote.enabled {
                next.remote.enabled = enabled;
            }
            if let Some(provider) = &remote.provider {
                let provider = provider.trim().to_ascii_lowercase();
                if provider != MOBILE_PROVIDER {
                    return Err(SpeechError::InvalidSettings(format!(
                        "mobile supports only the {MOBILE_PROVIDER} provider, got {provider:?}"
                    )));
                }
                next.remote.provider = MOBILE_PROVIDER.to_string();
            }
            if let Some(adapter) = &remote.adapter {
                next.remote.adapter = adapter.trim().to_string();
            }
            if let Some(endpoint) = &remote.endpoint {
                next.remote.endpoint = endpoint.trim().to_string();
            }
            if let Some(model) = &remote.model {
                next.remote.model = model.trim().to_string();
            }
            if let Some(language) = &remote.language {
                next.remote.language = normalize_language(language)?;
            }
            if let Some(prompt) = &remote.context_prompt {
                let prompt = prompt.trim();
                if prompt.chars().count() > MAX_CONTEXT_PROMPT_CHARS {
                    return Err(SpeechError::InvalidSettings(format!(
                        "context prompt must be at most {MAX_CONTEXT_PROMPT_CHARS} characters"
                    )));
                }
                next.remote.context_prompt = prompt.to_string();
            }
        }
        if let Some(allow_insecure) = self.allow_insecure {
            next.remote.allow_insecure = allow_insecure;
        }
        validate(&next)?;
        Ok(next)
    }

    /// API Key 写入意图（由插件负责加密持久化）
    pub fn api_key(&self) -> Option<&str> {
        self.api_key.as_deref()
    }

    /// 与 API Key 一起到达的 nonce（hex）
    pub fn api_key_nonce(&self) -> Option<&str> {
        self.api_key_nonce.as_deref()
    }
}

/// 校验设置
pub fn validate(settings: &MobileSettings) -> Result<()> {
    let remote = &settings.remote;
    if remote.provider != MOBILE_PROVIDER {
        return Err(SpeechError::InvalidSettings(format!(
            "mobile supports only the {MOBILE_PROVIDER} provider"
        )));
    }
    if remote.adapter != ADAPTER_OPENAI_COMPATIBLE && remote.adapter != ADAPTER_CUSTOM {
        return Err(SpeechError::InvalidSettings(format!(
            "adapter must be {ADAPTER_OPENAI_COMPATIBLE} or {ADAPTER_CUSTOM}, got {:?}",
            remote.adapter
        )));
    }
    normalize_language(&remote.language)?;
    if remote.context_prompt.chars().count() > MAX_CONTEXT_PROMPT_CHARS {
        return Err(SpeechError::InvalidSettings(format!(
            "context prompt must be at most {MAX_CONTEXT_PROMPT_CHARS} characters"
        )));
    }
    if remote.enabled {
        if remote.endpoint.trim().is_empty() {
            return Err(SpeechError::InvalidSettings(
                "remote endpoint must not be empty when the remote channel is enabled".to_string(),
            ));
        }
        if remote.model.trim().is_empty() {
            return Err(SpeechError::InvalidSettings(
                "remote model must not be empty".to_string(),
            ));
        }
    }
    if !remote.endpoint.trim().is_empty() {
        validate_endpoint(&remote.endpoint, remote.allow_insecure)?;
    }
    Ok(())
}

/// 语种归一：空 / auto → auto；其余必须是 2-3 个 ASCII 字母
pub fn normalize_language(language: &str) -> Result<String> {
    let language = language.trim().to_ascii_lowercase();
    if language.is_empty() || language == "auto" {
        return Ok("auto".to_string());
    }
    if !(2..=3).contains(&language.len()) || !language.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(SpeechError::InvalidSettings(format!(
            "language must be auto or a 2-3 letter ISO code, got {language:?}"
        )));
    }
    Ok(language)
}

/// 校验端点形态与协议裁决
///
/// 默认只接受 `https://`；`http://` 仅限回环与私有网段，且必须已由用户
/// 显式确认（`allow_insecure=true`）。
pub fn validate_endpoint(endpoint: &str, allow_insecure: bool) -> Result<()> {
    let endpoint = endpoint.trim();
    if endpoint.is_empty() {
        return Err(SpeechError::InvalidSettings(
            "remote endpoint must not be empty".to_string(),
        ));
    }
    if endpoint.chars().any(char::is_control) {
        return Err(SpeechError::InvalidSettings(
            "remote endpoint must not contain control characters".to_string(),
        ));
    }
    let (scheme, rest) = endpoint.split_once("://").ok_or_else(|| {
        SpeechError::InvalidSettings("remote endpoint must be an absolute http(s) URL".to_string())
    })?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(SpeechError::InvalidSettings(format!(
            "remote endpoint must use http:// or https://, got {scheme:?}"
        )));
    }
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty() {
        return Err(SpeechError::InvalidSettings(
            "remote endpoint host must not be empty".to_string(),
        ));
    }
    if authority.contains('@') {
        return Err(SpeechError::InvalidSettings(
            "remote endpoint must not contain user information".to_string(),
        ));
    }
    let host = endpoint_host(authority);
    if host.is_empty() {
        return Err(SpeechError::InvalidSettings(
            "remote endpoint host must not be empty".to_string(),
        ));
    }
    validate_port(authority, host)?;
    if scheme == "https" {
        return Ok(());
    }
    if !is_private_host(host) {
        return Err(SpeechError::InvalidSettings(
            "http endpoints are limited to loopback or private network hosts".to_string(),
        ));
    }
    if !allow_insecure {
        return Err(SpeechError::InvalidSettings(
            "http endpoint requires explicit insecure confirmation".to_string(),
        ));
    }
    Ok(())
}

fn endpoint_host(authority: &str) -> &str {
    if let Some(rest) = authority.strip_prefix('[') {
        return rest.split(']').next().unwrap_or_default();
    }
    authority.split(':').next().unwrap_or_default()
}

fn validate_port(authority: &str, host: &str) -> Result<()> {
    let Some(port) = authority.rsplit_once(':').map(|(_, port)| port) else {
        return Ok(());
    };
    if port.is_empty() || host.contains(':') && !authority.starts_with('[') {
        return Ok(());
    }
    if port.bytes().all(|b| b.is_ascii_digit()) {
        Ok(())
    } else {
        Err(SpeechError::InvalidSettings(format!(
            "remote endpoint port must be numeric, got {port:?}"
        )))
    }
}

fn is_private_host(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    if host == "::1" {
        return true;
    }
    let Some(octets) = parse_ipv4(host) else {
        return false;
    };
    octets[0] == 127
        || octets[0] == 10
        || (octets[0] == 172 && (16..=31).contains(&octets[1]))
        || (octets[0] == 192 && octets[1] == 168)
}

fn parse_ipv4(host: &str) -> Option<[u8; 4]> {
    let mut parts = host.split('.');
    let mut octets = [0u8; 4];
    for octet in &mut octets {
        let part = parts.next()?;
        if part.is_empty() || part.len() > 3 {
            return None;
        }
        *octet = part.parse::<u8>().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    Some(octets)
}

/// 就绪探测结果
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Readiness {
    /// 是否可以发起识别
    pub ready: bool,
    /// 缺失项（`ready=false` 时非空）
    pub reasons: Vec<String>,
    /// 当前供应商
    pub provider: String,
}

/// 依据设置与凭据状态计算就绪结论
pub fn probe_readiness(settings: &MobileSettings, credential: CredentialState) -> Readiness {
    let remote = &settings.remote;
    let mut reasons = Vec::new();
    if !remote.enabled {
        reasons.push("not-enabled".to_string());
    }
    if remote.endpoint.trim().is_empty() {
        reasons.push("no-endpoint".to_string());
    } else if validate_endpoint(&remote.endpoint, remote.allow_insecure).is_err() {
        reasons.push("invalid-endpoint".to_string());
    }
    if remote.model.trim().is_empty() {
        reasons.push("no-model".to_string());
    }
    match credential {
        CredentialState::Set => {}
        CredentialState::Unset => reasons.push("no-credential".to_string()),
        CredentialState::Unreadable => reasons.push("credential-unreadable".to_string()),
    }
    Readiness {
        ready: reasons.is_empty(),
        reasons,
        provider: MOBILE_PROVIDER.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn enabled_base() -> MobileSettings {
        MobileSettings {
            remote: MobileRemoteSettings {
                enabled: true,
                endpoint: "https://api.example.com/v1/audio/transcriptions".to_string(),
                model: "whisper-1".to_string(),
                ..MobileRemoteSettings::default()
            },
        }
    }

    #[test]
    fn defaults_are_remote_disabled_and_openai_compatible() {
        let settings = MobileSettings::default();
        assert!(!settings.remote.enabled);
        assert_eq!(settings.remote.provider, MOBILE_PROVIDER);
        assert_eq!(settings.remote.adapter, ADAPTER_OPENAI_COMPATIBLE);
        assert_eq!(settings.remote.model, DEFAULT_MODEL);
        assert_eq!(settings.remote.language, DEFAULT_LANGUAGE);
        assert!(!settings.remote.allow_insecure);
        let serialized = serde_json::to_value(&settings).unwrap();
        assert_eq!(serialized["remote"]["contextPrompt"], "");
    }

    #[test]
    fn patch_merges_without_touching_other_fields() {
        let base = enabled_base();
        let patch: MobileSettingsPatch = serde_json::from_value(json!({
            "remote": { "model": "whisper-large-v3", "language": "ZH" }
        }))
        .unwrap();
        let next = patch.apply(&base).unwrap();
        assert_eq!(next.remote.model, "whisper-large-v3");
        assert_eq!(next.remote.language, "zh");
        assert_eq!(next.remote.endpoint, base.remote.endpoint);
        assert!(next.remote.enabled);
    }

    #[test]
    fn enabling_without_endpoint_or_model_is_rejected() {
        let base = MobileSettings::default();
        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "enabled": true } })).unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let mut base = enabled_base();
        base.remote.endpoint.clear();
        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "enabled": true } })).unwrap();
        let err = patch.apply(&base).unwrap_err();
        assert_eq!(err.kind(), "invalid-settings");
    }

    #[test]
    fn provider_and_adapter_are_constrained() {
        let base = MobileSettings::default();
        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "provider": "xfyun-rtasr" } })).unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "adapter": "whisper" } })).unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: MobileSettingsPatch = serde_json::from_value(json!({
            "remote": { "provider": "openai-compatible", "adapter": "custom" }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap().remote.adapter, "custom");
    }

    #[test]
    fn desktop_blob_normalizes_to_mobile_remote_only() {
        let settings: MobileSettings = serde_json::from_value(json!({
            "mode": "local-only",
            "local": { "enabled": true, "modelId": "small", "language": "zh" },
            "remote": {
                "enabled": true,
                "provider": "openai",
                "endpoint": "https://api.example.com/v1/audio/transcriptions",
                "adapter": "openai-compatible",
                "model": "whisper-1",
                "xfyun": { "language": "zh" }
            }
        }))
        .unwrap();
        let normalized = settings.normalize();
        assert_eq!(normalized.remote.provider, MOBILE_PROVIDER);
        let serialized = serde_json::to_value(&normalized).unwrap();
        assert!(serialized.get("mode").is_none());
        assert!(serialized.get("local").is_none());
        assert!(serialized["remote"].get("xfyun").is_none());
        assert!(validate(&normalized).is_ok());
    }

    #[test]
    fn xfyun_blob_becomes_unsupported_but_readable() {
        let raw: MobileSettings = serde_json::from_value(json!({
            "remote": {
                "enabled": true,
                "provider": "xfyun-rtasr",
                "endpoint": "wss://rtasr.xfyun.cn/v1/ws",
                "model": "rtasr"
            }
        }))
        .unwrap();
        let settings = raw.normalize();
        assert_eq!(settings.remote.provider, MOBILE_PROVIDER);
        let readiness = probe_readiness(&settings, CredentialState::Set);
        assert!(!readiness.ready);
        assert!(readiness.reasons.contains(&"invalid-endpoint".to_string()));
    }

    #[test]
    fn language_and_prompt_are_validated() {
        let base = MobileSettings::default();
        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "language": "中文" } })).unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let long_prompt = "字".repeat(MAX_CONTEXT_PROMPT_CHARS + 1);
        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "contextPrompt": long_prompt } })).unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");
    }

    #[test]
    fn endpoint_requires_absolute_http_url() {
        assert!(validate_endpoint("api.example.com/v1", false).is_err());
        assert!(validate_endpoint("wss://api.example.com", false).is_err());
        assert!(validate_endpoint("https:///v1", false).is_err());
        assert!(validate_endpoint("https://user:pass@api.example.com", false).is_err());
        assert!(validate_endpoint("https://api.example.com/v1", false).is_ok());
    }

    #[test]
    fn http_is_limited_to_private_hosts_and_needs_confirmation() {
        for endpoint in [
            "http://localhost:8080/v1/audio/transcriptions",
            "http://127.0.0.1:8080/v1",
            "http://127.8.9.10/v1",
            "http://10.1.2.3/v1",
            "http://172.20.0.1/v1",
            "http://192.168.1.10/v1",
            "http://[::1]:8080/v1",
        ] {
            assert!(
                validate_endpoint(endpoint, false).is_err(),
                "{endpoint} 未经确认必须拒绝"
            );
            assert!(
                validate_endpoint(endpoint, true).is_ok(),
                "{endpoint} 确认后应允许"
            );
        }
        assert!(validate_endpoint("http://api.example.com/v1", true).is_err());
        assert!(validate_endpoint("http://8.8.8.8/v1", true).is_err());
        assert!(validate_endpoint("http://172.32.0.1/v1", true).is_err());
    }

    #[test]
    fn readiness_reports_each_missing_condition() {
        let settings = MobileSettings::default();
        let readiness = probe_readiness(&settings, CredentialState::Unset);
        assert!(!readiness.ready);
        for reason in ["not-enabled", "no-endpoint", "no-credential"] {
            assert!(
                readiness.reasons.contains(&reason.to_string()),
                "缺少 {reason}: {:?}",
                readiness.reasons
            );
        }

        let mut settings = enabled_base();
        settings.remote.endpoint = "wss://example.com".to_string();
        let readiness = probe_readiness(&settings, CredentialState::Unreadable);
        assert!(readiness.reasons.contains(&"invalid-endpoint".to_string()));
        assert!(readiness
            .reasons
            .contains(&"credential-unreadable".to_string()));

        let settings = enabled_base();
        let readiness = probe_readiness(&settings, CredentialState::Set);
        assert!(readiness.ready, "{:?}", readiness.reasons);
        assert_eq!(readiness.provider, MOBILE_PROVIDER);
    }

    #[test]
    fn api_key_and_nonce_are_write_intents_not_settings() {
        let patch: MobileSettingsPatch = serde_json::from_value(json!({
            "apiKey": "sk-test",
            "apiKeyNonce": "00"
        }))
        .unwrap();
        assert_eq!(patch.api_key(), Some("sk-test"));
        assert_eq!(patch.api_key_nonce(), Some("00"));
        let serialized = serde_json::to_value(MobileSettings::default()).unwrap();
        assert!(serialized.get("apiKey").is_none());
        assert!(serialized.get("apiKeyNonce").is_none());
    }
}
