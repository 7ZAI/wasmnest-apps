//! 双端设置模型、补丁合并与校验
//!
//! 设置只存非敏感字段；凭据单独存（桌面 secret-store / 移动端密文 KV）。
//! 端点留空表示使用供应商预设，模型留空同理——预设真源在 [`crate::providers`]。

use serde::{Deserialize, Serialize};

use crate::error::{Result, VisionError};
use crate::providers::Provider;

/// 通道路由模式
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    /// 本地可用走本地，否则远端
    Auto,
    /// 只用本地
    LocalOnly,
    /// 只用远端
    RemoteOnly,
}

impl Default for Mode {
    fn default() -> Self {
        Self::Auto
    }
}

impl Mode {
    /// 线协议字符串
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::LocalOnly => "local-only",
            Self::RemoteOnly => "remote-only",
        }
    }
}

/// 本地通道默认端点（Ollama 原生接口）
pub const DEFAULT_LOCAL_ENDPOINT: &str = "http://127.0.0.1:11434/api/chat";
/// 本地通道默认模型
pub const DEFAULT_LOCAL_MODEL: &str = "qwen2.5vl:7b";
/// 输出 token 上限下限
pub const MIN_MAX_TOKENS: u32 = 32;
/// 输出 token 上限上限
pub const MAX_MAX_TOKENS: u32 = 8192;
/// 默认输出上限
pub const DEFAULT_MAX_TOKENS: u32 = 1024;

/// 本地通道设置
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSettings {
    /// 是否启用
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// 本地服务端点（空 = 预设）
    #[serde(default)]
    pub endpoint: String,
    /// 模型名（空 = 预设）
    #[serde(default)]
    pub model: String,
}

fn default_true() -> bool {
    true
}

impl Default for LocalSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            endpoint: String::new(),
            model: String::new(),
        }
    }
}

impl LocalSettings {
    /// 实际端点
    pub fn effective_endpoint(&self) -> &str {
        let endpoint = self.endpoint.trim();
        if endpoint.is_empty() {
            DEFAULT_LOCAL_ENDPOINT
        } else {
            endpoint
        }
    }

    /// 实际模型
    pub fn effective_model(&self) -> &str {
        let model = self.model.trim();
        if model.is_empty() {
            DEFAULT_LOCAL_MODEL
        } else {
            model
        }
    }
}

/// 远端供应商设置
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSettings {
    /// 是否启用
    #[serde(default)]
    pub enabled: bool,
    /// 供应商
    #[serde(default)]
    pub provider: Provider,
    /// 端点（空 = 预设）
    #[serde(default)]
    pub endpoint: String,
    /// 模型（空 = 预设）
    #[serde(default)]
    pub model: String,
    /// 输出 token 上限
    #[serde(default = "default_max_tokens")]
    pub max_tokens: u32,
}

fn default_max_tokens() -> u32 {
    DEFAULT_MAX_TOKENS
}

impl Default for RemoteSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: Provider::default(),
            endpoint: String::new(),
            model: String::new(),
            max_tokens: DEFAULT_MAX_TOKENS,
        }
    }
}

impl RemoteSettings {
    /// 实际端点
    pub fn effective_endpoint(&self) -> &str {
        let endpoint = self.endpoint.trim();
        if endpoint.is_empty() {
            self.provider.default_endpoint()
        } else {
            endpoint
        }
    }

    /// 实际模型
    pub fn effective_model(&self) -> &str {
        let model = self.model.trim();
        if model.is_empty() {
            self.provider.default_model()
        } else {
            model
        }
    }
}

/// 双端完整设置（桌面）
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VisionSettings {
    /// 路由模式
    #[serde(default)]
    pub mode: Mode,
    /// 本地通道
    #[serde(default)]
    pub local: LocalSettings,
    /// 远端通道
    #[serde(default)]
    pub remote: RemoteSettings,
}

impl VisionSettings {
    /// 基本校验：端点必须是 http(s)，token 上限在区间内
    pub fn validate(&self) -> Result<()> {
        validate_endpoint(self.local.effective_endpoint(), "local")?;
        validate_endpoint(self.remote.effective_endpoint(), "remote")?;
        validate_max_tokens(self.remote.max_tokens)?;
        if self.local.effective_model().trim().is_empty() {
            return Err(VisionError::InvalidSettings(
                "local model must not be empty".to_string(),
            ));
        }
        if self.remote.effective_model().trim().is_empty() {
            return Err(VisionError::InvalidSettings(
                "remote model must not be empty".to_string(),
            ));
        }
        Ok(())
    }
}

fn validate_endpoint(endpoint: &str, channel: &str) -> Result<()> {
    let endpoint = endpoint.trim();
    if !(endpoint.starts_with("http://") || endpoint.starts_with("https://")) {
        return Err(VisionError::InvalidSettings(format!(
            "{channel} endpoint must start with http:// or https://"
        )));
    }
    Ok(())
}

fn validate_max_tokens(value: u32) -> Result<()> {
    if !(MIN_MAX_TOKENS..=MAX_MAX_TOKENS).contains(&value) {
        return Err(VisionError::InvalidSettings(format!(
            "maxTokens must be within {MIN_MAX_TOKENS}..={MAX_MAX_TOKENS}, got {value}"
        )));
    }
    Ok(())
}

/// 本地设置补丁
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPatch {
    /// 是否启用
    pub enabled: Option<bool>,
    /// 端点
    pub endpoint: Option<String>,
    /// 模型
    pub model: Option<String>,
}

