//! 服务设置：远端供应商（OpenAI 兼容与讯飞实时语音转写）
//!
//! 桌面端已取消本机识别，设置面只保留远端通道；旧 blob 里的 `mode` / `local`
//! 字段按未知字段忽略，读入后不再写回。设置只存非敏感字段；远端凭据由插件走
//! 宿主 secret-store，绝不进本结构。

use serde::{Deserialize, Serialize};

use crate::error::{Result, SpeechError};

/// 远端供应商
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Provider {
    /// OpenAI 兼容的 multipart 接口
    #[serde(rename = "openai")]
    OpenAi,
    /// 讯飞实时语音转写（流式 WebSocket）；旧 blob 中的 `xfyun-iat` 经别名按此生效
    ///
    /// 作为默认值体现国内供应商优先。
    #[serde(rename = "xfyun-rtasr", alias = "xfyun-iat")]
    #[default]
    XfyunRtasr,
}

impl Provider {
    /// 线协议字符串
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OpenAi => "openai",
            Self::XfyunRtasr => "xfyun-rtasr",
        }
    }
}

/// 讯飞实时语音转写设置
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XfyunSettings {
    /// `auto` / `zh` / `en`
    #[serde(default = "default_language")]
    pub language: String,
}

impl Default for XfyunSettings {
    fn default() -> Self {
        Self {
            language: default_language(),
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
    /// 供应商选择；旧 blob 缺省按 OpenAI 兼容处理，新建设置取讯飞
    #[serde(default = "default_legacy_provider")]
    pub provider: Provider,
    /// 识别端点
    #[serde(default)]
    pub endpoint: String,
    /// 适配器（仅 OpenAI 分支参与判定）
    #[serde(default = "default_adapter")]
    pub adapter: String,
    /// 模型名（讯飞固定为 `rtasr`）
    #[serde(default = "default_remote_model")]
    pub model: String,
    /// OpenAI 兼容通道的语种：`auto` / 2-3 字母 ISO 码
    ///
    /// 讯飞通道使用 [`XfyunSettings::language`]；两字段分开是因为讯飞只接受
    /// `auto` / `zh` / `en`，而 OpenAI 兼容供应商可以接受更宽的语种代码。
    #[serde(default = "default_language")]
    pub language: String,
    /// 讯飞专属设置
    #[serde(default)]
    pub xfyun: XfyunSettings,
}

fn default_legacy_provider() -> Provider {
    Provider::OpenAi
}

fn default_adapter() -> String {
    "openai-compatible".to_string()
}

fn default_remote_model() -> String {
    "whisper-1".to_string()
}

fn default_language() -> String {
    "auto".to_string()
}

impl Default for RemoteSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: Provider::default(),
            endpoint: "wss://rtasr.xfyun.cn/v1/ws".to_string(),
            adapter: default_adapter(),
            model: "rtasr".to_string(),
            language: default_language(),
            xfyun: XfyunSettings::default(),
        }
    }
}

/// 完整设置
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechSettings {
    /// 远端通道
    #[serde(default)]
    pub remote: RemoteSettings,
}

/// 讯飞设置补丁（字段缺省 = 不修改）
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XfyunPatch {
    pub language: Option<String>,
}

/// 远端设置补丁（字段缺省 = 不修改）
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotePatch {
    pub enabled: Option<bool>,
    pub provider: Option<Provider>,
    pub endpoint: Option<String>,
    pub adapter: Option<String>,
    pub model: Option<String>,
    pub language: Option<String>,
    pub xfyun: Option<XfyunPatch>,
}

/// 讯飞凭据补丁：缺省 = 不改；空串 = 删除；非空 = trim 后覆盖
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XfyunCredentialsPatch {
    pub app_id: Option<String>,
    pub api_key: Option<String>,
}

impl XfyunCredentialsPatch {
    /// APPID 写入意图
    pub fn app_id(&self) -> Option<&str> {
        self.app_id.as_deref()
    }

    /// APIKey 写入意图
    pub fn api_key(&self) -> Option<&str> {
        self.api_key.as_deref()
    }

    /// 校验非空的 APPID（8 位）/ APIKey（32 位）长度；空串代表删除，不校验
    pub fn validate(&self) -> Result<()> {
        validate_key("xfyun APPID", self.app_id.as_deref(), 8)?;
        validate_key("xfyun APIKey", self.api_key.as_deref(), 32)?;
        Ok(())
    }
}

