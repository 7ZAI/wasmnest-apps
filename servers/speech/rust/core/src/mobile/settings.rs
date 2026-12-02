//! 移动端仅远端设置模型与就绪判定
//!
//! 移动宿主没有本地识别能力，设置面因此只有远端供应商；支持的供应商为讯飞
//! 实时语音转写（`ws://`，国内优先）与 OpenAI 兼容 HTTP 接口。读取桌面形态
//! 的旧配置时忽略本地字段并把旧供应商标识归一为移动端词汇。凭据不进入本
//! 结构，由插件以密文单独持久化。

use serde::{Deserialize, Serialize};

use crate::error::{Result, SpeechError};

/// OpenAI 兼容供应商
pub const MOBILE_PROVIDER: &str = "openai-compatible";

/// 讯飞实时语音转写供应商
pub const MOBILE_PROVIDER_XFYUN: &str = "xfyun-rtasr";

/// 默认供应商（国内供应商优先）
pub const DEFAULT_PROVIDER: &str = MOBILE_PROVIDER_XFYUN;

/// 讯飞 RTASR 默认端点（移动端 WS 只接受 ws://）
pub const XFYUN_DEFAULT_ENDPOINT: &str = "ws://rtasr.xfyun.cn/v1/ws";

/// 讯飞 RTASR 固定模型名
pub const XFYUN_DEFAULT_MODEL: &str = "rtasr";

/// 默认适配器
pub const ADAPTER_OPENAI_COMPATIBLE: &str = "openai-compatible";

/// 自定义适配器
pub const ADAPTER_CUSTOM: &str = "custom";

/// 上下文提示长度上限（字符）
pub const MAX_CONTEXT_PROMPT_CHARS: usize = 4096;

/// 语种默认值
pub const DEFAULT_LANGUAGE: &str = "auto";

/// OpenAI 兼容默认模型
pub const DEFAULT_MODEL: &str = "whisper-1";

/// 判断供应商是否受移动端支持
pub fn is_supported_provider(provider: &str) -> bool {
    matches!(
        normalize_provider(provider).as_str(),
        MOBILE_PROVIDER | MOBILE_PROVIDER_XFYUN
    )
}

/// 供应商归一：旧桌面标识与缺失值都映射到稳定移动端词汇
pub fn normalize_provider(provider: &str) -> String {
    match provider.trim().to_ascii_lowercase().as_str() {
        "" => DEFAULT_PROVIDER.to_string(),
        "openai" | "openai-compatible" | "custom" => MOBILE_PROVIDER.to_string(),
        "xfyun" | "xfyun-iat" | "xfyun-rtasr" => MOBILE_PROVIDER_XFYUN.to_string(),
        other => other.to_string(),
    }
}

/// 讯飞专属设置
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileXfyunSettings {
    /// `auto` / `zh` / `en`
    #[serde(default = "default_language")]
    pub language: String,
}

impl Default for MobileXfyunSettings {
    fn default() -> Self {
        Self {
            language: default_language(),
        }
    }
}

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
    /// 供应商：`xfyun-rtasr` 或 `openai-compatible`
    #[serde(default = "default_provider")]
    pub provider: String,
    /// 适配器：`openai-compatible` 或 `custom`（仅 OpenAI 分支）
    #[serde(default = "default_adapter")]
    pub adapter: String,
    /// 识别端点
    #[serde(default)]
    pub endpoint: String,
    /// 模型名（讯飞固定 `rtasr`）
    #[serde(default = "default_model")]
    pub model: String,
    /// 语种：`auto` 或 2-3 字母 ISO 代码（讯飞取 `xfyun.language`）
    #[serde(default = "default_language")]
    pub language: String,
    /// 透传给供应商的上下文提示
    #[serde(default)]
    pub context_prompt: String,
    /// 用户是否已确认允许明文 `http://`（仅回环 / 私有网段生效）
    #[serde(default)]
    pub allow_insecure: bool,
    /// 讯飞专属设置
    #[serde(default)]
    pub xfyun: MobileXfyunSettings,
}

