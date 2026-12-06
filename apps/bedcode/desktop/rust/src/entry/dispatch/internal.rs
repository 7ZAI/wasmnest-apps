//! 生命周期内部命令入口：状态面、宿主定时回调与 HTTP 端点分发。
//!
//! 这些命令不面向前端命令面，顶层域路由不覆盖它们。

use wasmnest_plugin_api::wasm::WasmPlugin;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::CommandArgs;

use crate::plugin::aux::handle_http_endpoint;
use crate::{session, tick};

pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match name {
        crate::command_surface::session::SESSION_STATUS => {
            let manifest = crate::plugin::SessionPlugin::manifest();
            Ok(serde_json::json!({
                "plugin": crate::plugin::SessionPlugin::ID,
                "version": env!("CARGO_PKG_VERSION"),
                "domains": ["pairing", "trust", "consent", "config", "project", "session", "devices", "environment", "task"],
                "permissions": manifest.permissions,
                "api": manifest.api,
                // P1 双写期诊断：会话登记域镜像规模（读取失败只降级该字段）
                "sessionRegistry": session::diagnostics_via_host(),
            }))
        }
        "_http_endpoint" => {
            let a = CommandArgs::new(args);
            let method = a.str_or("method", "");
            let path = a.str_or("path", "");
            let body = a.value_owned("body").unwrap_or(serde_json::Value::Null);
            let query = a
                .value_owned("query")
                .unwrap_or_else(|| serde_json::json!({}));
            // ABI v29：模板捕获参数（host 别名 `{id}` 段）与验签派生的设备上下文
            let params = a
                .value_owned("params")
                .unwrap_or_else(|| serde_json::json!({}));
            let device = a
                .value_owned("device")
                .unwrap_or_else(|| serde_json::json!({}));
            // 票 08 裁决 3：宿主判定的三档调用方身份（device / localhost /
            // anonymous）——桥接域的本机门禁吃它（issue #25 H3）
            let caller = a.str_or("caller", "");
            Ok(handle_http_endpoint(
                &WasmHost, &method, &path, &body, &query, &params, &device, &caller,
            ))
        }
        crate::command_surface::orchestration::BEDCODE_TICK => tick::handle_tick(args),
        other => Err(anyhow::anyhow!("Unknown command: {other}")),
    }
}
