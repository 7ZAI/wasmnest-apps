//! 宿主端口抽象
//!
//! 业务层只依赖 [`ServiceHost`]，native 单测可注入 mock；真实运行由
//! [`WasmHostBridge`] 转发到移动端 SDK 的宿主原语。

use serde_json::Value;
use wasmnest_plugin_api_mobile::host::{
    HostFs, HostHttp, HostLog, HostPlatform, HostStorage,
};
use wasmnest_plugin_api_mobile::WasmHost;

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api_mobile::host::{ConfigKey, HostConfig};

/// 视觉服务需要的宿主能力
pub trait ServiceHost {
    /// 读取插件私有 KV
    fn storage_get(&self, key: &str) -> Result<Option<Value>, String>;
    /// 写入插件私有 KV
    fn storage_set(&self, key: &str, value: &Value) -> Result<(), String>;
    /// 删除插件私有 KV（键不存在也成功）
    fn storage_delete(&self, key: &str) -> Result<(), String>;
    /// 经宿主 HTTP 出站发起请求
    fn http_fetch(&self, request: &Value) -> Result<Option<Value>, String>;
    /// info 日志
    fn log_info(&self, message: &str);
    /// warn 日志
    fn log_warn(&self, message: &str);
    /// 当前时间（epoch ms）；宿主时间不可用时返回 0 表示未知
    fn now_ms(&self) -> u64;
}

/// 选图宿主原语（移动端 SDK 的 `HostFs` 没有 `fs_stat`，大小门禁在解码 / 读取后做）
pub trait PickHost {
    /// 弹系统选择器；用户取消返回空数组
    fn pick_files(&self) -> Result<Vec<String>, String>;
    /// 文件是否存在
    fn file_exists(&self, path: &str) -> Result<bool, String>;
    /// 读取文件字节；不存在返回 `Ok(None)`
    fn read_bytes(&self, path: &str) -> Result<Option<Vec<u8>>, String>;
}

/// 真实宿主适配
#[derive(Debug, Clone, Copy, Default)]
pub struct WasmHostBridge;

impl PickHost for WasmHostBridge {
    fn pick_files(&self) -> Result<Vec<String>, String> {
        WasmHost
            .platform_pick_files()
            .map_err(|error| error.message)
    }

    fn file_exists(&self, path: &str) -> Result<bool, String> {
        WasmHost
            .fs_exists(path)
            .map_err(|error| error.message)
    }

    fn read_bytes(&self, path: &str) -> Result<Option<Vec<u8>>, String> {
        // 移动端 SDK `fs_read` 同为 UTF-8 文本契约；二进制图片会以宿主错误返回，
        // 上层映射为 `image-read-failed`（不伪造图片内容）。
        WasmHost
            .fs_read(path)
            .map(|value| value.map(String::into_bytes))
            .map_err(|error| error.message)
    }
}

impl ServiceHost for WasmHostBridge {
    fn storage_get(&self, key: &str) -> Result<Option<Value>, String> {
        WasmHost.storage_get(key).map_err(|error| error.message)
    }

    fn storage_set(&self, key: &str, value: &Value) -> Result<(), String> {
        WasmHost
            .storage_set(key, value)
            .map_err(|error| error.message)
    }

    fn storage_delete(&self, key: &str) -> Result<(), String> {
        WasmHost
            .storage_delete(key)
            .map_err(|error| error.message)
    }

    fn http_fetch(&self, request: &Value) -> Result<Option<Value>, String> {
        WasmHost.http_fetch(request).map_err(|error| error.message)
    }

    fn log_info(&self, message: &str) {
        WasmHost.log_info(message);
    }

    fn log_warn(&self, message: &str) {
        WasmHost.log_warn(message);
    }

    /// wasm32-unknown-unknown guest 自身没有系统时钟，经移动 SDK 的
    /// `host-config` 白名单项 `system.time_ms` 读取宿主当前 Unix 毫秒。
    fn now_ms(&self) -> u64 {
        #[cfg(target_arch = "wasm32")]
        {
            let value = WasmHost.config_get(ConfigKey::CurrentTimeMs).ok().flatten();
            parse_host_time_ms(value)
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            0
        }
    }
}

/// 解析宿主返回的毫秒字符串；非法值按「未知」处理
pub fn parse_host_time_ms(value: Option<String>) -> u64 {
    value
        .and_then(|value| value.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_time_parser_never_fakes_unknown_values() {
        assert_eq!(
            parse_host_time_ms(Some("1700000000000".to_string())),
            1_700_000_000_000
        );
        assert_eq!(parse_host_time_ms(Some(" 0 ".to_string())), 0);
        assert_eq!(parse_host_time_ms(Some("not-a-time".to_string())), 0);
        assert_eq!(parse_host_time_ms(None), 0);
    }
}
