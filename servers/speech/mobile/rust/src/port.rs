//! 宿主端口抽象
//!
//! 业务层只依赖 [`ServiceHost`]，native 单测可注入 mock；真实运行由
//! [`WasmHostBridge`] 转发到移动端 SDK 的宿主原语。

use serde_json::Value;
use wasmnest_plugin_api_mobile::host::{HostHttp, HostLog, HostStorage, HostWs};
use wasmnest_plugin_api_mobile::WasmHost;

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api_mobile::host::{ConfigKey, HostConfig};

/// 语音服务需要的宿主能力
pub trait ServiceHost {
    /// 读取插件私有 KV
    fn storage_get(&self, key: &str) -> Result<Option<Value>, String>;
    /// 写入插件私有 KV
    fn storage_set(&self, key: &str, value: &Value) -> Result<(), String>;
    /// 删除插件私有 KV（键不存在也成功）
    fn storage_delete(&self, key: &str) -> Result<(), String>;
    /// 经宿主 HTTP 出站发起请求
    fn http_fetch(&self, request: &Value) -> Result<Option<Value>, String>;
    /// 建立 WebSocket 出站连接
    fn ws_connect(&self, config_json: &str) -> Result<String, String>;
    /// 发送 WebSocket 二进制帧
    fn ws_send_binary(&self, handle: &str, payload: &[u8]) -> Result<(), String>;
    /// 关闭 WebSocket 连接
    fn ws_close(&self, handle: &str) -> Result<(), String>;
    /// info 日志
    fn log_info(&self, message: &str);
    /// warn 日志
    fn log_warn(&self, message: &str);
    /// 当前时间（epoch ms）；宿主时间不可用时返回 0 表示未知
    fn now_ms(&self) -> u64;
}

/// 真实宿主适配
#[derive(Debug, Clone, Copy, Default)]
pub struct WasmHostBridge;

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
        WasmHost.storage_delete(key).map_err(|error| error.message)
    }

    fn http_fetch(&self, request: &Value) -> Result<Option<Value>, String> {
        WasmHost.http_fetch(request).map_err(|error| error.message)
    }

    fn ws_connect(&self, config_json: &str) -> Result<String, String> {
        WasmHost
            .ws_connect(config_json)
            .map_err(|error| error.message)
    }

    fn ws_send_binary(&self, handle: &str, payload: &[u8]) -> Result<(), String> {
        WasmHost
            .ws_send_binary(handle, payload)
            .map_err(|error| error.message)
    }

    fn ws_close(&self, handle: &str) -> Result<(), String> {
        WasmHost
            .ws_close(handle, "{}")
            .map(|_| ())
            .map_err(|error| error.message)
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

/// 解析宿主返回的毫秒字符串；非法值按“未知”处理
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
