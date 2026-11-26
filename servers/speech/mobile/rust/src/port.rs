//! 宿主端口抽象
//!
//! 业务层只依赖 [`ServiceHost`]，native 单测可注入 mock；真实运行由
//! [`WasmHostBridge`] 转发到移动端 SDK 的宿主原语。

use serde_json::Value;
use wasmnest_plugin_api_mobile::host::{HostHttp, HostLog, HostStorage};
use wasmnest_plugin_api_mobile::WasmHost;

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
    /// info 日志
    fn log_info(&self, message: &str);
    /// warn 日志
    fn log_warn(&self, message: &str);
    /// 当前时间（epoch ms）；移动 guest 没有宿主时钟时返回 0 表示未知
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

    fn log_info(&self, message: &str) {
        WasmHost.log_info(message);
    }

    fn log_warn(&self, message: &str) {
        WasmHost.log_warn(message);
    }

    /// 移动插件是 `wasm32-unknown-unknown` 组件，没有 wasi clocks，也没有
    /// 宿主时间原语；返回 0 表示"未获得时钟"，不伪造时间。
    fn now_ms(&self) -> u64 {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn real_bridge_reports_unknown_time_instead_of_faking_it() {
        assert_eq!(WasmHostBridge.now_ms(), 0);
    }
}
