//! WasmNest Plugin (WASM, Desktop)
//!
//! 应用显示名 BedCode、目录 `wasm-apps/bedcode/`，插件 id 与 crate 名仍是
//! `com.wasmnest.bedcode` / `bedcode-plugin-terminal-session`（宿主按 id 寻址，不受改名影响）。
//!
//! 把「谁能连 → 连上有什么 → 会话里跑什么」三域的产品语义收敛为单一权威插件
//! （spec `.scratch/2026-09-19-terminal-session-plugin`）。
//!
//! 已落地：
//! - 票 03 骨架：可构建（wasm32-wasip3，cdylib 直出 Component）、可加载、可激活
//! - **issue #6 起认证中心角色已迁出**：`com.wasmnest.auth-center` 注册为本机唯一
//!   认证中心，本插件不再调用 `auth-center-register`；设备中心 / consent / 连接记录
//!   经 [`auth_center_client`] 互调消费中心（本地六域副本待后续票删除）
//! - 票 04 pairing 域：配对码 / QR token 生命周期语义（[`pairing`]）
//! - 票 05 trust / consent 域：设备信任统一视图与撤销（[`trust`]，真源 = 内核
//!   `pairings` 表经 host-auth 记录面）、首连确认决策（[`consent`]）、认证策略
//!   导出（[`policy`]）——`auth-policy` capability 一并改指本插件
//! - 票 08-10 会话语义：配置真源私有库（[`config`]）、创建编排（[`launch`]）、
//!   动作编排与尺寸裁决（[`actions`]）→ 票 11-12 注解槽与去任务字段
//! - 票 15 任务域后端①：Agent 集成与会话状态（[`task`]）——本插件**自己注册**
//!   生命周期 / 输入监听并主动推进集成注入（编排反转），旧 auto-task 后端仍在
//!   原位（contract 在票 17）；票 16 追加定时任务与 HTTP 面
//!
//! 形态：full（后端 WASM + 贡献式前端；语言无关三档，wasmnest-apps#21）；`kind` 取默认
//! Application（带 UI 贡献、必须可停可删，故不用 System 形态）。
//!
//! **能力来源红线（D2）**：本插件后端只经宿主 `host-*` 基础服务取能力，缺口一律在
//! 既有 WIT interface 上追加函数，禁止新开私有 import 接口或让宿主为单一插件特化。
//! 本票的能力映射：配对 / 密钥 = `host-auth`（secret-store + 记录面）；信任与同意 =
//! `host-auth` 记录面 + `host-peer`；会话配置（票 08）= `host-plugin-database`
//! （私有库真源，`storage` 权限）+ `host-session` 配置面（读 legacy 主库做迁移）；
//! 无 `fs` / `network` 面。
//!
//! **对称性说明（D7 故障半径）**：三域同实例后配对侧 trap 会连带会话/任务回调，
//! 故各域独立 `Result` 边界、互不持锁；域内状态锁只在单次操作内持有（无跨域锁）。

/// 按功能划分的三层结构：业务域、宿主入口、基础设施。
pub mod domains;
pub mod entry;
pub mod infra;

// 业务域按功能归入 `domains/`；保留原顶层名 re-export，既有 `crate::<name>` 引用无需改动。
pub(crate) use domains::agent;
pub(crate) use domains::agent::{agent_pool, hub, voice};
pub use domains::code;
pub use domains::config;
pub(crate) use domains::device::{device_face, devices, devices_events};
pub(crate) use domains::identity::{auth_center_client, consent, keys, pairing, policy, trust};
pub use domains::identity::{auth_http, auth_records};
pub use domains::network::relay_center;
pub(crate) use domains::network::tunnel;
pub(crate) use domains::orchestration;
pub use domains::run;
pub use domains::task;
pub use domains::terminal::session;
pub use domains::terminal::ws_events;
pub(crate) use domains::terminal::{actions, launch, output, ws_control, ws_terminal};
pub(crate) use domains::workspace::environment;
pub use domains::workspace::{file_browse, project, quick_actions};

// 宿主入口与适配层按职责归入 `entry/`。
pub(crate) use entry::command_surface;
pub(crate) use entry::contract;
pub(crate) use entry::dispatch;
pub(crate) use entry::http::routes as http_routes;
pub use entry::http::{projects as projects_http, sessions as sessions_http};
pub(crate) use entry::plugin;

// 基础设施归入 `infra/`。
pub(crate) use infra::lock;
pub use infra::schema;
pub(crate) use infra::tick;

use wasmnest_plugin_api::wasm_host::WasmHost;

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) use entry::contract::{
    pair_code_generate, pair_code_status, pair_code_verify, qr_verify,
};
#[cfg(test)]
pub(crate) use entry::contract::{qr_generate, qr_manager, qr_status, CURRENT_CODE};
pub use entry::contract::{SessionApi, SessionApiDispatcher};
pub use entry::plugin::SessionPlugin;
pub use entry::plugin::{
    BUSINESS_HTTP_ENDPOINTS, FILE_BROWSE_HTTP_ENDPOINTS, GIT_HTTP_ENDPOINTS, NO_AUTH_HTTP_ENDPOINTS,
};

wasmnest_plugin_api::wasm_entry!(SessionPlugin);

#[cfg(test)]
mod tests;

/// 命令面一致性、命名规范、行数红线与依赖方向锁。
#[cfg(test)]
mod command_surface_test;
/// 跨端契约测试：本插件的路由公理 × **真实**宿主 server 网关
///
/// 单独成文件而非并入上面的 `mod tests`：它带 8 个端口实现 + 两套闭环，且文件头
/// 有一整段「为什么现在才可能存在」的论证，与其余单测的可读性要求不同。形态与
/// 理由（为何不是 `tests/` 集成目标）见该文件头。
#[cfg(test)]
mod gateway_route_contract_test;
