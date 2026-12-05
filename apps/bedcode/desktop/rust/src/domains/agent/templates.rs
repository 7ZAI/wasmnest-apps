//! Agent 集成模板清单：项目建项预授权与任务域部署共用同一份文件名真源。

use wasmnest_plugin_api::constants::{CODEX_HOOK_SCRIPT_NAME, HOOK_SCRIPT_NAME};

/// pi 桥接扩展的源文件名（构建期从插件 resources 读取）。
pub(crate) const PI_BRIDGE_SOURCE: &str = "wasmnest_bridge_pi.ts";
/// pi 桥接扩展部署到项目后的文件名。
pub(crate) const PI_BRIDGE_SCRIPT_NAME: &str = "wasmnest_bridge.ts";
/// opencode 桥接插件的源文件名。
pub(crate) const OPENCODE_BRIDGE_SOURCE: &str = "wasmnest_bridge_opencode.ts";
/// opencode 桥接插件部署到项目后的文件名。
pub(crate) const OPENCODE_BRIDGE_SCRIPT_NAME: &str = "wasmnest_bridge.ts";

/// 启动运行时从插件资源目录读取的 agent 集成模板
///
/// 建项目预授权与部署代码共用同一清单：清单漏一项，对应 agent 首次启动仍会在
/// 宿主弹路径授权框；多一项不存在的文件会让批量授权整批失败。
pub(crate) const AGENT_INTEGRATION_TEMPLATES: [&str; 4] = [
    HOOK_SCRIPT_NAME,
    CODEX_HOOK_SCRIPT_NAME,
    PI_BRIDGE_SOURCE,
    OPENCODE_BRIDGE_SOURCE,
];