impl LocalPatch {
    fn apply(&self, base: &LocalSettings) -> LocalSettings {
        let mut next = base.clone();
        if let Some(enabled) = self.enabled {
            next.enabled = enabled;
        }
        if let Some(endpoint) = &self.endpoint {
            next.endpoint = endpoint.trim().to_string();
        }
        if let Some(model) = &self.model {
            next.model = model.trim().to_string();
        }
        next
    }
}

/// 远端设置补丁
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotePatch {
    /// 是否启用
    pub enabled: Option<bool>,
    /// 供应商（字符串，解析失败显性报错）
    pub provider: Option<String>,
    /// 端点
    pub endpoint: Option<String>,
    /// 模型
    pub model: Option<String>,
    /// 输出上限
    pub max_tokens: Option<u32>,
}

impl RemotePatch {
    fn apply(&self, base: &RemoteSettings) -> Result<RemoteSettings> {
        let mut next = base.clone();
        if let Some(enabled) = self.enabled {
            next.enabled = enabled;
        }
        if let Some(provider) = &self.provider {
            next.provider = Provider::parse(provider)?;
        }
        if let Some(endpoint) = &self.endpoint {
            next.endpoint = endpoint.trim().to_string();
        }
        if let Some(model) = &self.model {
            next.model = model.trim().to_string();
        }
        if let Some(max_tokens) = self.max_tokens {
            next.max_tokens = max_tokens;
        }
        Ok(next)
    }
}

/// 设置补丁
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    /// 路由模式
    pub mode: Option<Mode>,
    /// 本地补丁
    pub local: Option<LocalPatch>,
    /// 远端补丁
    pub remote: Option<RemotePatch>,
    /// 远端凭据：None 不改，空串删除
    pub api_key: Option<String>,
    /// 本地凭据：None 不改，空串删除
    pub local_api_key: Option<String>,
}

impl SettingsPatch {
    /// 合并并校验
    pub fn apply(&self, base: &VisionSettings) -> Result<VisionSettings> {
        let mut next = base.clone();
        if let Some(mode) = self.mode {
            next.mode = mode;
        }
        if let Some(local) = &self.local {
            next.local = local.apply(&base.local);
        }
        if let Some(remote) = &self.remote {
            next.remote = remote.apply(&base.remote)?;
        }
        next.validate()?;
        Ok(next)
    }

    /// 远端凭据补丁
    pub fn api_key(&self) -> Option<&str> {
        self.api_key.as_deref()
    }

    /// 本地凭据补丁
    pub fn local_api_key(&self) -> Option<&str> {
        self.local_api_key.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_local_ollama_and_qwen_remote() {
        let settings = VisionSettings::default();
        assert_eq!(settings.mode, Mode::Auto);
        assert_eq!(settings.local.effective_endpoint(), DEFAULT_LOCAL_ENDPOINT);
        assert_eq!(settings.local.effective_model(), DEFAULT_LOCAL_MODEL);
        assert_eq!(settings.remote.provider, Provider::Qwen);
        assert_eq!(
            settings.remote.effective_endpoint(),
            Provider::Qwen.default_endpoint()
        );
        settings.validate().unwrap();
    }

    #[test]
    fn patch_merges_and_keeps_untouched_fields() {
        let base = VisionSettings::default();
        let patch: SettingsPatch = serde_json::from_value(serde_json::json!({
            "mode": "remote-only",
            "remote": { "enabled": true, "provider": "zhipu" },
            "apiKey": "secret"
        }))
        .unwrap();
        let next = patch.apply(&base).unwrap();
        assert_eq!(next.mode, Mode::RemoteOnly);
        assert!(next.remote.enabled);
        assert_eq!(next.remote.provider, Provider::Zhipu);
        assert_eq!(next.remote.max_tokens, DEFAULT_MAX_TOKENS);
        assert_eq!(patch.api_key(), Some("secret"));
    }

    #[test]
    fn patch_rejects_unknown_provider() {
        let patch: SettingsPatch = serde_json::from_value(serde_json::json!({
            "remote": { "provider": "openai" }
        }))
        .unwrap();
        assert_eq!(
            patch
                .apply(&VisionSettings::default())
                .unwrap_err()
                .kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn patch_rejects_bad_endpoint() {
        let patch: SettingsPatch = serde_json::from_value(serde_json::json!({
            "local": { "endpoint": "127.0.0.1:11434" }
        }))
        .unwrap();
        assert_eq!(
            patch
                .apply(&VisionSettings::default())
                .unwrap_err()
                .kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn patch_rejects_out_of_range_tokens() {
        let patch: SettingsPatch = serde_json::from_value(serde_json::json!({
            "remote": { "maxTokens": 100000 }
        }))
        .unwrap();
        assert_eq!(
            patch
                .apply(&VisionSettings::default())
                .unwrap_err()
                .kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn empty_endpoint_falls_back_to_preset_on_provider_change() {
        let patch: SettingsPatch = serde_json::from_value(serde_json::json!({
            "remote": { "provider": "doubao", "endpoint": "" }
        }))
        .unwrap();
        let next = patch.apply(&VisionSettings::default()).unwrap();
        assert_eq!(
            next.remote.effective_endpoint(),
            Provider::Doubao.default_endpoint()
        );
        assert_eq!(
            next.remote.effective_model(),
            Provider::Doubao.default_model()
        );
    }

    #[test]
    fn mode_strings_are_kebab_case() {
        assert_eq!(Mode::Auto.as_str(), "auto");
        assert_eq!(Mode::LocalOnly.as_str(), "local-only");
        assert_eq!(Mode::RemoteOnly.as_str(), "remote-only");
    }
}