fn default_provider() -> String {
    DEFAULT_PROVIDER.to_string()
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
            endpoint: XFYUN_DEFAULT_ENDPOINT.to_string(),
            model: XFYUN_DEFAULT_MODEL.to_string(),
            language: default_language(),
            context_prompt: String::new(),
            allow_insecure: false,
            xfyun: MobileXfyunSettings::default(),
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
    /// 旧 blob 里的 `mode` / `local` 字段被忽略；供应商标识按移动端词汇归一
    /// （`openai`→`openai-compatible`，`xfyun-*`→`xfyun-rtasr`，缺失→默认
    /// 国内供应商）。不因未知字段报错，也不改写用户已保存的端点、模型与语种。
    pub fn normalize(mut self) -> Self {
        let provider = normalize_provider(&self.remote.provider);
        self.remote.provider = provider.clone();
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
        self.remote.xfyun.language = self.remote.xfyun.language.trim().to_ascii_lowercase();
        if self.remote.xfyun.language.is_empty() {
            self.remote.xfyun.language = default_language();
        }
        if provider == MOBILE_PROVIDER_XFYUN {
            if self.remote.endpoint.is_empty() {
                self.remote.endpoint = XFYUN_DEFAULT_ENDPOINT.to_string();
            }
            if self.remote.model.is_empty() {
                self.remote.model = XFYUN_DEFAULT_MODEL.to_string();
            }
        }
        self
    }
}

/// 远端设置补丁（字段缺省 = 不修改）
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileRemotePatch {
    /// 是否启用
    pub enabled: Option<bool>,
    /// 供应商（`xfyun-rtasr` / `openai-compatible`）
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
    /// 讯飞专属设置
    pub xfyun: Option<MobileXfyunPatch>,
}

/// 讯飞设置补丁（字段缺省 = 不修改）
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileXfyunPatch {
    /// `auto` / `zh` / `en`
    pub language: Option<String>,
}

/// 设置补丁（含一次性的凭据写入意图）
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileSettingsPatch {
    /// 远端设置
    pub remote: Option<MobileRemotePatch>,
    /// 明文端点的二次确认
    pub allow_insecure: Option<bool>,
    /// OpenAI API Key 写入意图：缺省 = 不改；空串 = 删除；非空 = 覆盖
    pub api_key: Option<String>,
    /// 与 OpenAI API Key 同一次调用携带的 nonce（hex）
    pub api_key_nonce: Option<String>,
    /// 讯飞凭据写入意图
    pub xfyun: Option<MobileXfyunCredentialsPatch>,
}

/// 讯飞两项凭据的写入意图：缺省 = 不改；空串 = 删除；非空 = 覆盖
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileXfyunCredentialsPatch {
    /// APPID
    pub app_id: Option<String>,
    /// APIKey
    pub api_key: Option<String>,
    /// APPID 加密 nonce（hex）
    pub app_id_nonce: Option<String>,
    /// APIKey 加密 nonce（hex）
    pub api_key_nonce: Option<String>,
}

impl MobileXfyunCredentialsPatch {
    /// APPID 写入意图
    pub fn app_id(&self) -> Option<&str> {
        self.app_id.as_deref()
    }

    /// APIKey 写入意图
    pub fn api_key(&self) -> Option<&str> {
        self.api_key.as_deref()
    }

    /// APPID 加密 nonce
    pub fn app_id_nonce(&self) -> Option<&str> {
        self.app_id_nonce.as_deref()
    }

    /// APIKey 加密 nonce
    pub fn api_key_nonce(&self) -> Option<&str> {
        self.api_key_nonce.as_deref()
    }

