//! Vision Plugin (WASM, Mobile)
//!
//! 移动端只提供国内供应商的远端识别：设置、凭据密文、就绪探测、元数据记录与
//! 识别任务。移动宿主没有本地视觉服务，请求本地通道显性拒绝。
//!
//! 识别是同步调用（`http_fetch` 阻塞到响应），`recognize-remote` 直接返回终态，
//! `job-result` 保留两段式轮询形状以兼容调用方。

#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

mod crypto;
mod port;
mod service;
mod store;

#[cfg(test)]
mod test_lock;

use wasmnest_plugin_api_mobile::types::PluginManifest;
use wasmnest_plugin_api_mobile::{BusMessage, WasmPlugin};

use port::{ServiceHost, WasmHostBridge};

const PLUGIN_ID: &str = "com.wasmnest.vision";

struct VisionPlugin;

impl WasmPlugin for VisionPlugin {
    const ID: &'static str = PLUGIN_ID;

    fn manifest() -> PluginManifest {
        serde_json::from_str(include_str!("../../plugin.json"))
            .expect("plugin.json must be valid PluginManifest")
    }

    fn activate() -> anyhow::Result<()> {
        let host = WasmHostBridge;
        host.log_info("vision mobile activated: domestic remote providers only");
        Ok(())
    }

    fn deactivate() -> anyhow::Result<()> {
        crypto::clear_session();
        WasmHostBridge.log_info("vision mobile deactivated");
        Ok(())
    }

    fn invoke_command(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        let host = WasmHostBridge;
        match name {
            "vision.settings-get" => Ok(service::settings_get(&host)),
            "vision.settings-set" => Ok(service::settings_set(&host, &args)),
            "vision.crypto-init" => Ok(service::crypto_init(&host, &args)),
            "vision.channels-probe" => Ok(service::channels_probe(&host)),
            "vision.records-list" => Ok(service::records_list(&host, &args)),
            "vision.recognize-remote" => Ok(service::recognize(&host, &args)),
            "vision.job-result" => Ok(service::job_result(&host, &args)),
            "vision.service-status" => Ok(service::service_status(&host)),
            "vision.pick-image" => Ok(service::pick_image(&host)),
            other => Err(anyhow::anyhow!("Unknown command: {other}")),
        }
    }

    fn on_bus_message(_msg: &BusMessage) -> anyhow::Result<()> {
        Ok(())
    }
}

wasmnest_plugin_api_mobile::wasm_entry!(VisionPlugin);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_command_is_rejected() {
        let error = VisionPlugin::invoke_command("vision.nope", serde_json::json!({}))
            .expect_err("未知命令必须报错");
        assert!(
            error.to_string().contains("Unknown command"),
            "got: {error}"
        );
    }

    #[test]
    fn manifest_declares_mobile_remote_only_surface() {
        let manifest = VisionPlugin::manifest();
        assert_eq!(manifest.id, PLUGIN_ID);
        assert_eq!(
            manifest.platform,
            wasmnest_plugin_api_mobile::types::PluginPlatform::Mobile
        );
        assert_eq!(manifest.rust_library, "wasmnest_plugin_vision");
        assert!(!manifest
            .permissions
            .iter()
            .any(|permission| permission == "audio:capture"
                || permission == "stt:infer"
                || permission == "apps:control"));
        assert!(manifest
            .permissions
            .iter()
            .any(|value| value == "network:http"));
        assert!(manifest.permissions.iter().any(|value| value == "storage"));
        assert!(manifest.permissions.iter().any(|value| value == "fs:pick"));
        assert!(manifest.permissions.iter().any(|value| value == "fs:read"));
        assert!(manifest.api.is_empty());
        assert!(manifest.preauth_urls.is_empty());
        assert!(manifest
            .contributes
            .commands
            .iter()
            .any(|command| command.id == "vision.recognize-remote"));
        assert!(manifest
            .contributes
            .commands
            .iter()
            .any(|command| command.id == "vision.pick-image"));
        assert!(manifest
            .contributes
            .assistant_tools
            .iter()
            .any(|tool| tool.command == "vision.recognize-remote"));
    }
}