fn validate_key(name: &str, value: Option<&str>, length: usize) -> Result<()> {
    let Some(value) = value else {
        return Ok(());
    };
    if value.is_empty() {
        return Ok(());
    }
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(SpeechError::InvalidSettings(format!(
            "{name} must not be whitespace"
        )));
    }
    let actual = trimmed.chars().count();
    if actual != length {
        return Err(SpeechError::InvalidSettings(format!(
            "{name} must be {length} characters after trimming, got {actual}"
        )));
    }
    Ok(())
}

/// 设置补丁（含一次性的凭据写入；凭据不落设置 blob）
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub remote: Option<RemotePatch>,
    /// OpenAI Key：缺省 = 不改；空串 = 删除；非空 = 覆盖
    pub api_key: Option<String>,
    /// 讯飞两凭据：两项互相独立
    pub xfyun: Option<XfyunCredentialsPatch>,
}

impl SettingsPatch {
    /// 合并到现有设置并校验
    pub fn apply(&self, base: &SpeechSettings) -> Result<SpeechSettings> {
        if let Some(xfyun) = &self.xfyun {
            xfyun.validate()?;
        }
        let mut next = base.clone();
        if let Some(remote) = &self.remote {
            if let Some(enabled) = remote.enabled {
                next.remote.enabled = enabled;
            }
            if let Some(provider) = remote.provider {
                next.remote.provider = provider;
            }
            if let Some(endpoint) = &remote.endpoint {
                next.remote.endpoint = endpoint.trim().to_string();
            }
            if let Some(adapter) = &remote.adapter {
                next.remote.adapter = adapter.trim().to_string();
            }
            if let Some(model) = &remote.model {
                next.remote.model = model.trim().to_string();
            }
            if let Some(language) = &remote.language {
                next.remote.language = normalize_language(language)?;
            }
            if let Some(xfyun) = &remote.xfyun {
                if let Some(language) = &xfyun.language {
                    next.remote.xfyun.language = normalize_xfyun_language(language)?;
                }
            }
        }
        // 旧 blob 可能留着未归一的语言值（如 " ZH " 或空串）。合并后统一写回
        // 规范形态再校验，避免非规范值原样持久化、到握手阶段才失败。
        next.remote.language = normalize_language(&next.remote.language)?;
        next.remote.xfyun.language = normalize_xfyun_language(&next.remote.xfyun.language)?;
        validate(&next)?;
        Ok(next)
    }

    /// OpenAI Key 写入意图（由插件处理；本结构不持久化 Key）
    pub fn api_key(&self) -> Option<&str> {
        self.api_key.as_deref()
    }

    /// 讯飞凭据写入意图（由插件处理）
    pub fn xfyun_credentials(&self) -> Option<&XfyunCredentialsPatch> {
        self.xfyun.as_ref()
    }
}

/// 校验设置
pub fn validate(settings: &SpeechSettings) -> Result<()> {
    normalize_language(&settings.remote.language)?;
    if settings.remote.xfyun.language.trim().is_empty() {
        return Err(SpeechError::InvalidSettings(
            "xfyun language must not be empty; use auto or a supported language".to_string(),
        ));
    }
    normalize_xfyun_language(&settings.remote.xfyun.language)?;
    if settings.remote.enabled {
        let endpoint = settings.remote.endpoint.trim();
        if endpoint.is_empty() {
            return Err(SpeechError::InvalidSettings(
                "remote endpoint must not be empty when remote channel is enabled".to_string(),
            ));
        }
        if settings.remote.model.trim().is_empty() {
            return Err(SpeechError::InvalidSettings(
                "remote model must not be empty".to_string(),
            ));
        }
        match settings.remote.provider {
            Provider::OpenAi => {
                if !(endpoint.starts_with("http://") || endpoint.starts_with("https://")) {
                    return Err(SpeechError::InvalidSettings(
                        "remote endpoint must be an http(s) URL".to_string(),
                    ));
                }
                if settings.remote.adapter.trim().is_empty() {
                    return Err(SpeechError::InvalidSettings(
                        "remote adapter must not be empty".to_string(),
                    ));
                }
            }
            Provider::XfyunRtasr => {
                if !endpoint.starts_with("wss://") {
                    return Err(SpeechError::InvalidSettings(
                        "xfyun endpoint must be a wss:// URL".to_string(),
                    ));
                }
            }
        }
    }
    Ok(())
}