    /// 是否有任一写入意图
    pub fn is_empty(&self) -> bool {
        self.app_id.is_none() && self.api_key.is_none()
    }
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
                let provider = normalize_provider(provider);
                if !is_supported_provider(&provider) {
                    return Err(SpeechError::InvalidSettings(format!(
                        "mobile supports only {MOBILE_PROVIDER_XFYUN} or {MOBILE_PROVIDER}, got {provider:?}"
                    )));
                }
                next.remote.provider = provider;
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
            if let Some(xfyun) = &remote.xfyun {
                if let Some(language) = &xfyun.language {
                    next.remote.xfyun.language = normalize_xfyun_language(language)?;
                }
            }
        }
        if next.remote.provider == MOBILE_PROVIDER_XFYUN {
            if next.remote.endpoint.is_empty() {
                next.remote.endpoint = XFYUN_DEFAULT_ENDPOINT.to_string();
            }
            if next.remote.model.is_empty() {
                next.remote.model = XFYUN_DEFAULT_MODEL.to_string();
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

    /// 讯飞凭据写入意图
    pub fn xfyun_credentials(&self) -> Option<&MobileXfyunCredentialsPatch> {
        self.xfyun.as_ref().filter(|patch| !patch.is_empty())
    }
}

/// 校验设置
pub fn validate(settings: &MobileSettings) -> Result<()> {
    let remote = &settings.remote;
    if !is_supported_provider(&remote.provider) {
        return Err(SpeechError::InvalidSettings(format!(
            "mobile supports only {MOBILE_PROVIDER_XFYUN} or {MOBILE_PROVIDER}, got {:?}",
            remote.provider
        )));
    }
    if remote.adapter != ADAPTER_OPENAI_COMPATIBLE && remote.adapter != ADAPTER_CUSTOM {
        return Err(SpeechError::InvalidSettings(format!(
            "adapter must be {ADAPTER_OPENAI_COMPATIBLE} or {ADAPTER_CUSTOM}, got {:?}",
            remote.adapter
        )));
    }
    normalize_language(&remote.language)?;
    normalize_xfyun_language(&remote.xfyun.language)?;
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
    if remote.provider == MOBILE_PROVIDER_XFYUN {
        if !remote.endpoint.trim().is_empty() {
            validate_xfyun_endpoint(&remote.endpoint)?;
        }
    } else if !remote.endpoint.trim().is_empty() {
        validate_endpoint(&remote.endpoint, remote.allow_insecure)?;
    }
    Ok(())
}

/// 讯飞端点校验：移动端 WS 客户端只支持 `ws://`
pub fn validate_xfyun_endpoint(endpoint: &str) -> Result<()> {
    let endpoint = endpoint.trim();
    if endpoint.is_empty() {
        return Err(SpeechError::InvalidSettings(
            "xfyun endpoint must not be empty".to_string(),
        ));
    }
    if endpoint.chars().any(char::is_control) {
        return Err(SpeechError::InvalidSettings(
            "xfyun endpoint must not contain control characters".to_string(),
        ));
    }
    let rest = endpoint.strip_prefix("ws://").ok_or_else(|| {
        SpeechError::InvalidSettings("xfyun endpoint must use ws:// on mobile".to_string())
    })?;
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty() {
        return Err(SpeechError::InvalidSettings(
            "xfyun endpoint host must not be empty".to_string(),
        ));
    }
    if authority.contains('@') {
        return Err(SpeechError::InvalidSettings(
            "xfyun endpoint must not contain user information".to_string(),
        ));
    }
    Ok(())
}

/// 讯飞语种归一：空 / auto → auto；zh / en 保留
pub fn normalize_xfyun_language(language: &str) -> Result<String> {
    match language.trim().to_ascii_lowercase().as_str() {
        "" | "auto" => Ok("auto".to_string()),
        "zh" => Ok("zh".to_string()),
        "en" => Ok("en".to_string()),
        other => Err(SpeechError::InvalidSettings(format!(
            "xfyun language must be auto, zh or en, got {other:?}"
        ))),
    }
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
    } else {
        let endpoint_ok = if remote.provider == MOBILE_PROVIDER_XFYUN {
            validate_xfyun_endpoint(&remote.endpoint).is_ok()
        } else {
            validate_endpoint(&remote.endpoint, remote.allow_insecure).is_ok()
        };
        if !endpoint_ok {
            reasons.push("invalid-endpoint".to_string());
        }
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
        provider: remote.provider.clone(),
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
                provider: MOBILE_PROVIDER.to_string(),
                endpoint: "https://api.example.com/v1/audio/transcriptions".to_string(),
                model: "whisper-1".to_string(),
                ..MobileRemoteSettings::default()
            },
        }
    }

    fn enabled_xfyun_base() -> MobileSettings {
        MobileSettings {
            remote: MobileRemoteSettings {
                enabled: true,
                provider: MOBILE_PROVIDER_XFYUN.to_string(),
                endpoint: XFYUN_DEFAULT_ENDPOINT.to_string(),
                model: XFYUN_DEFAULT_MODEL.to_string(),
                ..MobileRemoteSettings::default()
            },
        }
    }

    #[test]
    fn defaults_are_remote_disabled_and_xfyun_first() {
        let settings = MobileSettings::default();
        assert!(!settings.remote.enabled);
        assert_eq!(settings.remote.provider, MOBILE_PROVIDER_XFYUN);
        assert_eq!(settings.remote.adapter, ADAPTER_OPENAI_COMPATIBLE);
        assert_eq!(settings.remote.endpoint, XFYUN_DEFAULT_ENDPOINT);
        assert_eq!(settings.remote.model, XFYUN_DEFAULT_MODEL);
        assert_eq!(settings.remote.language, DEFAULT_LANGUAGE);
        assert_eq!(settings.remote.xfyun.language, DEFAULT_LANGUAGE);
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
        let mut base = enabled_base();
        base.remote.endpoint.clear();
        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "enabled": true } })).unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let mut base = enabled_base();
        base.remote.model.clear();
        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "enabled": true } })).unwrap();
        let err = patch.apply(&base).unwrap_err();
        assert_eq!(err.kind(), "invalid-settings");
    }

    #[test]
    fn provider_and_adapter_are_constrained() {
        let base = MobileSettings::default();
        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "provider": "whisper" } })).unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: MobileSettingsPatch =
            serde_json::from_value(json!({ "remote": { "adapter": "whisper" } })).unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: MobileSettingsPatch = serde_json::from_value(json!({
            "remote": {
                "provider": "openai-compatible",
                "adapter": "custom",
                "endpoint": "https://api.example.com/v1/audio/transcriptions",
                "model": "whisper-1"
            }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap().remote.adapter, "custom");
    }

    #[test]
    fn xfyun_provider_accepts_ws_and_rejects_wss() {
        let base = MobileSettings::default();
        let patch: MobileSettingsPatch = serde_json::from_value(json!({
            "remote": { "enabled": true, "provider": "xfyun-rtasr" }
        }))
        .unwrap();
        let next = patch.apply(&base).unwrap();
        assert_eq!(next.remote.provider, MOBILE_PROVIDER_XFYUN);
        assert_eq!(next.remote.endpoint, XFYUN_DEFAULT_ENDPOINT);

        let patch: MobileSettingsPatch = serde_json::from_value(json!({
            "remote": { "endpoint": "wss://rtasr.xfyun.cn/v1/ws" }
        }))
        .unwrap();
        assert_eq!(patch.apply(&next).unwrap_err().kind(), "invalid-settings");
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
        assert_eq!(serialized["remote"]["xfyun"]["language"], "zh");
        assert!(validate(&normalized).is_ok());
    }

    #[test]
    fn xfyun_blob_keeps_provider_and_flags_wss_endpoint() {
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
        assert_eq!(settings.remote.provider, MOBILE_PROVIDER_XFYUN);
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
        let mut settings = MobileSettings::default();
        settings.remote.endpoint.clear();
        settings.remote.model.clear();
        let readiness = probe_readiness(&settings, CredentialState::Unset);
        assert!(!readiness.ready);
        for reason in ["not-enabled", "no-endpoint", "no-model", "no-credential"] {
            assert!(
                readiness.reasons.contains(&reason.to_string()),
                "缺少 {reason}: {:?}",
                readiness.reasons
            );
        }

        let mut settings = enabled_base();
        settings.remote.endpoint = "ws://example.com".to_string();
        let readiness = probe_readiness(&settings, CredentialState::Unreadable);
        assert!(readiness.reasons.contains(&"invalid-endpoint".to_string()));
        assert!(readiness
            .reasons
            .contains(&"credential-unreadable".to_string()));

        let settings = enabled_base();
        let readiness = probe_readiness(&settings, CredentialState::Set);
        assert!(readiness.ready, "{:?}", readiness.reasons);
        assert_eq!(readiness.provider, MOBILE_PROVIDER);

        let settings = enabled_xfyun_base();
        let readiness = probe_readiness(&settings, CredentialState::Set);
        assert!(readiness.ready, "{:?}", readiness.reasons);
        assert_eq!(readiness.provider, MOBILE_PROVIDER_XFYUN);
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
