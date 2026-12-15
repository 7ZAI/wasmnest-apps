//! Speech Plugin (WASM, Mobile)
//!
//! 移动端提供远端供应商识别：OpenAI 兼容 HTTP 与讯飞实时语音转写（`ws://`）。
//! 命令面负责设置、凭据密文、就绪探测、元数据记录与转写任务编排。讯飞是
//! 流式 WebSocket，移动端采用「提交 + 轮询」两段式命令，帧经总线回调收取。

#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

mod crypto;
mod port;
mod service;
mod store;

#[cfg(test)]
mod test_lock;

use wasmnest_plugin_api_mobile::host::ws::{
    parse_ws_frame, ws_event_topic, ws_message_topic, WS_CLOSE, WS_ERROR, WS_OPEN,
};
use wasmnest_plugin_api_mobile::host::HostBus;
use wasmnest_plugin_api_mobile::types::PluginManifest;
use wasmnest_plugin_api_mobile::{BusMessage, WasmHost, WasmPlugin};

use port::{ServiceHost, WasmHostBridge};

const PLUGIN_ID: &str = "com.wasmnest.speech";
const WS_EVENTS: [&str; 3] = [WS_OPEN, WS_ERROR, WS_CLOSE];

struct SpeechPlugin;

impl WasmPlugin for SpeechPlugin {
    const ID: &'static str = PLUGIN_ID;

    fn manifest() -> PluginManifest {
        serde_json::from_str(include_str!("../../plugin.json"))
            .expect("plugin.json must be valid PluginManifest")
    }

    fn activate() -> anyhow::Result<()> {
        let host = WasmHostBridge;
        store::remove_legacy_key(&host);
        for event in WS_EVENTS {
            WasmHost
                .bus_subscribe(&ws_event_topic(event, PLUGIN_ID))
                .map_err(|error| anyhow::anyhow!("subscribe {event} failed: {error}"))?;
        }
        WasmHost
            .bus_subscribe_binary(&ws_message_topic(PLUGIN_ID))
            .map_err(|error| anyhow::anyhow!("subscribe ws frames failed: {error}"))?;
        host.log_info("speech mobile activated: remote providers ready");
        Ok(())
    }

    fn deactivate() -> anyhow::Result<()> {
        for event in WS_EVENTS {
            let _ = WasmHost.bus_unsubscribe(&ws_event_topic(event, PLUGIN_ID));
        }
        let _ = WasmHost.bus_unsubscribe(&ws_message_topic(PLUGIN_ID));
        crypto::clear_session();
        WasmHostBridge.log_info("speech mobile deactivated");
        Ok(())
    }

    fn invoke_command(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        let host = WasmHostBridge;
        match name {
            "speech.settings-get" => Ok(service::settings_get(&host)),
            "speech.settings-set" => Ok(service::settings_set(&host, &args)),
            "speech.crypto-init" => Ok(service::crypto_init(&host, &args)),
            "speech.channels-probe" => Ok(service::channels_probe(&host)),
            "speech.records-list" => Ok(service::records_list(&host, &args)),
            "speech.transcribe-remote" => Ok(service::transcribe(&host, &args)),
            "speech.job-result" => Ok(service::job_result(&host, &args)),
            "speech.capture-start" => Ok(service::capture_start(&host, &args)),
            "speech.capture-push" => Ok(service::capture_push(&host, &args)),
            "speech.capture-stop" => Ok(service::capture_stop(&host, &args)),
            "speech.capture-status" => Ok(service::capture_status(&host, &args)),
            "speech.capture-cancel" => Ok(service::capture_cancel(&host, &args)),
            other => Err(anyhow::anyhow!("Unknown command: {other}")),
        }
    }

    fn on_bus_message(msg: &BusMessage) -> anyhow::Result<()> {
        let prefix = format!("{PLUGIN_ID}:");
        let event = msg.topic.strip_prefix(&prefix).unwrap_or_default();
        if matches!(event, "ws:error" | "ws:close") {
            service::on_ws_event(event, &msg.payload);
        }
        Ok(())
    }

    fn on_message_binary(msg: &BusMessage) -> anyhow::Result<()> {
        let Some(payload) = msg.payload_binary.as_deref() else {
            return Ok(());
        };
        let Ok(frame) = parse_ws_frame(payload) else {
            return Ok(());
        };
        if frame.kind == wasmnest_plugin_api_mobile::host::ws::WS_FRAME_KIND_TEXT {
            service::on_ws_frame(frame.handle, frame.payload);
        }
        Ok(())
    }
}

wasmnest_plugin_api_mobile::wasm_entry!(SpeechPlugin);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_command_is_rejected() {
        let error = SpeechPlugin::invoke_command("speech.nope", serde_json::json!({}))
            .expect_err("未知命令必须报错");
        assert!(
            error.to_string().contains("Unknown command"),
            "got: {error}"
        );
    }

    #[test]
    fn manifest_loads_and_declares_mobile_remote_only_surface() {
        let manifest = SpeechPlugin::manifest();
        assert_eq!(manifest.id, PLUGIN_ID);
        assert_eq!(
            manifest.platform,
            wasmnest_plugin_api_mobile::types::PluginPlatform::Mobile
        );
        assert_eq!(manifest.rust_library, "wasmnest_plugin_speech");
        assert!(!manifest
            .permissions
            .iter()
            .any(|permission| permission.starts_with("audio:")
                || permission.starts_with("stt:")
                || permission == "apps:control"));
        assert!(manifest
            .permissions
            .iter()
            .any(|value| value == "ws:client"));
        assert!(manifest.permissions.iter().any(|value| value == "broadcast"));
        assert!(manifest.api.is_empty());
        assert!(manifest.preauth_urls.is_empty());
        assert!(manifest
            .contributes
            .commands
            .iter()
            .any(|command| command.id == "speech.transcribe-remote"));
        assert!(manifest
            .contributes
            .commands
            .iter()
            .any(|command| command.id == "speech.job-result"));
        assert!(manifest
            .contributes
            .assistant_tools
            .iter()
            .any(|tool| tool.command == "speech.transcribe-remote"));
        assert!(manifest
            .contributes
            .assistant_tools
            .iter()
            .any(|tool| tool.command == "speech.job-result"));
    }
}
