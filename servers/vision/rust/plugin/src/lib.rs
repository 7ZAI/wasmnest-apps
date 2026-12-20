//! Vision 服务插件（WASM，wasm32-wasip3）
//!
//! 给平台内其他应用提供「图片 + 提示词 → 文本」的图像理解服务：
//! - 本地：桌面自建 Ollama 服务（原生 `/api/chat`）；
//! - 远端：阿里云百炼 / 智谱 / 火山方舟 / 腾讯混元四家国内供应商预设；
//! - 互调面在 [`api`]，页面命令在 [`commands`]。
//!
//! 移动端没有本地服务，只保留远端通道（见 `mobile/rust`）。

mod api;
mod commands;
mod jobs;
mod pick;
mod records;
mod remote;
mod settings;

use wasmnest_plugin_api::types::PluginManifest;
use wasmnest_plugin_api::{BusMessage, WasmHost, WasmPlugin};

use wasmnest_plugin_api::host::HostLog;

/// 服务插件
pub struct VisionPlugin;

impl WasmPlugin for VisionPlugin {
    const ID: &'static str = "com.wasmnest.vision";

    fn manifest() -> PluginManifest {
        serde_json::from_str(include_str!("../../../desktop/plugin.json"))
            .expect("plugin.json must be valid PluginManifest")
    }

    fn activate() -> anyhow::Result<()> {
        // 互调 api 面：订阅本 trait 声明的全部请求 topic。失败即激活失败——
        // 订不到就是「调用方永远等不到回执」的静默断裂。
        api::VisionApiDispatcher::register()?;
        let settings = settings::load().map_err(anyhow::Error::msg)?;
        WasmHost.log_info(&format!(
            "vision activated: mode={} local_enabled={} local_model={} remote_enabled={} provider={} remote_key={}",
            settings.mode.as_str(),
            settings.local.enabled,
            settings.local.effective_model(),
            settings.remote.enabled,
            settings.remote.provider.as_str(),
            settings::has_remote_key(settings.remote.provider)
        ));
        Ok(())
    }

    fn deactivate() -> anyhow::Result<()> {
        WasmHost.log_info("vision deactivated");
        Ok(())
    }

    fn invoke_command(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        commands::dispatch(name, args)
    }

    fn on_message(msg: &BusMessage) -> anyhow::Result<()> {
        api::VisionApiDispatcher::dispatch::<Self>(msg)?;
        Ok(())
    }
}

wasmnest_plugin_api::wasm_entry!(VisionPlugin);
