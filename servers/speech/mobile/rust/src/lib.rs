//! Speech Plugin (WASM, Mobile)
//!
//! 移动端只有远端供应商通道：命令面负责设置、凭据密文、就绪探测、元数据记录
//! 与一次性的远端转写。宿主没有本地音频采集与本地推理能力，本地、自动与
//! wss 供应商请求都在发起出站前被显性拒绝。

#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

mod crypto;
mod port;
mod service;
mod store;

#[cfg(test)]
mod test_lock;

use wasmnest_plugin_api_mobile::types::PluginManifest;
use wasmnest_plugin_api_mobile::WasmPlugin;

use port::{ServiceHost, WasmHostBridge};

const PLUGIN_ID: &str = "com.wasmnest.speech";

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
        host.log_info("speech mobile activated: credential key is session-only");
        Ok(())
    }

    fn deactivate() -> anyhow::Result<()> {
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
            other => Err(anyhow::anyhow!("Unknown command: {other}")),
        }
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
                || permission == "ws:client"
                || permission == "apps:control"));
        assert!(manifest.api.is_empty());
        assert!(manifest.preauth_urls.is_empty());
        assert!(manifest
            .contributes
            .commands
            .iter()
            .any(|command| command.id == "speech.transcribe-remote"));
        assert!(manifest
            .contributes
            .assistant_tools
            .iter()
            .any(|tool| tool.command == "speech.transcribe-remote"));
    }
}
