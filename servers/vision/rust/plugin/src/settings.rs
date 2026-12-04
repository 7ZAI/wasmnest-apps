//! 服务设置与凭据的宿主读写
//!
//! 非敏感设置落插件 KV；凭据只走桌面 secret-store（`auth` 权限），不进设置 blob、
//! 不回传明文、不落日志。远端凭据按供应商分键：切换供应商不会把 A 家的 Key
//! 静默发给 B 家。

use serde_json::{json, Value};
use wasmnest_plugin_api::host::{HostAuth, HostLog, HostStorage};
use wasmnest_plugin_api::WasmHost;

use wasmnest_vision_core::{Provider, VisionSettings};

/// 设置 KV 键
pub const SETTINGS_KEY: &str = "vision.settings";

/// 本地服务凭据键
pub const LOCAL_KEY: &str = "vision.local.key";

/// 远端凭据键（按供应商隔离）
pub fn remote_key_name(provider: Provider) -> String {
    format!("vision.remote.key.{}", provider.as_str())
}

fn key_exists(name: &str) -> bool {
    match WasmHost.auth_secret_keys() {
        Ok(keys) => keys.iter().any(|key| key == name),
        Err(err) => {
            WasmHost.log_warn(&format!("vision: secret-store unavailable: {err}"));
            false
        }
    }
}

/// 本地凭据存在性
pub fn has_local_key() -> bool {
    key_exists(LOCAL_KEY)
}

/// 远端凭据存在性
pub fn has_remote_key(provider: Provider) -> bool {
    key_exists(&remote_key_name(provider))
}

/// 读取单个凭据（不落日志）
pub fn read_key(name: &str) -> Option<String> {
    match WasmHost.auth_secret_get(name) {
        Ok(value) => value,
        Err(err) => {
            WasmHost.log_warn(&format!("vision: read credential failed: {err}"));
            None
        }
    }
}

/// 读取本地凭据
pub fn local_key() -> Option<String> {
    read_key(LOCAL_KEY)
}

/// 读取远端凭据
pub fn remote_key(provider: Provider) -> Option<String> {
    read_key(&remote_key_name(provider))
}

/// 读取凭据快照用于失败回滚（不落日志）
pub fn key_snapshot(name: &str) -> Result<Option<String>, String> {
    WasmHost
        .auth_secret_get(name)
        .map_err(|error| format!("read credential: {error}"))
}

/// 写入 / 删除凭据（`None` = 不修改；空串 = 删除）
pub fn apply_key(name: &str, patch: Option<&str>) -> Result<(), String> {
    match patch {
        None => Ok(()),
        Some("") => WasmHost
            .auth_secret_delete(name)
            .map_err(|err| format!("delete credential: {err}")),
        Some(value) => WasmHost
            .auth_secret_set(name, value)
            .map_err(|err| format!("save credential: {err}")),
    }
}

/// 读取设置；宿主失败或内容损坏必须显性报错，避免覆盖真实数据
pub fn load() -> Result<VisionSettings, String> {
    match WasmHost.storage_get(SETTINGS_KEY) {
        Ok(Some(value)) => serde_json::from_value::<VisionSettings>(value)
            .map_err(|error| format!("settings-unreadable: {error}")),
        Ok(None) => Ok(VisionSettings::default()),
        Err(error) => Err(format!("settings-read-failed: {error}")),
    }
}

/// 保存设置
pub fn save(settings: &VisionSettings) -> Result<(), String> {
    let value: Value =
        serde_json::to_value(settings).map_err(|err| format!("serialize settings: {err}"))?;
    WasmHost
        .storage_set(SETTINGS_KEY, &value)
        .map_err(|err| format!("save settings: {err}"))
}

/// 供应商预设清单（前端渲染选项用）
pub fn provider_presets() -> Value {
    Value::Array(
        Provider::all()
            .into_iter()
            .map(|provider| {
                json!({
                    "id": provider.as_str(),
                    "name": provider.display_name(),
                    "endpoint": provider.default_endpoint(),
                    "model": provider.default_model(),
                })
            })
            .collect(),
    )
}

/// 设置视图（不含凭据明文）
pub fn view(settings: &VisionSettings) -> Value {
    json!({
        "settings": settings,
        "hasLocalKey": has_local_key(),
        "hasRemoteKey": has_remote_key(settings.remote.provider),
        "providers": provider_presets(),
        "limits": {
            "maxImageBytes": wasmnest_vision_core::MAX_IMAGE_BYTES,
            "maxPromptChars": wasmnest_vision_core::MAX_PROMPT_CHARS,
            "minMaxTokens": wasmnest_vision_core::MIN_MAX_TOKENS,
            "maxMaxTokens": wasmnest_vision_core::MAX_MAX_TOKENS,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_keys_are_scoped_per_provider() {
        assert_eq!(remote_key_name(Provider::Qwen), "vision.remote.key.qwen");
        assert_ne!(
            remote_key_name(Provider::Qwen),
            remote_key_name(Provider::Zhipu)
        );
    }

    #[test]
    fn provider_presets_cover_all_four() {
        let presets = provider_presets();
        assert_eq!(presets.as_array().unwrap().len(), 4);
    }
}
