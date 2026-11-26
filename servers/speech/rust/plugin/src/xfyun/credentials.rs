//! 讯飞两凭据在宿主 secret-store 的读写
//!
//! 只暴露“是否存在”与一次性读入内存；不回传明文给前端，不进入设置 blob，
//! 不进日志。类型只实现 `Clone` 与打码 `Debug`（只出长度），避免被误写进响应。

use wasmnest_plugin_api::host::{HostAuth, HostLog};
use wasmnest_plugin_api::WasmHost;

/// APPID 的 secret-store 键
pub const APP_ID_KEY: &str = "speech.remote.xfyun.appid";
/// APIKey 的 secret-store 键
pub const API_KEY_KEY: &str = "speech.remote.xfyun.api-key";

/// 讯飞两凭据（仅内存使用）
#[derive(Clone)]
pub struct XfyunCredentials {
    pub app_id: String,
    pub api_key: String,
}

impl std::fmt::Debug for XfyunCredentials {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("XfyunCredentials")
            .field("app_id_len", &self.app_id.len())
            .field("api_key_len", &self.api_key.len())
            .finish()
    }
}

fn key_exists(key: &str) -> bool {
    match WasmHost.auth_secret_keys() {
        Ok(keys) => keys.iter().any(|existing| existing == key),
        Err(err) => {
            WasmHost.log_warn(&format!("speech: secret-store unavailable: {err}"));
            false
        }
    }
}

/// APPID 是否已写入
pub fn has_app_id() -> bool {
    key_exists(APP_ID_KEY)
}

/// APIKey 是否已写入
pub fn has_api_key() -> bool {
    key_exists(API_KEY_KEY)
}

/// 两凭据是否齐全
pub fn has_all() -> bool {
    has_app_id() && has_api_key()
}

fn read(key: &str) -> Option<String> {
    match WasmHost.auth_secret_get(key) {
        Ok(value) => value,
        Err(err) => {
            WasmHost.log_warn(&format!("speech: read secret failed: {err}"));
            None
        }
    }
}

/// 一次性读入两凭据；任一缺失即 `None`
pub fn load() -> Option<XfyunCredentials> {
    let app_id = read(APP_ID_KEY)?;
    let api_key = read(API_KEY_KEY)?;
    if app_id.trim().is_empty() || api_key.trim().is_empty() {
        return None;
    }
    Some(XfyunCredentials { app_id, api_key })
}

/// 读取两凭据快照用于失败回滚（不落日志）
pub fn snapshot() -> Result<(Option<String>, Option<String>), String> {
    let app_id = WasmHost
        .auth_secret_get(APP_ID_KEY)
        .map_err(|error| format!("read appid: {error}"))?;
    let api_key = WasmHost
        .auth_secret_get(API_KEY_KEY)
        .map_err(|error| format!("read api key: {error}"))?;
    Ok((app_id, api_key))
}

/// 逐个应用凭据补丁（缺省 = 不改；空串 = 删除；非空 = 覆盖）
pub fn apply_patch(app_id: Option<&str>, api_key: Option<&str>) -> Result<(), String> {
    apply_one(APP_ID_KEY, app_id)?;
    apply_one(API_KEY_KEY, api_key)?;
    Ok(())
}

fn apply_one(key: &str, patch: Option<&str>) -> Result<(), String> {
    match patch {
        None => Ok(()),
        Some(value) if value.trim().is_empty() => WasmHost
            .auth_secret_delete(key)
            .map_err(|err| format!("delete secret failed: {err}")),
        Some(value) => WasmHost
            .auth_secret_set(key, value.trim())
            .map_err(|err| format!("save secret failed: {err}")),
    }
}
