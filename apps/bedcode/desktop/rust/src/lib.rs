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

/// 会话动作域（票 10）：重启 / 移除 / 改名编排 + 尺寸正统端裁决
mod actions;
/// Agent 池（编排的选人真源）：`agent.profile.*` 命令面 + 私有库 `agent_profiles`
mod agent_pool;
/// 认证中心互调消费面（issue #6 切换）：设备中心 / consent / 连接记录改指
/// `com.wasmnest.auth-center`，本地六域副本停止作为数据源
mod auth_center_client;
/// 认证链 HTTP 编排域（票 07）：**issue #6 切换后已停止对外服务**——
/// `/api/auth/*` 路由与分派均归 `com.wasmnest.auth-center`。本模块只剩旧互调 api
/// 仍引用的状态机副本，待「删除 bedcode 侧六域副本」后续票整体移除。
pub mod auth_http;
/// 认证记录域（2026-09-22 下沉）：配对设备 + 连接历史真源 = 本插件私有库，
/// 宿主 host-auth 记录面原语退役后本域自持（见模块文档）
pub mod auth_records;
/// 命令面单一真源：全部命令 id 的权威定义，分派与一致性锁只从这里读取
mod command_surface;
/// 会话配置域（票 08）：真源在本插件私有库，见模块文档
pub mod config;
mod consent;
/// 插件互调 api 契约（trait + 宏生成的 dispatcher）
mod contract;
/// 设备与配对域命令面（票 14）：设备页前端的配对码 / QR / 网络信息 / 设备列表 /
/// 连接历史 / 有效期设置入口（非互调 api，不进 manifest.api）
mod device_face;
/// 设备派生视图（票 11）：在线判定 + 真实会话数 + 任务状态合并且注解槽写面
mod devices;
/// 设备连接事件域（票 07）：WS 生命周期事件驱动设备派生事件 + 认证记录
/// touch/close（宿主不再代做，见模块文档）
mod devices_events;
/// 顶层命令分派（域路由 + 内部命令入口）
mod dispatch;
/// 执行环境平台事实（票 13）：WSL 发行版枚举（host-platform 原语）
mod environment;
/// 文件浏览域（票 03）：文件树 / 内容 / diff（host-fs + host-process，见模块文档）
pub mod file_browse;
/// HTTP 路由代码注册（ABI v29 服务端域）：activate 期注册自身全部路由，单一事实源
mod http_routes;
/// Agent 管理域（原 agent-hub 插件并入）：探测/安装卸载/Node 引导/Skills/供应商/
/// 用量统计与会话日志，`agent.*` 命令面 + 进程完成事件按 run_id 归属，见模块文档
mod hub;
/// 按键组合 → 转义字节翻译（票 06 下沉）：宿主 pty 只收裸字节，本插件自译自写
mod keys;
/// 会话创建编排（票 09）：命名唯一化 / config→launch spec 映射 / 两阶段启动决策
mod launch;
/// 互斥锁中毒的统一口径（`lock_or_recover`）
mod lock;
/// Agent 编排内核（v1）：计划 / 执行 / 证据三平面；命令面经 `orchestration.*` 接入
mod orchestration;
/// 终端输出拉取域（票 04）：经 host-session output-ring-fetch 原语拉取会话输出字节
mod output;
mod pairing;
/// 插件生命周期类型与宿主契约实现
mod plugin;
mod policy;
/// 项目域（ADR 0003）：一级容器「项目 = 目录 + 执行环境」，含容器迁移
/// （`sessions` → `runs`、配置 → 项目）与 `project.*` 命令面
pub mod project;
/// 项目 / 运行 / Agent 的移动端 REST 面（ABI v29）：`/api/projects`、`/api/runs*`、
/// `/api/agents`——移动端项目视角的只读面 + 启动运行（项目写面仍在桌面）
mod projects_http;
/// 快捷指令域（票 02 第 4 域）：私有库持久化 + HTTP 查询面 + 迁移导入
pub mod quick_actions;
/// 网络配置中心消费域（T18）：relay 地址取中心（本地 KV 降级为缓存）+ 首启迁移
pub mod relay_center;
/// 运行域（ADR 0003）：从项目里启动一条运行（`run.start`）——项目给出执行环境
/// 与目录，agent 选择是一次运行的决定；启动仍走 `launch` 的唯一那条链
pub mod run;
/// 私有库表名域前缀统一与幂等重命名迁移（票 16 / spec D5）
pub mod schema;
/// 会话登记域（会话引擎整体下沉 P1）：会话真源自宿主 `session/` 迁入本插件，
/// 当前处于双写阶段（宿主仍是权威，见模块文档）
pub mod session;
/// sessions REST HTTP 域（ABI v29）：/api/sessions* 七条模板别名下沉
pub mod sessions_http;
/// 任务域（票 15-16）：Agent 集成与会话状态 + 队列/定时后端（见模块文档）
pub mod task;
/// 宿主统一定时回调：任务域、编排域与终端兜底 drain 在同一 tick 内分域执行
mod tick;
mod trust;
/// 内网穿透域（T07 / T08）：通道配置、HTTP 面对等暴露、配对 `peer` 生产
mod tunnel;
/// 终端语音输入：宿主麦克风采集 → speech 服务转写（互调）→ 文本回填终端
mod voice;
/// WS 会话控制域（票 09b/09c）：动作词表分派 + 声明端点帧协议
mod ws_control;
/// WS 业务事件广播出口（移动端适配专项票 02）：`session-control` 端点广播的
/// 唯一出口 + 载荷形状真源，见模块文档
pub mod ws_events;
mod ws_terminal;

use wasmnest_plugin_api::wasm_host::WasmHost;

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) use contract::{pair_code_generate, pair_code_status, pair_code_verify, qr_verify};
#[cfg(test)]
pub(crate) use contract::{qr_generate, qr_manager, qr_status, CURRENT_CODE};
pub use contract::{SessionApi, SessionApiDispatcher};
pub use plugin::SessionPlugin;
pub use plugin::{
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
