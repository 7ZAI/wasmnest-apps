//! 宿主 WebSocket 能力的窄包装
//!
//! 只负责把宿主错误转成服务错误并做脱敏；连接语义（签名、超时、队列满）
//! 由核心编排决定。

use serde_json::json;
use wasmnest_plugin_api::host::HostWebsocket;
use wasmnest_plugin_api::WasmHost;

use wasmnest_speech_core::xfyun::error_map::map_handshake;
use wasmnest_speech_core::xfyun::session::Transport;
use wasmnest_speech_core::{redact_secrets_in_text, SpeechError};

/// 使用宿主 `host-websocket` 的传输实现
pub struct HostTransport;

impl Transport for HostTransport {
    fn connect(&mut self, url: &str, timeout_secs: Option<u64>) -> Result<String, SpeechError> {
        let mut config = json!({ "url": url });
        config["connectTimeoutSecs"] = json!(timeout_secs.unwrap_or(10));
        WasmHost.ws_connect(&config.to_string()).map_err(|error| {
            let message = redact_secrets_in_text(&error.to_string());
            let status = http_status_in(&message);
            map_handshake(status, &message)
        })
    }

    fn send_binary(&mut self, handle: &str, payload: &[u8]) -> Result<(), SpeechError> {
        WasmHost
            .ws_send_binary(handle, payload)
            .map_err(|error| SpeechError::Network(redact_secrets_in_text(&error.to_string())))
    }

    fn close(&mut self, handle: &str) {
        let _ = WasmHost.ws_close(handle, r#"{"code":1000,"reason":"client done"}"#);
    }

    fn is_connected(&self, handle: &str) -> bool {
        // 查询失败时按“仍连接”处理，避免把宿主探测异常误判成断线。
        WasmHost.ws_is_connected(handle).unwrap_or(true)
    }
}

fn http_status_in(message: &str) -> Option<u16> {
    for code in ["401", "403", "429"] {
        if message.contains(code) {
            return code.parse().ok();
        }
    }
    None
}