fn normalize_language(language: &str) -> Result<String> {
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

fn normalize_xfyun_language(language: &str) -> Result<String> {
    match language.trim().to_ascii_lowercase().as_str() {
        "" | "auto" => Ok("auto".to_string()),
        "zh" => Ok("zh".to_string()),
        "en" => Ok("en".to_string()),
        other => Err(SpeechError::InvalidSettings(format!(
            "xfyun language must be auto, zh or en, got {other:?}"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_are_remote_only_and_xfyun_first() {
        let settings = SpeechSettings::default();
        assert!(!settings.remote.enabled);
        assert_eq!(settings.remote.provider, Provider::XfyunRtasr);
        assert_eq!(settings.remote.endpoint, "wss://rtasr.xfyun.cn/v1/ws");
        assert_eq!(settings.remote.model, "rtasr");
        assert_eq!(settings.remote.language, "auto");
        assert_eq!(settings.remote.xfyun.language, "auto");
        let serialized = serde_json::to_value(&settings).unwrap();
        assert!(serialized.get("mode").is_none());
        assert!(serialized.get("local").is_none());
    }

    #[test]
    fn patch_merges_without_touching_other_fields() {
        let base = SpeechSettings::default();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": {
                "enabled": false,
                "endpoint": "https://api.example.com/v1/audio/transcriptions",
                "model": "whisper-1",
                "language": "ZH"
            }
        }))
        .unwrap();
        let next = patch.apply(&base).unwrap();
        let mut expected = base.remote.clone();
        expected.endpoint = "https://api.example.com/v1/audio/transcriptions".to_string();
        expected.model = "whisper-1".to_string();
        expected.language = "zh".to_string();
        assert_eq!(next.remote, expected);
        assert!(!next.remote.enabled);
    }

    #[test]
    fn enabling_remote_without_endpoint_is_rejected() {
        let mut base = SpeechSettings::default();
        base.remote.endpoint.clear();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": { "enabled": true }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");
    }

    #[test]
    fn invalid_language_is_rejected() {
        let base = SpeechSettings::default();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": { "language": "中文" }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");
    }

    #[test]
    fn apply_normalizes_inherited_language_values() {
        // 旧 blob 里的非规范值（大小写 / 空白 / 空串）在合并时写回规范形态，
        // 不把 " ZH " / 空串原样持久化到下一次握手。
        let mut base = SpeechSettings::default();
        base.remote.language = " ZH ".to_string();
        base.remote.xfyun.language = String::new();
        let patch = SettingsPatch::default();
        let next = patch.apply(&base).expect("legacy blob normalizes");
        assert_eq!(next.remote.language, "zh");
        assert_eq!(next.remote.xfyun.language, "auto");
    }

    #[test]
    fn legacy_local_fields_are_ignored() {
        let settings: SpeechSettings = serde_json::from_value(json!({
            "mode": "local-only",
            "local": { "enabled": true, "modelId": "small", "language": "zh" },
            "remote": {
                "enabled": true,
                "provider": "xfyun-rtasr",
                "endpoint": "wss://rtasr.xfyun.cn/v1/ws",
                "model": "rtasr",
                "xfyun": { "language": "zh" }
            }
        }))
        .unwrap();
        assert_eq!(settings.remote.language, "auto");
        assert_eq!(settings.remote.xfyun.language, "zh");
        let serialized = serde_json::to_value(&settings).unwrap();
        assert!(serialized.get("mode").is_none());
        assert!(serialized.get("local").is_none());
        validate(&settings).unwrap();
    }

    #[test]
    fn api_key_is_a_write_intent_not_a_setting() {
        let patch: SettingsPatch = serde_json::from_value(json!({ "apiKey": "sk-123" })).unwrap();
        assert_eq!(patch.api_key(), Some("sk-123"));
        let serialized = serde_json::to_value(SpeechSettings::default()).unwrap();
        assert!(serialized.get("apiKey").is_none());
    }

    #[test]
    fn legacy_json_without_provider_loads_as_openai() {
        let settings: SpeechSettings = serde_json::from_value(json!({
            "remote": {
                "enabled": true,
                "endpoint": "https://api.example.com/v1/audio/transcriptions",
                "adapter": "openai-compatible",
                "model": "whisper-1"
            }
        }))
        .unwrap();
        assert_eq!(settings.remote.provider, Provider::OpenAi);
        assert_eq!(settings.remote.xfyun, XfyunSettings::default());
        assert_eq!(settings.remote.language, "auto");
        validate(&settings).unwrap();
    }

    #[test]
    fn legacy_iat_blob_maps_to_rtasr_and_ignores_dwa() {
        let settings: SpeechSettings = serde_json::from_value(json!({
            "remote": {
                "enabled": true,
                "provider": "xfyun-iat",
                "endpoint": "wss://iat-api.xfyun.cn/v2/iat",
                "model": "iat",
                "xfyun": { "language": "zh", "dwa": true }
            }
        }))
        .unwrap();
        assert_eq!(settings.remote.provider, Provider::XfyunRtasr);
        assert_eq!(settings.remote.xfyun.language, "zh");
        validate(&settings).unwrap();
    }

    #[test]
    fn provider_serialization_always_emits_rtasr() {
        let settings = SpeechSettings {
            remote: RemoteSettings {
                enabled: true,
                provider: Provider::XfyunRtasr,
                endpoint: "wss://rtasr.xfyun.cn/v1/ws".to_string(),
                model: "rtasr".to_string(),
                ..RemoteSettings::default()
            },
        };
        let serialized = serde_json::to_value(&settings).unwrap();
        assert_eq!(serialized["remote"]["provider"], "xfyun-rtasr");
    }

    #[test]
    fn unknown_provider_value_fails_closed() {
        let result: std::result::Result<SpeechSettings, _> = serde_json::from_value(json!({
            "remote": { "provider": "unknown-provider" }
        }));
        assert!(result.is_err());
    }

    #[test]
    fn rtasr_enabled_requires_wss_endpoint_and_model() {
        let base = SpeechSettings::default();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": { "enabled": true, "provider": "xfyun-rtasr" }
        }))
        .unwrap();
        assert!(patch.apply(&base).is_ok());

        let mut base = SpeechSettings::default();
        base.remote.endpoint.clear();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": {
                "enabled": true,
                "provider": "xfyun-rtasr",
                "endpoint": "ws://rtasr.xfyun.cn/v1/ws",
                "model": "rtasr"
            }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": {
                "enabled": true,
                "provider": "xfyun-rtasr",
                "endpoint": "wss://rtasr.xfyun.cn/v1/ws",
                "model": "rtasr"
            }
        }))
        .unwrap();
        let next = patch.apply(&base).unwrap();
        assert_eq!(next.remote.provider, Provider::XfyunRtasr);
    }

    #[test]
    fn xfyun_disabled_allows_empty_endpoint() {
        let base = SpeechSettings::default();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": { "enabled": false, "provider": "xfyun-rtasr", "endpoint": "" }
        }))
        .unwrap();
        assert!(patch.apply(&base).is_ok());
    }

    #[test]
    fn credential_patch_validates_lengths_and_treats_empty_as_delete() {
        let base = SpeechSettings::default();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "xfyun": { "appId": "appid12", "apiKey": "abcdefghijklmnopqrstuvwxyz012345" }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: SettingsPatch = serde_json::from_value(json!({
            "xfyun": { "appId": "appid123", "apiKey": "abcdefghijklmnopqrstuvwxyz01234" }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: SettingsPatch = serde_json::from_value(json!({
            "xfyun": { "appId": "appid123", "apiKey": "abcdefghijklmnopqrstuvwxyz012345" }
        }))
        .unwrap();
        let next = patch.apply(&base).unwrap();
        assert_eq!(next, base);
        let credentials = patch.xfyun_credentials().unwrap();
        assert_eq!(credentials.app_id(), Some("appid123"));
        assert_eq!(
            credentials.api_key(),
            Some("abcdefghijklmnopqrstuvwxyz012345")
        );
    }

    #[test]
    fn credential_patch_whitespace_is_rejected_and_empty_is_delete() {
        let base = SpeechSettings::default();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "xfyun": { "appId": "        " }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");

        let patch: SettingsPatch = serde_json::from_value(json!({
            "xfyun": { "appId": "appid123", "apiKey": "" }
        }))
        .unwrap();
        let credentials = patch.xfyun_credentials().unwrap();
        assert_eq!(credentials.api_key(), Some(""));
        assert!(patch.apply(&base).is_ok());
    }

    #[test]
    fn xfyun_language_patch_is_normalized() {
        let base = SpeechSettings::default();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": { "xfyun": { "language": "EN" } }
        }))
        .unwrap();
        let next = patch.apply(&base).unwrap();
        assert_eq!(next.remote.xfyun.language, "en");

        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": { "xfyun": { "language": "fr" } }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");
    }

    #[test]
    fn legacy_empty_xfyun_language_fails_closed() {
        let mut settings = SpeechSettings::default();
        settings.remote.xfyun.language = String::new();
        assert_eq!(validate(&settings).unwrap_err().kind(), "invalid-settings");
    }

    #[test]
    fn openai_validation_is_unchanged() {
        let base = SpeechSettings::default();
        let patch: SettingsPatch = serde_json::from_value(json!({
            "remote": {
                "enabled": true,
                "provider": "openai",
                "endpoint": "wss://example.com",
                "model": "whisper-1"
            }
        }))
        .unwrap();
        assert_eq!(patch.apply(&base).unwrap_err().kind(), "invalid-settings");
    }
}
