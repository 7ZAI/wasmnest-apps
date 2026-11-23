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
/// 设备与配对域命令面（票 14）：设备页前端的配对码 / QR / 网络信息 / 设备列表 /
/// 连接历史 / 有效期设置入口（非互调 api，不进 manifest.api）
mod device_face;
/// 设备派生视图（票 11）：在线判定 + 真实会话数 + 任务状态合并且注解槽写面
mod devices;
/// 设备连接事件域（票 07）：WS 生命周期事件驱动设备派生事件 + 认证记录
/// touch/close（宿主不再代做，见模块文档）
mod devices_events;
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
/// WS 会话控制域（票 09b/09c）：动作词表分派 + 声明端点帧协议
mod ws_control;
/// WS 业务事件广播出口（移动端适配专项票 02）：`session-control` 端点广播的
/// 唯一出口 + 载荷形状真源，见模块文档
pub mod ws_events;
mod ws_terminal;

use pairing::code::PairingCode;
use pairing::qr::QrTokenManager;
use std::sync::{Mutex, OnceLock};
use wasmnest_plugin_api::host::{HostBus, HostLog, HostStorage, HostTimer, HostWebsocket};
use wasmnest_plugin_api::types::PluginManifest;
use wasmnest_plugin_api::wasm::WasmPlugin;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::{plugin_api, BusMessage, CommandArgs};

/// 插件互调 api 声明（ADR 0017）：trait 方法名 ↔ manifest.api 条目
/// （`com.wasmnest.bedcode.<method>`，`#[api(...)]` 覆盖为连字符名），宏在编译期
/// 比对防漂移。
///
/// api 面按域分组命名（spec D2「配对 / 信任 / 同意 / 会话 / 任务」）——票 05 落
/// pairing（八项）+ trust（两项）+ consent（一项）；session / task 归票 07 起。
///
/// **issue #6 切换后这些认证域 api 不再有生产消费方**：`file-transfer` 与设备中心
/// 均已改指 `com.wasmnest.auth-center`，宿主寻址也走注册表（不再按本插件探活）。
/// 保留它们只是为了旧产物兼容，六域副本随后续票整体删除。
#[plugin_api(manifest = "../plugin.json")]
pub trait SessionApi {
    /// 生成配对码（替换旧的）→ 宿主 `PairingCode` 形状
    /// `{code, created_at(RFC3339), expires_in(剩余秒)}`
    #[api("pairing-code-generate")]
    fn pairing_code_generate(ttl: u64) -> Result<serde_json::Value, String>;

    /// 当前配对码状态（过滤过期）→ 同 generate 形状 | null
    #[api("pairing-code-status")]
    fn pairing_code_status() -> Result<Option<serde_json::Value>, String>;

    /// 验证配对码（一次性：成功即消耗）→ valid 布尔
    #[api("pairing-code-verify")]
    fn pairing_code_verify(code: String) -> Result<bool, String>;

    /// 清除当前配对码
    #[api("pairing-code-clear")]
    fn pairing_code_clear() -> Result<(), String>;

    /// 生成 QR token（替换旧的）→ `{token, ttl, remaining}`
    #[api("qr-code-generate")]
    fn qr_code_generate(ttl: u64) -> Result<serde_json::Value, String>;

    /// 当前 QR token 状态（过滤过期/已用）→ `{token, ttl, remaining}` | null
    #[api("qr-code-status")]
    fn qr_code_status() -> Result<Option<serde_json::Value>, String>;

    /// 验证 QR token（一次性）→ `{valid, reason?}`；reason = 宿主错误分类同构
    /// 文本（`QR token expired` / `No active QR token` / `Invalid QR token`；
    /// 消费即清除，重复使用落到「无活跃 token」），宿主 `auth_controller::
    /// qr_connect` 按子串匹配分类用户提示
    #[api("qr-code-verify")]
    fn qr_code_verify(token: String) -> Result<serde_json::Value, String>;

    /// 清除当前 QR token
    #[api("qr-code-clear")]
    fn qr_code_clear() -> Result<(), String>;

    // ==================== 票 05：trust / consent 域 ====================

    /// 统一信任视图（pairing + peer 合并）→ `{ devices: TrustedDeviceDto[], peerError: string|null }`
    #[api("trust-list")]
    fn trust_list() -> Result<serde_json::Value, String>;

    /// 撤销统一条目 `{id}` → `{ removed, kind }`
    /// （pairing 走 host-auth 记录面软删内核 `pairings`，peer 走 host-peer）
    #[api("trust-revoke")]
    fn trust_revoke(id: String) -> Result<serde_json::Value, String>;

    /// 首连确认决策：peer 信息 + 可选用户意向 → 放行 / 拒绝 / 需确认
    /// （消费方 file-transfer 两阶段调用：阶段 1 无意向评估信任；阶段 2 回传意向）
    #[api("consent-decide")]
    fn consent_decide(
        request: consent::model::ConsentRequest,
    ) -> Result<consent::model::ConsentDecision, String>;

    // ==================== v32：组合式认证出口（ADR 0031 K6） ====================
    // 认证中心按 method 分派一次认证方式调用。`method` ∈ 注册时声明的
    // ["pairing_code", "qr", "biometric", "jwt"]；`params` 为该方式的入参
    // 形状（复用既有实现内部形状，本接口只固定「哪个 method 对应哪段实现」的
    // 映射表，不新增形状定义——见 impl 注释）。宿主侧 `auth-method-invoke`
    // 已经校验过「method 在注册表内」，本端按合同不再重复；返回错误信封
    // （ADR 0030 `{code, message, params?}`）原样透回调用方。
    #[api("auth-grant")]
    fn auth_grant(method: String, params: serde_json::Value) -> Result<serde_json::Value, String>;

    // ==================== 票 08：会话配置域（真源 = 本插件私有库） ====================

    /// 配置列表（插件侧业务排序；宿主命令面据此薄转发）
    /// → `SessionConfig[]`（camelCase，与宿主 DTO 逐字同形）
    #[api("config-list")]
    fn config_list() -> Result<serde_json::Value, String>;

    /// 配置写入：`id` 缺省/空 → 新建（插件生成 UUID）；命中 → 覆盖；非空未命中 →
    /// 显性报错。入参为 `ConfigDraft`（camelCase），返回写入后的完整配置
    #[api("config-upsert")]
    fn config_upsert(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 配置删除 → 是否命中（未知 id 幂等 false）
    #[api("config-delete")]
    fn config_delete(id: String) -> Result<bool, String>;

    // ==================== 票 02：快捷指令域（第 4 域，私有库真源） ====================

    /// 一次性幂等导入（宿主 handoff 推送的 legacy 主库行）→ `ImportReport`
    /// （`{alreadyMigrated, imported, skippedExisting}`）。marker 已在 → 整体跳过
    /// （一次性语义，否则插件侧删除会被 legacy 行复活）。这是宿主侧
    /// `quick_actions_migration` 的唯一写入通道（spec 决策 6：不新增 host 原语）。
    #[api("quick-actions-import")]
    fn quick_actions_import(rows: serde_json::Value) -> Result<serde_json::Value, String>;

    // ==================== 2026-09-22 认证记录下沉：互调查询面 + 迁移导入 ====================

    /// 一次性幂等导入（宿主 handoff 推送的 legacy 主库 pairings / connection_history
    /// 行）→ `MigrationReport`（`{alreadyMigrated, importedPairings, importedHistory,
    /// credentialColumnsStripped, failed}`）。marker 已在 → 整体跳过。这是宿主侧
    /// `auth_records_migration` 的唯一写入通道（凭据列剥离由插件侧完成）。
    #[api("auth-records-import")]
    fn auth_records_import(rows: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 活跃配对设备列表（`PairedDeviceInfo[]`，pairedAt 倒序）——其他插件经
    /// ADR 0017 互调查询认证中心获取配对记录。区别于 `trust-list`：只回配对
    /// 段（不含 peer），供设备页 / 文件传输等按设备寻址的消费方使用。
    #[api("devices-list")]
    fn devices_list() -> Result<serde_json::Value, String>;

    /// 设备连接历史（`device-id` = 配对记录 id；倒序）——其他插件查询认证中心
    /// 获取连接记录的互调面。
    #[api("history-list")]
    fn history_list(device_id: String) -> Result<serde_json::Value, String>;

    /// 连接计数 / last_seen 刷新（宿主 WS 认证路径回调：移动端持 JWT 开 WS 时
    /// 经此通知认证中心更新配对记录）。入参 `{ fingerprint }`。
    /// 插件未激活 → 宿主静默跳过（记录缺失不阻断认证，降级语义与旧
    /// `update_pairing_last_seen` 失败 warn 一致）。
    #[api("connection-touch")]
    fn connection_touch(fingerprint: String) -> Result<(), String>;

    /// 断开回填（宿主 WS 断链路径回调）：认证中心按指纹解析 device_id 并回填
    /// 最近一条 open 连接的断开时间。入参 `{ fingerprint }`。
    /// 插件未激活 → 宿主静默跳过（连接历史缺失不阻断断开语义）。
    #[api("connection-close")]
    fn connection_close(fingerprint: String) -> Result<(), String>;

    // ==================== 票 09：会话创建编排（命名唯一化 + launch spec + 两阶段） ====================

    /// 编排会话创建：命名唯一化 / config→launch spec 映射 / 两阶段启动决策在
    /// 本插件完成，再经 `host-session.create-with-spec` 交宿主执行。入参
    /// `{configId, cols?, rows?, start?}`（start 缺省 true）→ `{sessionId}`。
    #[api("session-create")]
    fn session_create(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    // ==================== 票 10：会话动作（重启 / 移除 / 改名 / 尺寸裁决） ====================

    /// 重启会话：存在性预检（失败同步可见）→ `host-session.restart`（宿主异步执行，
    /// 同一 session id 重建并启动）。入参 `{sessionId}` → `{sessionId, name}`
    #[api("session-restart")]
    fn session_restart(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 移除会话：存在性预检 → `host-session.remove`（同步执行，失败可见）。
    /// 入参 `{sessionId}` → `{sessionId, removed}`
    #[api("session-remove")]
    fn session_remove(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 改名：`host-session.rename` → `{sessionId, name, previousName}`；
    /// 未知会话 / 空名显性报错
    #[api("session-rename")]
    fn session_rename(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 尺寸裁决 + 执行：读内核登记事实（`get.canonicalRenderer`）→ 插件侧裁决
    /// （正统端判定 / 覆盖确认策略）→ 仅在可应用时调 `host-session.resize`
    /// （只登记与执行）。入参 `{sessionId, cols, rows, requester, force?}`
    /// → `ResizeOutcome`（`{status:'applied', canonical}` |
    /// `{status:'needsConfirmation', currentCanonical}`）
    #[api("session-resize")]
    fn session_resize(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    // ==================== 票 11：注解槽写面 + 设备派生视图 ====================

    /// 会话注解槽写入：入参 `{sessionId, key, value}`——expand 期双写的「写面」
    /// （旧任务字段面容不动，注解槽并行落值，spec D5）。宿主只做权限门 + 会话
    /// 存在性 + 参数形状校验后原样透传；键名语义归本插件（任务域键 `taskStatus` /
    /// `taskReason` 等），内核绝不解释。→ `{ok: true}`
    #[api("annotate")]
    fn annotate(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 设备派生视图：连接清单 = 在线判定 + 真实会话数 + 任务状态合并
    /// （spec D3「派生视图（在线判定 + 会话数 + 任务状态合并）」；替代宿主
    /// `get_connected_devices` 的硬编码 0）。原始事实（连接注册表 / 配对表 /
    /// 会话列表）全部来自宿主原语，本插件只做派生与组织。
    /// → `{connections: DerivedConnection[]}`
    #[api("devices-connect-list")]
    fn devices_connect_list() -> Result<serde_json::Value, String>;

    // ==================== 会话引擎下沉 P1：会话登记域读取面 ====================

    /// 全部会话的对外视图 → `{sessions: SessionInfoView[]}`（按 `createdAt, id` 稳定序）。
    /// 形状与宿主 `SessionInfoView` 逐字段一致（产出口在 `session::view`，有形状锁）。
    /// 入参 `{filter: "running"}` 可选：只返回需要关窗确认的会话（判据见 `session/ops`）。
    /// 入参 `{scope: "session"}` 可选：只返回终端会话面（无项目归属的行），
    /// 列表类调用方用它把项目运行挡在外面（判据见 `session::is_session_scope`）。
    #[api("session-list")]
    fn session_list(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 单个会话的对外视图；入参 `{sessionId}` → `SessionInfoView` | `null`（不在册）
    #[api("session-get")]
    fn session_get(draft: serde_json::Value) -> Result<Option<serde_json::Value>, String>;

    // ==================== 会话引擎下沉 P1-b：停止 / 输入写入（真源切换新增） ====================

    /// 停止会话：登记 `Stopping` + 发起 `host-pty.kill`（终态由 `pty:exit` 事件
    /// 收尾并广播 `SessionStopped`）。入参 `{sessionId}` → `{sessionId, stopped}`；
    /// 已终态 / 并发停止在途 → 幂等成功。
    #[api("session-close")]
    fn session_close(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 写入输入：`{sessionId, data?, specialKey?}`；`specialKey`（字符串，非空）时
    /// 除 Enter 外绕过提交行重建直接写字节（对齐内核 `send_special_key` 的不对称，
    /// 由 `keys.rs` 自译自写），Enter 仍把回车字节喂给重建器以建任务行；
    /// 默认走提交行重建 + 任务域观察。
    ///
    /// 注：wire 字段是 `specialKey`（组合串），不是布尔 `special`——旧文档宣称
    /// 布尔形，按文档发的 `special: true` 会被静默忽略（走 commit-line 重建，
    /// 改变特殊键输入语义），T-F16 已统一为字符串字段。
    #[api("session-input")]
    fn session_input(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    /// 一次性历史快照：`{sessionId, from}` → `{data, minOffset, snapshotOffset,
    /// historyBytes}`（websocket 业务下沉票 08 起宿主历史接口经本互调，宿主不再
    /// 直读会话输出环——插件用自己的 `session record.pty_id` 调 `ring-fetch`）。
    #[api("session-history")]
    fn session_history(draft: serde_json::Value) -> Result<serde_json::Value, String>;

    // ==================== 票 09b/09c：WS 会话控制词表分派 ====================

    /// WS 会话控制动作转发（宿主 `/ws/event` 旧 `Message::SessionControl` 协议的
    /// 声明式路由接线；动作词表解释在本插件 [`crate::ws_control`]）。
    ///
    /// 入参 `{action: <动作 JSON>, sourceDevice?}`（动作 JSON 与旧 wire 逐字同形，
    /// 如 `{"type":"start_session","config_id":"c1"}`）→ 响应动作 JSON
    /// （`null` = 无回包动作）。宿主不解动作语义：只做声明闸门 + 转发 + 回包信封。
    #[api("session-ws-control")]
    fn session_ws_control(params: serde_json::Value) -> Result<serde_json::Value, String>;
}

/// 终端会话中心插件 — 生命周期 + 状态命令 + pairing 互调 api
pub struct SessionPlugin;

/// 配对码状态（跨调用持久；wasip3 的 thread_local 是真 TLS，实例状态必须
/// static Mutex —— 教训见 devices 线 handoff §3）
static CURRENT_CODE: Mutex<Option<PairingCode>> = Mutex::new(None);

/// QR token 管理器状态（OnceLock：仅运行时首次访问初始化一次，返回 &'static）
static QR_MANAGER: OnceLock<QrTokenManager> = OnceLock::new();

impl SessionApi for SessionPlugin {
    fn pairing_code_generate(ttl: u64) -> Result<serde_json::Value, String> {
        pair_code_generate(ttl)
    }

    fn pairing_code_status() -> Result<Option<serde_json::Value>, String> {
        pair_code_status()
    }

    fn pairing_code_verify(code: String) -> Result<bool, String> {
        pair_code_verify(&code)
    }

    fn pairing_code_clear() -> Result<(), String> {
        *CURRENT_CODE
            .lock()
            .map_err(|e| format!("pairing code lock: {e}"))? = None;
        Ok(())
    }

    fn qr_code_generate(ttl: u64) -> Result<serde_json::Value, String> {
        qr_generate(ttl)
    }

    fn qr_code_status() -> Result<Option<serde_json::Value>, String> {
        qr_status()
    }

    fn qr_code_verify(token: String) -> Result<serde_json::Value, String> {
        qr_verify(&token)
    }

    fn qr_code_clear() -> Result<(), String> {
        qr_manager().clear();
        Ok(())
    }

    // ==================== 票 05：trust / consent 域 ====================

    fn trust_list() -> Result<serde_json::Value, String> {
        trust::list_via_host()
    }

    fn trust_revoke(id: String) -> Result<serde_json::Value, String> {
        trust::revoke_via_host(&id)
    }

    fn consent_decide(
        request: consent::model::ConsentRequest,
    ) -> Result<consent::model::ConsentDecision, String> {
        consent::ops::decide_consent_via_host(request)
    }

    // ==================== v32：组合式认证出口（ADR 0031 K6） ====================
    //
    // method → 既有实现映射表（spec §4.3.2：本票不新增形状定义，只固定映射）：
    // - pairing_code → `pairing/code.rs::PairingCode` + 本文件 pair_code_*（CURRENT_CODE
    //   状态机，与 /api/auth/pairing|verify 同源；一次性消耗语义一致）
    // - qr           → `pairing/qr.rs::QrTokenManager` + 本文件 qr_*（qr_manager() 状态机）
    // - biometric    → `auth_http/biometric.rs`（issue_challenge / verify_signature）
    // - jwt          → `auth_http/jwt.rs`（issue_device_token / verify_device_token，
    //   签发验签执行点留宿主 host-auth 原语，本端只做编排与文案映射）
    //
    // action 键接受 `action` / `phase` 两个拼写（spec 示例 A 用 action、示例 B 用
    // phase），取其一即可；未知 method / action 显性报错（不猜、不回退）。
    fn auth_grant(method: String, params: serde_json::Value) -> Result<serde_json::Value, String> {
        let action = params
            .get("action")
            .or_else(|| params.get("phase"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let str_field = |key: &str| {
            params
                .get(key)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        };
        match method.as_str() {
            "pairing_code" => match action.as_str() {
                "generate" => {
                    let ttl = params.get("ttl").and_then(|v| v.as_u64()).unwrap_or(60);
                    pair_code_generate(ttl)
                }
                "status" => Ok(pair_code_status()?.unwrap_or(serde_json::Value::Null)),
                "verify" => {
                    let code = str_field("code");
                    Ok(serde_json::json!({"valid": pair_code_verify(&code)?}))
                }
                "clear" => {
                    *CURRENT_CODE
                        .lock()
                        .map_err(|e| format!("pairing code lock: {e}"))? = None;
                    Ok(serde_json::json!({}))
                }
                other => Err(format!("auth-grant: unknown pairing_code action '{other}'")),
            },
            "qr" => match action.as_str() {
                "generate" => {
                    let ttl = params.get("ttl").and_then(|v| v.as_u64()).unwrap_or(60);
                    qr_generate(ttl)
                }
                "status" => Ok(qr_status()?.unwrap_or(serde_json::Value::Null)),
                "verify" => {
                    let token = str_field("token");
                    qr_verify(&token)
                }
                "clear" => {
                    qr_manager().clear();
                    Ok(serde_json::json!({}))
                }
                other => Err(format!("auth-grant: unknown qr action '{other}'")),
            },
            "biometric" => match action.as_str() {
                "challenge" => {
                    let fingerprint = str_field("fingerprint");
                    let nonce =
                        crate::auth_http::biometric::issue_challenge(&WasmHost, &fingerprint)?;
                    Ok(serde_json::json!(nonce))
                }
                "verify" => {
                    let fingerprint = str_field("fingerprint");
                    let nonce = str_field("challenge");
                    let signature = str_field("signature");
                    crate::auth_http::biometric::verify_signature(
                        &WasmHost,
                        &fingerprint,
                        &nonce,
                        &signature,
                    )
                }
                other => Err(format!("auth-grant: unknown biometric action '{other}'")),
            },
            "jwt" => match action.as_str() {
                "issue" => {
                    let sub = str_field("sub");
                    if sub.is_empty() {
                        return Err("auth-grant: jwt issue requires non-empty sub".to_string());
                    }
                    let device_name = str_field("deviceName");
                    let fingerprint = str_field("fingerprint");
                    let (token, expires_in) = crate::auth_http::jwt::issue_device_token(
                        &sub,
                        (!device_name.is_empty()).then_some(device_name.as_str()),
                        (!fingerprint.is_empty()).then_some(fingerprint.as_str()),
                    )?;
                    Ok(serde_json::json!({"token": token, "expires_in": expires_in}))
                }
                "verify" => {
                    let token = str_field("token");
                    crate::auth_http::jwt::verify_device_token(&token)
                }
                // v33（ADR 0033 D4）：轮换入场签发密钥——保留上一代用于宽限期验签，
                // 不撤销既有 token（撤销归撤销域）。宿主命令面经 `auth-method-invoke`
                // 零解析转发进来，不新增 method 登记。
                "rotate-key" => crate::auth_http::jwt::rotate_signing_key(),
                other => Err(format!("auth-grant: unknown jwt action '{other}'")),
            },
            other => Err(format!(
                "auth-grant: unknown method '{other}' (registered: pairing_code, qr, biometric, jwt)"
            )),
        }
    }

    // ==================== 票 08：会话配置域 ====================

    fn config_list() -> Result<serde_json::Value, String> {
        config::list_via_host()
    }

    fn config_upsert(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        config::upsert_via_host(draft)
    }

    fn config_delete(id: String) -> Result<bool, String> {
        config::delete_via_host(&id)
    }

    // ==================== 票 02：快捷指令域（第 4 域） ====================

    fn quick_actions_import(rows: serde_json::Value) -> Result<serde_json::Value, String> {
        quick_actions::import_via_host(rows)
    }

    // ==================== 2026-09-22 认证记录下沉：互调查询面 + 迁移导入 ====================

    fn auth_records_import(rows: serde_json::Value) -> Result<serde_json::Value, String> {
        auth_records::import_via_host(rows)
    }

    fn devices_list() -> Result<serde_json::Value, String> {
        auth_records::paired_list()
    }

    fn history_list(device_id: String) -> Result<serde_json::Value, String> {
        auth_records::history_list(&device_id)
    }

    fn connection_touch(fingerprint: String) -> Result<(), String> {
        auth_records::touch(&fingerprint)
    }

    fn connection_close(fingerprint: String) -> Result<(), String> {
        auth_records::close_open_connection(&fingerprint)
    }

    // ==================== 票 09：会话创建编排 ====================

    fn session_create(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        launch::create_via_host(&draft)
    }

    // ==================== 票 10：会话动作 ====================

    fn session_restart(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::restart_via_host(&draft)
    }

    fn session_remove(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::remove_via_host(&draft)
    }

    fn session_rename(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::rename_via_host(&draft)
    }

    fn session_resize(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::resize_via_host(&draft)
    }

    // ==================== 票 11：注解槽写面 + 设备派生视图 ====================

    fn annotate(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        let session_id = draft
            .get("sessionId")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "sessionId required".to_string())?;
        let key = draft
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "key required".to_string())?;
        let value = draft.get("value").and_then(|v| v.as_str()).unwrap_or("");
        devices::annotate_via_host(session_id, key, value)?;
        Ok(serde_json::json!({ "ok": true }))
    }

    fn devices_connect_list() -> Result<serde_json::Value, String> {
        devices::connect_list_via_host()
    }

    // ==================== 会话引擎下沉 P1：会话登记域读取面 ====================

    fn session_list(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        session::list_views_via_host(&draft)
    }

    fn session_get(draft: serde_json::Value) -> Result<Option<serde_json::Value>, String> {
        session_get_view(&draft)
    }

    // ==================== 会话引擎下沉 P1-b：停止 / 输入写入 ====================

    fn session_close(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::close_via_host(&draft)
    }

    fn session_input(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        session_input_write(&draft)
    }

    fn session_history(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        output::history_via_host(&draft)
    }

    // ==================== 票 09b/09c：WS 会话控制词表分派 ====================

    fn session_ws_control(params: serde_json::Value) -> Result<serde_json::Value, String> {
        let action = params
            .get("action")
            .cloned()
            .ok_or_else(|| "session-ws-control: missing action".to_string())?;
        let source_device = params
            .get("sourceDevice")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        ws_control::handle_action(&action, source_device.as_deref())
    }
}

// ==================== 命令面与互调 api 共享的入参解析（票 08） ====================

/// `{sessionId}` → 单会话对外视图（不在册 → `Ok(None)`）。
///
/// 互调 api（`session-get`）与插件命令面（`session.get`）**共用同一实现**：
/// 票 08 起插件前端不再经宿主 context API 取会话数据，改走自家命令通道，
/// 两条入口必须逐字同判据（缺 `sessionId` 显性报错，不静默返回空值）。
fn session_get_view(draft: &serde_json::Value) -> Result<Option<serde_json::Value>, String> {
    let session_id = draft
        .get("sessionId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "session-get: sessionId required".to_string())?;
    session::view_via_host(session_id)
}

/// `{sessionId, data?, specialKey?}` → 写输入回执（`{sessionId}`）。
///
/// 互调 api（`session-input`）与插件命令面（`session.input`）共用同一实现：
/// 缺 `sessionId` 显性报错；`data` 缺省为空串；票 06 起特殊键以组合串
/// （`specialKey`）下发、由本插件 `keys.rs` 自译自写并**绕过提交行重建**
/// （Enter 例外：仍喂回车字节给重建器以建任务行，见 `session::is_submit_key`），
/// 缺省则按普通输入处理（走提交行重建 + 任务域观察）。
fn session_input_write(draft: &serde_json::Value) -> Result<serde_json::Value, String> {
    let session_id = draft
        .get("sessionId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "session-input: sessionId required".to_string())?;
    let data = draft.get("data").and_then(|v| v.as_str()).unwrap_or("");
    let special_key = draft
        .get("specialKey")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty());
    session::input_via_pty(session_id, data, special_key)?;
    Ok(serde_json::json!({ "sessionId": session_id }))
}

// ==================== pairing 域核心（api 面与后续命令面共享同一状态源） ====================

/// 生成配对码（宿主 `PairingCode` serde 形状：code / created_at / expires_in 剩余秒）
fn pair_code_generate(ttl: u64) -> Result<serde_json::Value, String> {
    let now = pairing::jwt::now_secs();
    let code = PairingCode::generate_with_ttl_at(ttl, now);
    *CURRENT_CODE
        .lock()
        .map_err(|e| format!("pairing code lock: {e}"))? = Some(code.clone());
    serde_json::to_value(code).map_err(|e| format!("pairing code serialize: {e}"))
}

/// 当前配对码状态（过滤过期）→ null | 宿主 `PairingCode` 形状
fn pair_code_status() -> Result<Option<serde_json::Value>, String> {
    let now = pairing::jwt::now_secs();
    let guard = CURRENT_CODE
        .lock()
        .map_err(|e| format!("pairing code lock: {e}"))?;
    match guard.as_ref().filter(|c| !c.is_expired_at(now)) {
        Some(code) => serde_json::to_value(code)
            .map(Some)
            .map_err(|e| format!("pairing code serialize: {e}")),
        None => Ok(None),
    }
}

/// 验证配对码（一次性：成功即消耗；过期顺带清除）→ valid 布尔
fn pair_code_verify(input: &str) -> Result<bool, String> {
    let mut guard = CURRENT_CODE
        .lock()
        .map_err(|e| format!("pairing code lock: {e}"))?;
    let now = pairing::jwt::now_secs();
    let valid = match guard.as_ref() {
        Some(code) => {
            let ok = code.verify_at(input, now);
            if ok {
                *guard = None; // 成功即消耗（宿主 verify_and_consume 语义）
            } else if code.is_expired_at(now) {
                *guard = None; // 过期顺带清除（宿主语义）
            }
            ok
        }
        None => false,
    };
    Ok(valid)
}

/// 生成 QR token → `{token, ttl, remaining}`
fn qr_generate(ttl: u64) -> Result<serde_json::Value, String> {
    let manager = qr_manager();
    let token = manager.generate(ttl)?;
    // 刚生成的 token 必须活跃：若管理器实现异常（生成即不可见），显性报错而不
    // abort 整个插件（非测试路径 expect 会把 WASM 插件 trap）
    let (_, ttl, remaining) = manager
        .get_active()
        .ok_or_else(|| format!("qr token generate produced no active token (ttl={ttl})"))?;
    Ok(serde_json::json!({ "token": token, "ttl": ttl, "remaining": remaining }))
}

/// 当前 QR token 状态（过滤过期/已用）→ null | `{token, ttl, remaining}`
fn qr_status() -> Result<Option<serde_json::Value>, String> {
    let active = qr_manager().get_active();
    Ok(active.map(|(token, ttl, remaining)| serde_json::json!({ "token": token, "ttl": ttl, "remaining": remaining })))
}

/// 验证 QR token（一次性：成功即清除）→ `{valid, reason?}`
fn qr_verify(input: &str) -> Result<serde_json::Value, String> {
    match qr_manager().verify(input) {
        Ok(()) => Ok(serde_json::json!({ "valid": true })),
        Err(e) => Ok(serde_json::json!({ "valid": false, "reason": e.message() })),
    }
}

/// 端点句柄 → 路径（list-endpoints 缓存；句柄为宿主登记值，插件侧不可预测）
///
/// 缓存命中零宿主调用（每帧仅 HashMap 查询）；miss 时刷新一次缓存再查
/// （端点注册/注销后首次帧自动收敛）。解析失败 → `None`（调用方回退
/// session-control 分派，不丢帧）。
fn resolve_endpoint_path(endpoint_id: &str) -> Option<String> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, String>>> =
        std::sync::OnceLock::new();
    let cache = CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Some(path) = cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(endpoint_id)
    {
        return Some(path.clone());
    }
    let listed = WasmHost.ws_list_endpoints().ok()?;
    let entries: serde_json::Value = serde_json::from_str(&listed).ok()?;
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    for entry in entries.as_array()?.iter() {
        let id = entry.get("endpointId")?.as_str()?.to_string();
        let path = entry.get("path")?.as_str()?.to_string();
        guard.insert(id, path);
    }
    guard.get(endpoint_id).cloned()
}

impl WasmPlugin for SessionPlugin {
    const ID: &'static str = "com.wasmnest.bedcode";

    fn manifest() -> PluginManifest {
        // ADR-0005 单一真源：plugin.json（与 `#[plugin_api]` 防漂移比对同一份）
        serde_json::from_str(include_str!("../../plugin.json"))
            .expect("plugin.json must be valid PluginManifest")
    }

    /// 声明端点的入站帧（events-ws 服务端域回调）——宿主仅转发原始帧，按端点
    /// 路径分派给对应协议域：`terminal` → [`crate::ws_terminal`]（终端流，票 04），
    /// `session-control` → [`crate::ws_control`]（动作词表）。
    /// 端点句柄 → 路径经 [`resolve_endpoint_path`] 解析（句柄由宿主登记，
    /// 插件自 list-endpoints 缓存）。
    fn on_ws_client_message(
        endpoint_id: &str,
        client_id: &str,
        kind: &str,
        payload: &[u8],
    ) -> anyhow::Result<()> {
        // 显式匹配两个已知端点路径；未知路径 / 解析失败 → 显性报错（fail-closed）：
        // 旧实现 `_` 兜底把**任何**未解析端点（含终端端点解析失败时）送进
        // ws_control 的 JSON 控制帧解析器——终端帧是裸二进制 PTY 字节，被当
        // JSON 解析可误解析/误解，未知端点的控制帧也被照单全收
        match resolve_endpoint_path(endpoint_id).as_deref() {
            Some(crate::ws_terminal::ENDPOINT_PATH) => {
                crate::ws_terminal::on_client_message(endpoint_id, client_id, kind, payload)
            }
            // 控制端点路径字面量与 plugin.json 声明一致（ws_control 未抽常量，
            // 与 ws_terminal::ENDPOINT_PATH 同源清单）
            Some("session-control") => {
                ws_control::on_client_message(endpoint_id, client_id, kind, payload)
            }
            Some(other) => Err(anyhow::anyhow!(
                "ws terminal: unknown endpoint path '{other}' (endpoint_id={endpoint_id}) — frame dropped"
            )),
            None => Err(anyhow::anyhow!(
                "ws terminal: endpoint path unresolvable (endpoint_id={endpoint_id}) — frame dropped"
            )),
        }
    }

    fn activate() -> anyhow::Result<()> {
        let host = WasmHost;
        host.log_info("WasmNest plugin activated");
        // 订阅互调请求 topic（宏生成）：`wasmnest.api.<api>` 逐个订阅，宿主去重幂等
        SessionApiDispatcher::register()?;
        // v32（ADR 0031 K1）的注册调用在**本函数末尾**（就位 = 激活全部成功），
        // 理由见末尾注释。
        // v33（ADR 0033）：入场密钥的真源在本插件。activate 期做两件事：
        // ① 清理 ADR 0033 之前的**死**密钥行（`jwt.key`）——迁移前本插件就在写
        //    它，但生产签发走宿主代签，故它零生产调用点；D1 之后签发权归本插件，
        //    新真源是密钥环（`jwt.keyring`），这行是不可达的旧密钥材料；
        // ② 读回密钥环（首启生成）——**失败阻断激活**（F4 fail-visible）。
        //    禁止降级为 warn 继续：那会让中心在没有可用入场密钥的情况下对外服务，
        //    表现为「配对时看着成功、之后一律连不上」，比直接失败难排障得多。
        match pairing::keys::purge_legacy_key_from_host_auth() {
            Ok(true) => host.log_info("retired jwt.key secret purged (superseded by keyring)"),
            Ok(false) => {}
            Err(e) => host.log_warn(&format!("retired jwt.key purge failed (harmless): {}", e)),
        }
        let keyring = pairing::keys::keyring_from_host_auth()
            .map_err(|e| anyhow::anyhow!("auth keyring unavailable at activate: {e}"))?;
        host.log_info(&format!(
            "device token signing key ready from plugin-owned keyring (kid {}, len {})",
            keyring.active_kid(),
            keyring.signing_key().map(|k| k.len()).unwrap_or(0)
        ));
        // 票 16（spec D5）：私有库表名前缀统一迁移——**必须在任何建表之前**跑。
        // 顺序是本票唯一的静默风险点：先建后改会让统一名以空表先占位，迁移因
        // 「新旧名同时存在」跳过该条，旧表里的真实数据留在无人读的名字下（现象是
        // 升级后列表变空而不是报错）。失败只降级：不改名则各域仍按旧名读写
        // （票 15 的实现已随旧名建表），产品面可用但命名不统一，warn 留痕。
        match schema::migrate_via_host() {
            Ok(report) => {
                if !report.renamed.is_empty() {
                    host.log_info(&format!(
                        "private schema renamed to domain prefixes: {:?} (indexes dropped: {})",
                        report.renamed, report.indexes_dropped
                    ));
                }
                if !report.ambiguous.is_empty() {
                    host.log_warn(&format!(
                        "private schema has both legacy and prefixed names, untouched: {:?} \
                         (需人工判定合并方向，见票 16)",
                        report.ambiguous
                    ));
                }
            }
            Err(e) => host.log_warn(&format!(
                "private schema prefix migration failed (names left as-is): {}",
                e
            )),
        }
        // 票 08：配置真源在本插件私有库——建表（幂等）。
        //
        // **失败不阻断激活**（与上方密钥探活同口径，D7 故障隔离）：配置存储不可用时
        // 只降级配置面——配对 / 信任 / 同意 / auth-policy 必须照常工作，不能让一个
        // 「私有库建不出来」把整个插件（连带认证路径）打成 Degraded。宿主侧对此有
        // 降级轨兜底（命令面回落主库投影，见 spec 票 08 §4），故配置面故障 ≠ 产品面故障。
        //
        // **v24**：legacy 迁移通道（host-session config-list/get 读取面）随
        // `session_configs` 表退役删除——私有库即真源，无迁移步骤。
        match config::ensure_schema_via_host() {
            Ok(()) => host.log_info("session config store ready (no legacy migration; private store is source of truth)"),
            Err(e) => host.log_warn(&format!(
                "session config schema init failed at activate (config face degraded): {}",
                e
            )),
        }
        // ADR 0003 容器迁移（issue #23）：`sessions` → `runs`（补容器列）、
        // `session_configs` → `projects`（同目录同执行环境合并）、运行归属回填、
        // 无主运行丢弃、任务队列绑定键补列。
        //
        // **顺序**：在表名统一迁移之后（`task_*` 已是新名）、各域 `ensure_schema`
        // 之前——先建 `runs` 会让重命名被跳过，旧 `sessions` 数据永久留在无人读的
        // 名字下（现象是「升级后项目里一条运行都没有」）。
        //
        // **失败口径**：配置表可能因上一段降级而未建（此时 `configs()` 返回空，
        // 迁移把全部运行判成无主并删除——这是最坏结果）。因此迁移失败**不阻断**
        // 激活（配对 / 认证必须可用），但必须 warn 到位；而「配置面不可用」本身
        // 已在上一步 warn 过，排障时两条日志连起来读。
        match project::migrate_via_host() {
            Ok(report) => {
                if report.changed() {
                    host.log_info(&format!(
                        "project container migration: renamed={:?} projectsCreated={} runsAttributed={} runsDropped={:?} tasksBound={} tasksUnbound={}",
                        report.renamed,
                        report.projects_created.len(),
                        report.runs_attributed,
                        report.runs_dropped,
                        report.tasks_bound,
                        report.tasks_unbound
                    ));
                } else {
                    host.log_debug("project container migration: nothing to do");
                }
                if !report.ambiguous.is_empty() {
                    host.log_warn(&format!(
                        "project container migration: both legacy and new table names present, untouched: {:?}",
                        report.ambiguous
                    ));
                }
                if !report.skipped_configs.is_empty() {
                    host.log_warn(&format!(
                        "project container migration: config(s) without workingDir cannot form a project, their runs were dropped: {:?}",
                        report.skipped_configs
                    ));
                }
                if !report.runs_unattributed.is_empty() {
                    host.log_warn(&format!(
                        "project container migration: config store unavailable, {} run(s) kept unattributed: {:?}",
                        report.runs_unattributed.len(),
                        report.runs_unattributed
                    ));
                }
            }
            Err(e) => host.log_warn(&format!(
                "project container migration failed (runs stay unattributed; project face degraded): {}",
                e
            )),
        }
        match project::ensure_schema_via_host() {
            Ok(()) => host.log_info("project store ready (private table projects)"),
            Err(e) => host.log_warn(&format!(
                "project schema init failed at activate (project face degraded): {}",
                e
            )),
        }
        // 会话引擎整体下沉 P1-b（`.scratch/2026-09-23-session-engine-downsink`）：
        // 运行表建表（幂等）+ 进程启动对账（把上一进程遗留的非终态运行收敛到
        // Error 并清空 PTY 句柄——句柄是进程内存，行是历史，理由见 session 模块文档）。
        //
        // **P1-b 起失败必须阻断激活**：本域已是会话真源，建表失败 = 会话面不可用，
        // 继续激活只会让创建 / 停止 / 输入全线报「存储不可用」的半生不熟状态——
        // 显性失败让宿主把插件标记为不可用，用户路径立刻可见（不再降级镜像）。
        session::ensure_schema_via_host().map_err(|e| {
            anyhow::anyhow!(
                "session registry schema init failed at activate (session face unavailable): {e}"
            )
        })?;
        host.log_info(
            "run registry store ready (private tables runs / session_annotations / run_events / permission_audit)",
        );
        // 票 02：快捷指令域（第 4 域）建表（幂等）。与配置面同口径——失败只降级
        // 快捷指令面：配对 / 信任 / 会话 / 任务必须照常工作。迁移数据由宿主侧
        // handoff（quick_actions_migration）经互调 api 推送，不在此拉取。
        match quick_actions::ensure_schema_via_host() {
            Ok(()) => host.log_info("quick action store ready (private table quick_actions)"),
            Err(e) => host.log_warn(&format!(
                "quick action schema init failed at activate (quick action face degraded): {}",
                e
            )),
        }
        // 2026-09-22 认证记录下沉：认证记录域（配对设备 + 连接历史）建表（幂等）。
        // 与配置面同口径——失败只降级认证记录域：配对 / 信任 / 认证链按「无记录」
        // 降级（撤销是唯一显式拒绝信号，读取失败从宽放行），不阻断激活（D7）。
        // 存量数据由宿主侧 handoff（auth_records_migration）经互调 api 推送，不在此拉取。
        match auth_records::ensure_schema_via_host() {
            Ok(()) => host.log_info(
                "auth records store ready (private tables auth_pairings / auth_connection_history)",
            ),
            Err(e) => host.log_warn(&format!(
                "auth records schema init failed at activate (auth records face degraded): {}",
                e
            )),
        }
        // 任务域建表（幂等，六张表：task_history / task_session_mapping /
        // task_session_settings / task_queue / task_preset / task_scheduled）。
        // 与配置面同口径——失败只降级任务域：配对 / 信任 / 会话面必须照常工作
        // （D7 故障隔离，不让任务表建不出来把整个插件连带认证路径打成 Degraded）。
        match task::ensure_schema_via_host(&host) {
            Ok(()) => host.log_info(
                "task domain schema ready (task_history / task_session_mapping / \
                 task_session_settings / task_queue / task_preset / task_scheduled)",
            ),
            Err(e) => host.log_warn(&format!(
                "task domain schema init failed at activate (task face degraded): {}",
                e
            )),
        }
        // Agent 池建表（幂等，一张表：agent_profiles）。池不可用只降级编排的选人面；
        // 命令缺表会显性报错，不影响会话核心。
        match agent_pool::ensure_schema() {
            Ok(()) => host.log_info("agent pool schema ready (agent_profiles)"),
            Err(e) => host.log_warn(&format!(
                "agent pool schema init failed at activate (orchestration agents degraded): {}",
                e
            )),
        }
        // 编排域建表（幂等，四张表：orchestrations / orchestration_nodes /
        // orchestration_events / orchestration_evidence）。失败只降级编排域（D7），
        // 不阻断会话核心；tick 定时器仍在下方注册，缺表会以命令错误显性暴露。
        match orchestration::ensure_schema() {
            Ok(()) => host.log_info(
                "orchestration schema ready (orchestrations / orchestration_nodes / \
                 orchestration_events / orchestration_evidence)",
            ),
            Err(e) => host.log_warn(&format!(
                "orchestration schema init failed at activate (orchestration degraded): {}",
                e
            )),
        }
        // 编排恢复对账：只标失败 / 暂停，不重发 prompt（设计不变量 10）。
        orchestration::recover_on_activate();
        // 任务域启动恢复（与下方定时域 recover_creating_jobs 互补）：上一进程遗留的
        // 运行中任务行（in_progress / asking / retrying）与未终结队列项（pending /
        // waiting / executing）所属会话已随进程销毁（会话表刚被清空、agent 进程已死），
        // 新进程里不会再有任何终态推送——不收敛就会永久悬挂：历史页长期显示「重试中」、
        // has_active_task 恒真把整个队列堵死（后续任务永不下发）、定时任务的会话回收
        // 也不再触发。放在建表之后（表不在就无从更新）、定时器注册之前。
        match task::state::recover_running_tasks_on_restart(&host) {
            Ok(r) if r.sessions > 0 => host.log_warn(&format!(
                "task recovery at activate: {} orphan session(s) converged ({} running \
                 task(s) and {} queue item(s) -> interrupted)",
                r.sessions, r.tasks, r.queue_items
            )),
            Ok(_) => host.log_debug("task recovery at activate: no stale running task"),
            Err(e) => host.log_warn(&format!(
                "task recovery at activate failed (task face degraded): {}",
                e
            )),
        }
        // 票 16 启动恢复（ADR 0003）：上次进程退出前处于 creating 态的定时任务，其
        // 会话已随进程销毁、Created 事件永不到达（新进程的会话不属于该任务），
        // 直接终结避免永久卡死。放在建表之后、定时器注册之前（表不在就无从更新）。
        match task::scheduled::recover_creating_jobs(&host) {
            Ok(count) if count > 0 => host.log_warn(&format!(
                "recover_creating_jobs: {} job(s) marked failed (session lost on restart)",
                count
            )),
            Ok(_) => host.log_debug("recover_creating_jobs: no interrupted scheduled job"),
            Err(e) => host.log_warn(&format!(
                "scheduled job recovery failed at activate (scheduled face degraded): {}",
                e
            )),
        }

        // 票 03（会话引擎下沉）：**不再注册宿主的两条观察面**。
        //
        // 历史形态是插件在 activate 里调 `host-session.lifecycle-register` /
        // `input-register`，宿主把「会话生命周期」与「用户提交的输入行」回调回来。
        // P1-b 真源下沉后这两条通道的**生产流量已归零**：创建/终态由本插件自驱
        // （`launch::spawn_session` 先行 Creating/Created、`<owner>::pty:exit` 驱动终态），
        // 提交行重建在本域 `session::input_via_pty` 内完成——回调只剩宿主内核直连路径
        // （测试）能触发。宿主侧的注册表 / 派发点 / 内核逐帧输入修饰链随票 03 一并删除，
        // 留着「代码在、永远不触发」正是下一处断链的种子。
        //
        // 导出面（`events.on-session-lifecycle` / `events.on-input-submitted` /
        // `terminal-hooks`）在 WIT 里**只登记不动**：interface 级删除与 ABI bump
        // 统一在票 10 定稿（契约硬约束只 bump 一次）。

        // 会话引擎下沉 P1-b：订阅本属主私有 PTY 退出事件（`<owner>::pty:exit`）——
        // 会话终态（自然退出 / kill）由该事件驱动（见 `session::on_pty_exit`）。
        // **失败必须阻断激活**：订阅不到 = 会话终态收尾失效（会话永久卡 Running
        // / Stopping，任务域同步卡 in_progress）——这是真源能力，不是可降级面。
        host.bus_subscribe(&wasmnest_plugin_api::host::pty_event_topic(
            wasmnest_plugin_api::host::PTY_EXIT,
            Self::ID,
        ))
        .map_err(|e| {
            anyhow::anyhow!("pty exit subscription failed (session lifecycle driver): {e}")
        })?;
        host.log_info("pty exit event subscribed (session lifecycle driver)");

        // P2：订阅输出可用通知（`<owner>::pty:output`，宿主限频唤醒）——把「空闲期
        // 新输出到达」的感知延迟从轮询档位（250 ms）压到毫秒级。它是**加速器而非真源**
        // （通知可被限频合并 / 队列满丢弃），前端轮询 + resync 仍是唯一正确性兜底，
        // 故订阅失败只降级为「退回纯轮询」，不阻断激活（与上方 pty:exit 的强弱档不同）。
        match host.bus_subscribe(&wasmnest_plugin_api::host::pty_event_topic(
            wasmnest_plugin_api::host::PTY_OUTPUT,
            Self::ID,
        )) {
            Ok(()) => host.log_info(
                "pty output notify subscribed (rate-limited wakeup; polling remains fallback)",
            ),
            Err(e) => host.log_warn(&format!(
                "pty output notify subscription failed (falls back to polling): {e}"
            )),
        }

        // 票 04：订阅 WS 终端连接的断开事件（`<owner>::ws:client-disconnect`）——
        // 摘除该连接的终端订阅态。**失败必须阻断激活**：订不到 = 断开后订阅
        // 状态残留（幽灵订阅继续 drain 已断开的客户端，发送失败刷屏）。
        host.bus_subscribe(&wasmnest_plugin_api::host::ws::ws_event_topic(
            wasmnest_plugin_api::host::ws::WS_CLIENT_DISCONNECT,
            Self::ID,
        ))
        .map_err(|e| {
            anyhow::anyhow!("ws client-disconnect subscription failed (ws terminal cleanup): {e}")
        })?;
        host.log_info("ws client-disconnect event subscribed (ws terminal cleanup)");

        // 票 07：订阅 WS 端点连接接入事件（`<owner>::ws:client-connect`）——
        // 设备派生事件（emit `device:connected`）与认证记录 touch 由本插件自驱
        // （连接身份经 `connection-context` 脱敏解析，凭据不出宿主）。
        // **失败必须阻断激活**：订不到 = 设备事件缺失（前端在线提示与认证记录
        // last_seen / connect_count 停滞）——这是真源能力，不是可降级面。
        host.bus_subscribe(&wasmnest_plugin_api::host::ws::ws_event_topic(
            wasmnest_plugin_api::host::ws::WS_CLIENT_CONNECT,
            Self::ID,
        ))
        .map_err(|e| {
            anyhow::anyhow!("ws client-connect subscription failed (device derivation): {e}")
        })?;
        host.log_info("ws client-connect event subscribed (device derivation & auth records)");

        // 宿主对同一插件只保留一个定时器，重复注册会中止旧句柄。任务域与编排域
        // 各自注册会互相顶掉，故统一注册一次 `bedcode.tick`：回调内按域独立执行，
        // 单域失败只降级本域，不中断另一域与终端兜底 drain。
        match host.timer_register(tick::TICK_INTERVAL_SECS, tick::TICK_COMMAND) {
            Ok(()) => host.log_info(&format!(
                "unified tick timer registered: interval={}s",
                tick::TICK_INTERVAL_SECS
            )),
            Err(e) => host.log_warn(&format!(
                "unified tick timer registration failed (task and orchestration schedulers degraded): {}",
                e
            )),
        }

        // ABI v29（HTTP 路由代码注册下沉）：activate 期注册自身全部 HTTP 路由
        // （业务别名 + 任务域内部路径 + sessions REST + terminal-bg）。
        // 单条失败只 warn（该路由 404 可见，不把整个插件打成 Error——D7 故障隔离）。
        // issue #6 切换：认证七端点已随中心迁出（由 `com.wasmnest.auth-center`
        // 注册 `/api/auth/*`）；本插件不再登记任何认证路由，也不再注册认证中心。
        http_routes::register_all(&host);

        // Agent 管理域（原 agent-hub 并入）激活：授权/建表失败不阻断整体激活
        // （会话核心域独立可用），错误留痕 fail-visible。
        if let Err(e) = hub::activate(&host) {
            host.log_error(&format!(
                "agent hub activate failed (agent management degraded): {e}"
            ));
        }

        // T18：把本地 relay 配置迁移到网络配置中心（中心已有值则不覆盖）。
        // **失败不阻断激活**：迁移只是补空，失败时本地键仍是可用的缓存；结果写入
        // `network.relay.migration`，设置页据此显性提示「需重新导入」。
        match relay_center::migrate_on_activate() {
            Ok(status) => {
                let state = status
                    .get("state")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown");
                if state == "failed" {
                    host.log_warn(&format!(
                        "relay config migration to net-config failed (local cache retained): {status}"
                    ));
                } else if state != "none" {
                    host.log_info(&format!("relay config migration to net-config: {state}"));
                }
            }
            Err(e) => host.log_warn(&format!(
                "relay config migration skipped (net-config centre unavailable): {e}"
            )),
        }

        // T18：把本业务自注册进网络配置中心的 WAN 注册表（缺则建、有则不覆盖）。
        // **失败不阻断激活**：注册只是登记外网接入意图，失败留痕、下次 activate 重试；
        // 成功是终态（记入 KV），不重复发起互调。
        match relay_center::register_wan_on_activate() {
            Ok(status) => {
                let state = status
                    .get("state")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown");
                if state == "failed" {
                    host.log_warn(&format!(
                        "wan registry self-registration failed (will retry): {status}"
                    ));
                } else {
                    host.log_info(&format!("wan registry self-registration: {state}"));
                }
            }
            Err(e) => host.log_warn(&format!(
                "wan registry self-registration skipped (net-config centre unavailable): {e}"
            )),
        }

        host.log_info(
            "WasmNest plugin activated (auth center role moved to com.wasmnest.auth-center)",
        );
        Ok(())
    }

    fn deactivate() -> anyhow::Result<()> {
        let host = WasmHost;
        host.log_info("WasmNest plugin deactivated");
        // 隧道暴露面属于本插件：停用即撤规则，否则宿主侧租约 / relay 预留 /
        // 对等面 listener 会一直挂到进程退出（H1）。失败只留痕（实例即将销毁，
        // 不把停用流程打红）；成功时 `tunnel_unexpose` 会释放 net.tunnel 租约。
        match tunnel::unexpose_via_host() {
            Ok(true) => host.log_info("Tunnel expose rule revoked on deactivate"),
            Ok(false) => {}
            Err(e) => host.log_error(&format!("Tunnel expose cleanup on deactivate failed: {e}")),
        }
        // ABI v29：路由回收依赖宿主停用 purge（同 host-websocket 先例）；
        // 此处留痕 + 状态自清（双保险）
        http_routes::unregister_all(&host);
        // 票 15：插件停用时撤离所有项目的 Agent 集成（与旧插件同语义）——残留集成
        // 在插件停用后仍会被 agent 调用，指向已停止的端点。
        let result = task::hooks::cleanup_all_agent_integrations(&host);
        host.log_info(&format!(
            "Agent integration cleanup on deactivate: cleaned={}, skipped={}, failed={}",
            result.cleaned, result.skipped, result.failed
        ));
        // 票 04：清空 WS 终端订阅态（插件停用不残留连接级状态；连接由宿主
        // 按属主回收关闭）
        ws_terminal::purge_all();
        // 票 07：清空设备接入期记忆（连接由宿主按属主回收关闭，断开事件可能
        // 不再投递；记忆不跨生命周期，避免重启后误关旧连接）
        devices_events::clear_connected();
        // Agent 管理域（原 agent-hub 并入）停用：清在途归属，终止在途安装/引导进程
        hub::deactivate(&host);
        Ok(())
    }

    /// 认证策略导出（票 05 随 trust 自认证中心搬入）：宿主 server 中间件验签后
    /// 取本插件策略。结构/claims/时效策略 + 信任撤销检查（见 `policy` 模块）；
    /// 默认拒绝由 SDK 提供，本插件覆盖为真实策略。
    fn verify_device_token_policy(token: &str) -> Result<String, String> {
        policy::verify_device_token(token)
    }

    /// 总线消息入口：互调请求先经宏生成的分派器（命中 api topic 则处理并回复）；
    /// 本属主私有 `pty:exit` 事件（会话终态驱动）在此分流处理。
    fn on_message(msg: &BusMessage) -> anyhow::Result<()> {
        // pty:exit（引擎按属主投递；topic = `<owner>::pty:exit`，payload
        // `{ ptyId, reason, exitCode? }` camelCase）→ 会话终态收尾
        if msg.topic
            == wasmnest_plugin_api::host::pty_event_topic(
                wasmnest_plugin_api::host::PTY_EXIT,
                Self::ID,
            )
        {
            let pty_id = msg
                .payload
                .get("ptyId")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let reason = msg
                .payload
                .get("reason")
                .and_then(|v| v.as_str())
                .unwrap_or("stopped")
                .to_string();
            let exit_code = msg
                .payload
                .get("exitCode")
                .and_then(|v| v.as_i64())
                .map(|c| c as i32);
            if !pty_id.is_empty() {
                // 票 04 + #12B：数据面先行——WS 终端收尾（尾帧有界取净 +
                // session_stopped 停止帧）先于会话终态收尾，控制面
                // `session:stopped` 广播在两帧之后才发出（移动端据此把
                // 「在途尾帧被丢弃」收敛为「先落屏再停止」；跨通道仍无
                // 强序，移动端另有宽限窗兑底）
                if let Some(session_id) = session::session_id_by_pty(&pty_id) {
                    ws_terminal::on_session_terminated(&session_id, &reason, exit_code);
                }
                session::on_pty_exit(&pty_id, &reason, exit_code);
            }
            return Ok(());
        }
        // pty:output（P2 宿主限频唤醒；payload `{ ptyId }`，只提示「环有新字节」）→
        // ① 前端事件（终端组件据此立即拉一轮；字节仍走 `session.output.pull` 拉取）
        // ② **移动端 WS 连接**（`drain_session`）：此前只有插件自己的前端被唤醒，
        //    移动端拿不到 → 空闲期首个字节只能等 1s 调度 tick。同一份限频唤醒
        //    （≥50ms 一条）对两条消费路径都成立，无需新增通道。
        if msg.topic
            == wasmnest_plugin_api::host::pty_event_topic(
                wasmnest_plugin_api::host::PTY_OUTPUT,
                Self::ID,
            )
        {
            if let Some(session_id) = output::on_pty_output(&msg.payload) {
                ws_terminal::drain_session(&session_id);
            }
            return Ok(());
        }
        // ws:client-connect（属主私有 topic，票 07）：设备派生事件与认证记录 touch
        // 由本插件自驱（连接身份经 connection-context 脱敏解析，凭据不出宿主）。
        // payload `{ endpointId, clientId, addr, authenticated }` camelCase。
        if msg.topic
            == wasmnest_plugin_api::host::ws::ws_event_topic(
                wasmnest_plugin_api::host::ws::WS_CLIENT_CONNECT,
                Self::ID,
            )
        {
            let endpoint_id = msg
                .payload
                .get("endpointId")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let client_id = msg
                .payload
                .get("clientId")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            // 广播端点缓存的 clientCount 是快照：客户端接入后必须失效，否则
            // 「缓存记 0 但客户端已连上」会让后续事件永久静默（不可自愈）
            ws_events::invalidate_endpoint_cache();
            if !endpoint_id.is_empty() && !client_id.is_empty() {
                devices_events::on_client_connected(&endpoint_id, &client_id);
            }
            return Ok(());
        }
        // ws:client-disconnect（属主私有 topic，票 04/07）：摘除该连接的终端订阅态
        // （不残留连接级任务/状态）+ 设备派生事件与认证记录 close（票 07 自驱）。
        // 连接 id 在 payload `clientId`。
        if msg.topic
            == wasmnest_plugin_api::host::ws::ws_event_topic(
                wasmnest_plugin_api::host::ws::WS_CLIENT_DISCONNECT,
                Self::ID,
            )
        {
            if let Some(client_id) = msg.payload.get("clientId").and_then(|v| v.as_str()) {
                // 同 client-connect：客户端数变化后广播缓存失效（归零即静默）
                ws_events::invalidate_endpoint_cache();
                ws_terminal::on_client_disconnect(client_id);
                let endpoint_id = msg
                    .payload
                    .get("endpointId")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string();
                if !endpoint_id.is_empty() {
                    devices_events::on_client_disconnected(&endpoint_id, client_id);
                }
            }
            return Ok(());
        }
        SessionApiDispatcher::dispatch::<Self>(msg)?;
        Ok(())
    }

    /// 进程完成回调（hub 域）：按 run_id 归属消费安装/引导/探测/Skills/用量扫描；
    /// 非 hub 的 run_id 放行（默认实现为空，转发后语义不变）。
    fn on_process_done(
        event: &wasmnest_plugin_api::events::ProcessDoneEvent,
    ) -> anyhow::Result<()> {
        hub::on_process_done(event)
    }

    // v27（票 10）：`on_session_lifecycle` / `on_input_submitted` 两个导出已随
    // WIT 面退役（宿主派发源在票 03 就没了）。原先两条回调上的动作在**生产路径**
    // 上早已由本插件自驱覆盖，逐条对应关系：
    //   Created  → `launch::spawn_session`（`flush_pending_restart` +
    //              `task::scheduled::handle_session_created`）；
    //   Stopped  → `session::on_pty_exit`（`interrupt_running_tasks_on_session_end`）；
    //   提交行    → `session::input_via_pty`（`task::state::handle_submitted_input`）；
    //   状态对账  → `session::note_status`（本地登记域内部调用）。
    // 因此删除不是能力收窄：等价逻辑仍在，只是不再经宿主回调绕一圈。

    fn invoke_command(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        match name {
            // 状态命令：宿主闭环测试据此断言产物可加载可激活、manifest 声明生效
            "session.status" => {
                let manifest = Self::manifest();
                Ok(serde_json::json!({
                    "plugin": Self::ID,
                    "version": env!("CARGO_PKG_VERSION"),
                    "domains": ["pairing", "trust", "consent", "config", "project", "session", "devices", "environment", "task"],
                    "permissions": manifest.permissions,
                    "api": manifest.api,
                    // P1 双写期诊断：会话登记域镜像规模（读取失败只降级该字段）
                    "sessionRegistry": session::diagnostics_via_host(),
                }))
            }

            // 宿主统一定时回调（内部命令，不进入对外命令面）：
            // 任务域、编排域与终端兜底 drain 在同一 tick 内各自独立执行。
            "bedcode.tick" => tick::handle_tick(args),

            // ==================== 票 05 命令面（authoring 期桥接与闭环测试入口） ====================
            // 与互调 api 面共享同一实现（`*_via_host`）：宿主命令面未来经 api 转发，
            // 命令面保留供宿主闭环测试与调试直调。

            // 统一信任视图 → {devices, peerError}（issue #6：真源改指认证中心）
            "session.trust.list" => auth_center_client::trust_list().map_err(anyhow::Error::msg),

            // 撤销统一条目 {id} → {removed, kind}（认证中心统一裁决 pairing / peer）
            "session.trust.revoke" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("id required"))?;
                auth_center_client::trust_revoke(id).map_err(anyhow::Error::msg)
            }

            // 首连确认决策：args 即 ConsentRequest（camelCase wire）；决策真源在认证中心
            "session.consent.decide" => {
                let request: consent::model::ConsentRequest = serde_json::from_value(args)
                    .map_err(|e| anyhow::anyhow!("invalid consent request: {}", e))?;
                let decision =
                    auth_center_client::consent_decide(request).map_err(anyhow::Error::msg)?;
                serde_json::to_value(decision)
                    .map_err(|e| anyhow::anyhow!("decision serialize: {}", e))
            }

            // ==================== 票 08 命令面（配置真源在插件私有库） ====================
            // 宿主命令面（create/list/get/delete/update）改薄转发到这三条；
            // 命令面同时供宿主闭环测试直调（不经总线）。

            // 配置列表 → SessionConfig[]（camelCase）
            "session.config.list" => config::list_via_host().map_err(anyhow::Error::msg),

            // 配置写入 {id?, name?, environment?, wslDistro?, workingDir?, command?, autoStart?}
            // → 写入后的完整配置；未知 id 显性报错
            "session.config.upsert" => config::upsert_via_host(args).map_err(anyhow::Error::msg),

            // 配置删除 {id} → {removed}
            "session.config.delete" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("id required"))?;
                config::delete_via_host(id)
                    .map(|removed| serde_json::json!({ "removed": removed }))
                    .map_err(anyhow::Error::msg)
            }

            // ==================== 票 13 命令面（会话页前端取数） ====================
            // 会话页迁入本插件前端（P3）：创建 / 停止 / 环境事实三条命令面无互调 api
            // 对应（宿主命令面是给宿主 UI 的兼容接缝，插件前端只走这里）。

            // 创建会话（两阶段与映射编排在 launch 域）{configId, cols?, rows?, start?}
            // → {sessionId}
            "session.create" => launch::create_via_host(&args).map_err(anyhow::Error::msg),

            // 停止会话 {sessionId} → {sessionId, stopped}
            "session.close" => actions::close_via_host(&args).map_err(anyhow::Error::msg),

            // WSL 发行版枚举 → {distros: string[]}（宿主无 WSL 时显性报错）
            "session.environment.wsl-distros" => {
                environment::wsl_distros_via_host().map_err(anyhow::Error::msg)
            }

            // ==================== 票 10 命令面（会话动作：宿主命令面薄转发 + 闭环测试入口） ====================
            // 宿主命令面（restart/delete/resize）经桥接转发到这四条 api；命令面保留
            // 供宿主闭环测试直调（不经总线），与本插件互调 api 共享同一实现。

            // 重启 {sessionId} → {sessionId, name}
            "session.action.restart" => {
                actions::restart_via_host(&args).map_err(anyhow::Error::msg)
            }

            // 移除 {sessionId} → {sessionId, removed}
            "session.action.remove" => actions::remove_via_host(&args).map_err(anyhow::Error::msg),

            // 改名 {sessionId, name} → {sessionId, name, previousName}
            "session.action.rename" => actions::rename_via_host(&args).map_err(anyhow::Error::msg),

            // 尺寸裁决 {sessionId, cols, rows, requester, force?} → ResizeOutcome
            "session.action.resize" => actions::resize_via_host(&args).map_err(anyhow::Error::msg),

            // ==================== 票 08 命令面（会话数据面 + 输入：宿主命令面注销后） ====================
            // 宿主侧五个会话命令（list / get / resize / write / special_key）本票注销，
            // 插件前端不再有「借宿主通道读写会话」的路径：
            // - 列表 / 单查 → 本插件登记域视图（与互调 api `session-list` / `session-get` 同实现）
            // - 键盘输入 → 本插件写入管线（提交行重建 + 任务域 + `host-pty.write`，
            //   与互调 api `session-input` 同实现；特殊键走 `specialKey` 直写，
            //   Enter 仍触发提交行观察）
            // 身份令牌 + 激活门由 `plugin_invoke` 通道保证（迁移路由不放宽门禁）。
            "session.list" => {
                // `scope: "session"`：终端会话面只列无项目归属的会话。项目运行
                // （带 `project_id` 的行）仍照常落库，只是不从这条读面透出——用户
                // 2026-11-06 裁定两套入口不互相透出。互调 api `session-list` 不带
                // 该入参，关窗守卫与 hub 安装判据仍看全量。
                session::list_views_via_host(&serde_json::json!({ "scope": "session" }))
                    .map_err(anyhow::Error::msg)
            }

            // 单会话视图：不在册 → `null`（命令面恒回 JSON 值，不区分「空」与「无」）
            "session.get" => Ok(session_get_view(&args)
                .map_err(anyhow::Error::msg)?
                .unwrap_or(serde_json::Value::Null)),

            "session.input" => session_input_write(&args).map_err(anyhow::Error::msg),

            // ==================== 票 09b/09c：WS 会话控制词表分派（命令面入口） ====================
            // 入参 {action: <动作 JSON>, sourceDevice?} → 响应动作 JSON（null = 无回包）；
            // 与互调 api `session-ws-control` 共用同一实现（ws_control 域），
            // 命令面保留供宿主闭环测试直调（不经总线）。
            "session.ws.control" => ws_control::handle_command(&args).map_err(anyhow::Error::msg),

            // ==================== 票 04 命令面（终端输出数据面） ====================
            // 输出环拉取 {sessionId, fromOffset, maxBytes?} → null（追平）| {data,
            // nextOffset, truncated, throttled, unacked}。经 host-pty.ring-fetch 原语
            // （WIT list<u8> 直传）拉会话输出原始字节；游标由前端自持（slow consumer
            // 只损失自己的历史）。`throttled: true` = 未确认窗口达上沿被抑制（背压，
            // 前端退避 200 ms 重试；`unacked` 为已推送未确认字节数）。
            "session.output.pull" => output::pull_via_host(&args).map_err(anyhow::Error::msg),

            // 输出消费确认（ack）{sessionId, offset} → {ok, offset}：前端按**交付
            // 水位**（`onData` 入队后推进，对齐迁移前 `useTerminalOutputStreamChannel`
            // 的 ack 时点）节流回发，供未确认窗口（背压）裁决推进；水位单调不回退。
            "session.output.ack" => output::ack_via_host(&args).map_err(anyhow::Error::msg),

            // 水位诊断读面 {sessionId?} → {entries: [...], count}：输出背压的可观测
            // 快照（pushed/acked/unacked/parked + 驻留进出/抑制/环淘汰计数，对齐迁移前
            // `SubscriberStats`）；纯读不建条目。
            "session.output.watermarks" => {
                output::watermarks_via_host(&args).map_err(anyhow::Error::msg)
            }

            // ==================== 票 11 命令面（注解槽写面 + 设备派生视图） ====================
            // 与互调 api 面共享同一实现（`*_via_host`）；命令面保留供宿主闭环测试直调。

            // 注解槽写入 {sessionId, key, value} → {ok: true}（expand 期双写的写面）
            "session.annotate" => {
                let session_id = args
                    .get("sessionId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("sessionId required"))?;
                let key = args
                    .get("key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("key required"))?;
                let value = args.get("value").and_then(|v| v.as_str()).unwrap_or("");
                devices::annotate_via_host(session_id, key, value).map_err(anyhow::Error::msg)?;
                Ok(serde_json::json!({ "ok": true }))
            }

            // 设备派生视图：连接清单 → {connections: [...]}（在线判定 + 会话数 + 任务状态）
            "session.devices.connect-list" => {
                devices::connect_list_via_host().map_err(anyhow::Error::msg)
            }

            // ==================== 票 14 命令面（设备与配对页 / 设置分组前端取数） ====================
            // 设备页与设置分组迁入本插件前端（P3）：配对码、QR、网络信息、设备列表、
            // 连接历史与有效期设置**无互调 api 对应**（宿主命令面是给宿主 UI 的兼容
            // 接缝，插件前端只走这里）。配对码 / QR 复用 crate 根状态机；两项有效期
            // 读 host-config、写 host-auth（键白名单同两键）。

            // 生成配对码（TTL 取自认证域设置项）→ PairingCode 形状
            "session.pairing.generate" => {
                device_face::pairing_generate_via_host().map_err(anyhow::Error::msg)
            }

            // 当前配对码（过滤过期）→ PairingCode | null
            "session.pairing.status" => {
                device_face::pairing_status_via_host().map_err(anyhow::Error::msg)
            }

            // 清除配对码 → {cleared: true}
            "session.pairing.clear" => {
                device_face::pairing_clear_via_host().map_err(anyhow::Error::msg)?;
                Ok(serde_json::json!({ "cleared": true }))
            }

            // 生成 QR 连接信息 {host?} → {host, port, token, remainingSecs}
            "session.qr.generate" => {
                let host = args.get("host").and_then(|v| v.as_str());
                device_face::qr_generate_via_host(host).map_err(anyhow::Error::msg)
            }

            // 当前 QR 连接信息 {host?} → 同形 | null
            "session.qr.info" => {
                let host = args.get("host").and_then(|v| v.as_str());
                device_face::qr_info_via_host(host).map_err(anyhow::Error::msg)
            }

            // 清除 QR token → {cleared: true}
            "session.qr.clear" => {
                device_face::qr_clear_via_host().map_err(anyhow::Error::msg)?;
                Ok(serde_json::json!({ "cleared": true }))
            }

            // ==================== 内网穿透（T07 / T08） ====================
            // 通道配置 / 暴露规则 / 配对票据全部在宿主隧道管理器；这里只经
            // `host-tunnel` 原语做应用侧编排（不新增产品语义到宿主）。

            // 准备隧道（写通道配置 + 暴露本机 HTTP 面）→ 只读状态视图
            "session.tunnel.prepare" => {
                let port = device_face::network_port_via_host().map_err(anyhow::Error::msg)?;
                // T18：地址由前端显式传入（它从 `session.relay.config` 取中心值）；
                // 未传时后端取中心（缓存兜底），两者都拿不到则按「仅 LAN」继续并
                // 把原因带回（LAN 入口不因中心故障失效，但界面必须能看见）。
                let (mut relay_addrs, mut relay_error) = match args.get("relayAddrs") {
                    Some(value) => {
                        let list = value
                            .as_array()
                            .ok_or_else(|| anyhow::anyhow!("relayAddrs must be an array"))?;
                        let mut addrs = Vec::with_capacity(list.len());
                        for item in list {
                            addrs.push(
                                item.as_str()
                                    .ok_or_else(|| {
                                        anyhow::anyhow!("relayAddrs must contain strings")
                                    })?
                                    .to_string(),
                            );
                        }
                        (
                            // 空数组 = 前端已确认「仅 LAN」（中心未配置 / 用户关掉外网）
                            tunnel::normalize_explicit_relay_addrs(&addrs)
                                .map_err(anyhow::Error::msg)?,
                            None,
                        )
                    }
                    None => match relay_center::resolve_relay_addrs_via_host() {
                        Ok(resolved) => (resolved.addrs, resolved.center_error),
                        Err(e) => (Vec::new(), Some(e)),
                    },
                };
                // T18：业务 WAN 注册表逐应用裁决（默认 true；显式 false = 仅 LAN）。
                // `allowWan` 可显式传入（前端已从同一份中心回执取到）：显式值不再重复
                // 读中心，避免中心挂起时页面连续等两次 5s；未传时保持后端自行裁决。
                let (allow_wan, wan_error) = match args.get("allowWan") {
                    Some(value) => (
                        value
                            .as_bool()
                            .ok_or_else(|| anyhow::anyhow!("allowWan must be a boolean"))?,
                        None,
                    ),
                    None => relay_center::allow_wan_via_host(),
                };
                if let Some(reason) = wan_error {
                    relay_error = Some(match relay_error {
                        Some(existing) => format!("{existing}; {reason}"),
                        None => reason,
                    });
                }
                if !allow_wan {
                    relay_addrs.clear();
                }
                let mut view =
                    tunnel::prepare_via_host(port, &relay_addrs).map_err(anyhow::Error::msg)?;
                if let Some(reason) = relay_error {
                    view["relayError"] = serde_json::Value::String(reason);
                }
                if !allow_wan {
                    view["wanDisabledByPolicy"] = serde_json::Value::Bool(true);
                }
                Ok(view)
            }

            // ==================== 网络配置中心（T18） ====================
            // 设置页「中转服务器」已退役为只读入口：地址真源在中心，本命令是
            // 读取投影（`source` = center / cache，`centerError` 说明降级原因）。
            "session.relay.config" => {
                relay_center::relay_config_view_via_host().map_err(anyhow::Error::msg)
            }

            // 首启迁移结果（`{state: none|adopted|skipped|failed, ...}`）
            "session.relay.migration" => {
                relay_center::migration_status_via_host().map_err(anyhow::Error::msg)
            }

            // 隧道只读状态（设备页状态栏；不做配置 / 暴露）
            "session.tunnel.status" => tunnel::status_via_host().map_err(anyhow::Error::msg),

            // 撤销暴露规则（幂等：未准备过 = {removed: false}）
            "session.tunnel.unexpose" => {
                let removed = tunnel::unexpose_via_host().map_err(anyhow::Error::msg)?;
                Ok(serde_json::json!({ "removed": removed }))
            }

            // 网络信息（端口 + 本机 IPv4）→ {port, addresses}
            "session.network.info" => {
                device_face::network_info_via_host().map_err(anyhow::Error::msg)
            }

            // 已配对设备（活跃记录，按 pairedAt 倒序）→ PairedDeviceInfo[]
            "session.devices.paired-list" => {
                device_face::paired_list_via_host().map_err(anyhow::Error::msg)
            }

            // 撤销设备 → 认证中心统一信任视图的撤销编排（配对设备软删 + 清历史）
            "session.devices.revoke" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("id required"))?;
                auth_center_client::trust_revoke(id).map_err(anyhow::Error::msg)
            }

            // 连接历史 {deviceId} → ConnectionHistory[]
            "session.devices.history-list" => {
                let device_id = args
                    .get("deviceId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("deviceId required"))?;
                device_face::history_list_via_host(device_id).map_err(anyhow::Error::msg)
            }

            // 清空连接历史 {deviceId} → {cleared}
            "session.devices.history-clear" => {
                let device_id = args
                    .get("deviceId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("deviceId required"))?;
                device_face::history_clear_via_host(device_id).map_err(anyhow::Error::msg)
            }

            // 读两项有效期 → {pairingCodeTtl, qrTokenTtl}
            "session.settings.ttl.get" => {
                device_face::ttl_get_via_host().map_err(anyhow::Error::msg)
            }

            // 写一项有效期 {key, value} → 写入后的两项（键白名单仲裁在宿主原语）
            "session.settings.ttl.set" => {
                let key = args
                    .get("key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("key required"))?;
                let value = args
                    .get("value")
                    .and_then(|v| v.as_u64())
                    .ok_or_else(|| anyhow::anyhow!("value required"))?;
                device_face::ttl_set_via_host(key, value).map_err(anyhow::Error::msg)
            }

            // ==================== 票 05 命令面（入场签发密钥轮换 · ADR 0033 D4） ====================
            // **操作员手动触发面**（UI 按钮在插件设备中心）。issue #6 切换后密钥
            // 真源随认证中心迁走，本命令只是互调转发（命令名与返回 wire 不变）：
            // 返回 `{rotated, kid, previousKid?}`（`kid` = 代次标识，**不含密钥材料**——
            // 凭据红线）。**不撤销既有 token**：上一代在宽限期内继续验签。
            "session.auth.rotate-key" => {
                auth_center_client::keys_rotate().map_err(anyhow::Error::msg)
            }

            // 认证中心**就位状态**（读认证中心的注册结果并映射为旧 wire）
            // → `{registered, centerId?, error?}`
            //
            // issue #6 切换后本插件不再注册中心，状态必须问认证中心（它记录自己
            // `activate` 末尾那次注册的结果）。映射规则与旧语义逐条对齐：
            // - `registered` → 真 + 中心句柄；无横幅；
            // - `not_ready` → 假 + 原因（`deny_kind=no_center`，入站全拒）；
            // - 读不到 / 响应不可判读 → **抛错**（调用方按「状态未知」呈现，
            //   不误报成「中心未就位」——两者正确动作不同）。
            "session.auth.center-status" => auth_center_status_via_auth_center(),

            // ==================== 票 15 命令面（任务域后端①：Agent 集成与会话状态） ====================
            // 命令名暂前缀 `session.task.*`（票 17 随 UI 迁入一并收口为最终命名）。
            // 本域命令**无互调 api 对应**（* 见票 13/14 先例）：任务是本插件自己的
            // 产品面，宿主命令门面不给任务 sematics 留位置。
            //
            // 宿主定时器回调到 `session.task.scheduler-tick`：按命令名分域计数失败，
            // 单域失败只降级本域（D7）。

            // 定时器 tick {now_utc} → {ticked, failed: [[domain, reason], ...]}
            "session.task.scheduler-tick" => {
                let now_utc = CommandArgs::new(args).str_or("now_utc", "");
                if now_utc.is_empty() {
                    return Err(anyhow::anyhow!(
                        "session.task.scheduler-tick: missing now_utc"
                    ));
                }
                let ticked = task::tick_via_host(&WasmHost, &now_utc);
                // 票 04：终端输出兜底 drain（live 模式订阅连接拉一轮新输出，
                // 延迟 ≤ tick 档位；客户端帧驱动为主、tick 为兜底）
                ws_terminal::drain_all_on_tick();
                Ok(ticked)
            }

            // 清理单个项目的全部 Agent 集成 {working_dir} → {success, message}
            "session.task.cleanup-project-hooks" => {
                let working_dir = CommandArgs::new(args).str_or("working_dir", "");
                let result = task::hooks::cleanup_project_all_integrations(&WasmHost, &working_dir);
                Ok(serde_json::json!({
                    "success": result.success,
                    "message": result.message,
                }))
            }

            // 会话当前任务状态 {session_id} → task_status 对象
            "session.task.get-status" => {
                let session_id = CommandArgs::new(args).str_or("session_id", "");
                task::state::get_task_status(&WasmHost, &session_id)
            }

            // 任务历史 {session_id?, status?, agent?, source?, since?, until?, limit?, offset?}
            "session.task.history-list" => {
                let filter = task_history_filter_from_args(&CommandArgs::new(args));
                task::state::list_task_history(&WasmHost, &filter)
            }

            // 任务历史统计（同筛选条件）
            "session.task.history-stats" => {
                let filter = task_history_filter_from_args(&CommandArgs::new(args));
                task::state::task_history_stats(&WasmHost, &filter)
            }

            // 任务日志详情 {task_id} → 任务行 + CLI 会话转写（对话事件流 / 原始 JSONL）
            // 与 Agent 管理日志详情同源同解析（按 adapter + cli_session_id 复用
            // hub usage 的读盘路径）；解析不到时用机器可读 reason 分类返回。
            "session.task.log-session" => {
                let task_id = CommandArgs::new(args).str_or("task_id", "");
                if task_id.is_empty() {
                    return Err(anyhow::anyhow!("log-session: missing task_id"));
                }
                task::log::read_task_log(&WasmHost, &task_id)
            }

            // 运行中会话（含最新任务摘要）→ {sessions}
            "session.task.running-sessions" => {
                let sessions = task::state::list_running_sessions(&WasmHost);
                Ok(serde_json::json!({ "sessions": sessions }))
            }

            // 上报宿主平台 → {platform}（hooks 的 python 解释器按平台选择）
            "session.task.set-platform" => {
                let platform = CommandArgs::new(args).str_or("platform", "");
                if platform.is_empty() {
                    return Err(anyhow::anyhow!("set-platform: missing platform"));
                }
                // 白名单校验：仅接受宿主 OS 平台名，非法值直接拒绝
                if !["windows", "linux", "macos", "android", "ios"].contains(&platform.as_str()) {
                    return Err(anyhow::anyhow!(
                        "set-platform: unknown platform: {}",
                        platform
                    ));
                }
                WasmHost.storage_set("platform", &serde_json::json!(platform))?;
                Ok(serde_json::json!({ "platform": platform }))
            }

            // 会话开关 {session_id, auto_execute?, auto_answer?}（未给字段保持当前值）
            "session.task.set-auto-mode" => {
                let a = CommandArgs::new(args);
                let session_id = a.str_or("session_id", "");
                if session_id.is_empty() {
                    return Err(anyhow::anyhow!("set-auto-mode: missing session_id"));
                }
                let auto_execute = a.value("auto_execute").and_then(|v| v.as_bool());
                let auto_answer = a
                    .value("auto_answer")
                    .and_then(|v| v.as_bool())
                    .or_else(|| a.value("auto_approve").and_then(|v| v.as_bool()));
                task::state::set_auto_mode(&WasmHost, &session_id, auto_execute, auto_answer)
            }

            // 会话开关当前值 {session_id} → {auto_execute, auto_answer}
            "session.task.session-settings" => {
                let session_id = CommandArgs::new(args).str_or("session_id", "");
                if session_id.is_empty() {
                    return Err(anyhow::anyhow!("get-session-settings: missing session_id"));
                }
                task::state::get_session_settings(&WasmHost, &session_id)
            }

            // 支持自动任务的 agent 能力清单 → {agents}
            "session.task.supported-agents" => {
                let agents = task::agent::list_supported();
                Ok(serde_json::json!({ "agents": agents }))
            }

            // 会话配置 + 是否受任务域支持（agent 能力 join）→ {configs}
            // 读取失败显性报错（不静默返回空列表——「无配置」与「读失败」可区分）
            "session.task.session-configs" => {
                let configs = task::list_configs_with_support_via_host()
                    .map_err(|e| anyhow::anyhow!("session-configs read failed: {e}"))?;
                Ok(serde_json::json!({ "configs": configs }))
            }

            // 任务目标清单（项目 × 受支持 agent）→ {targets[]}
            // 桌面 / 移动任务面的唯一选择源：有 active_session_id 直接投递，
            // 没有则 pending_count 提示「等待运行」。
            "session.task.targets" => {
                let targets = task::list_targets_via_host()
                    .map_err(|e| anyhow::anyhow!("task targets read failed: {e}"))?;
                Ok(serde_json::json!({ "targets": targets }))
            }

            // ==================== 预设任务 ====================
            "session.task.preset-list" => {
                let presets = task::preset::list_presets(&WasmHost);
                Ok(serde_json::json!({ "presets": presets }))
            }
            "session.task.preset-create" => {
                let a = CommandArgs::new(args);
                let prompt = a.str_or("prompt", "");
                let project_id = a.str_or("project_id", "");
                let agent_id = a.str_or("agent_id", "");
                if prompt.is_empty() {
                    return Err(anyhow::anyhow!("create-preset-task: missing prompt"));
                }
                let preset_id =
                    task::preset::create_preset(&WasmHost, &prompt, &project_id, &agent_id);
                task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "create");
                Ok(serde_json::json!({ "preset_id": preset_id }))
            }
            "session.task.preset-delete" => {
                let preset_id = CommandArgs::new(args).str_or("preset_id", "");
                if preset_id.is_empty() {
                    return Err(anyhow::anyhow!("delete-preset-task: missing preset_id"));
                }
                if !task::preset::delete_preset(&WasmHost, &preset_id) {
                    return Err(anyhow::anyhow!(
                        "delete-preset-task: preset not found: {}",
                        preset_id
                    ));
                }
                task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "delete");
                Ok(serde_json::json!({ "deleted": true }))
            }
            "session.task.preset-update" => {
                let a = CommandArgs::new(args);
                let preset_id = a.str_or("preset_id", "");
                let prompt = a.str_or("prompt", "").trim().to_string();
                if preset_id.is_empty() || prompt.is_empty() {
                    return Err(anyhow::anyhow!(
                        "update-preset-task: missing preset_id or prompt"
                    ));
                }
                let project_id = a.str_or("project_id", "");
                let agent_id = a.str_or("agent_id", "");
                if !task::preset::update_preset(
                    &WasmHost,
                    &preset_id,
                    &prompt,
                    &project_id,
                    &agent_id,
                ) {
                    return Err(anyhow::anyhow!(
                        "update-preset-task: preset not found: {}",
                        preset_id
                    ));
                }
                task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "update");
                Ok(serde_json::json!({ "updated": true }))
            }
            // 预设入队（一次性消耗：入队后删除预设行）
            "session.task.preset-enqueue" => {
                let a = CommandArgs::new(args);
                let session_id = a.str_or("session_id", "");
                let preset_id = a.str_or("preset_id", "");
                let project_id = a.str_or("project_id", "");
                let agent_id = a.str_or("agent_id", "");
                if preset_id.is_empty() {
                    return Err(anyhow::anyhow!("add-preset-to-queue: missing preset_id"));
                }
                let session_param = (!session_id.is_empty()).then_some(session_id.as_str());
                let (task_id, position, bound_session) = task::preset::add_preset_to_queue(
                    &WasmHost,
                    &preset_id,
                    &project_id,
                    &agent_id,
                    session_param,
                )
                .map_err(anyhow::Error::msg)?;
                if !task::queue::is_pending_key(&bound_session) {
                    dispatch_if_eligible_and_broadcast(&bound_session, "add", None, None);
                }
                task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "enqueue");
                Ok(serde_json::json!({
                    "task_id": task_id,
                    "position": position,
                    "session_id": bound_session,
                    "pending": task::queue::is_pending_key(&bound_session),
                }))
            }

            // ==================== 任务队列 ====================

            // 队列列表 {session_id} → {tasks, active_task, session_id}
            "session.task.queue-list" => {
                let session_id = CommandArgs::new(args).str_or("session_id", "");
                let tasks = task::queue::list_queue(&WasmHost, &session_id);
                let active_task = task::queue::list_active_task(&WasmHost, &session_id);
                Ok(serde_json::json!({
                    "tasks": tasks,
                    "active_task": active_task,
                    "session_id": session_id,
                }))
            }
            // 入队 {session_id | project_id + agent_id, prompt} →
            // {task_id, position, session_id}（无活跃运行时 session_id 为占位键）
            "session.task.queue-add" => {
                let a = CommandArgs::new(args);
                let session_id = a.str_or("session_id", "");
                let project_id = a.str_or("project_id", "");
                let agent_id = a.str_or("agent_id", "");
                let prompt = a.str_or("prompt", "");
                if prompt.is_empty() {
                    return Err(anyhow::anyhow!("add-task: missing prompt"));
                }
                if session_id.is_empty() && (project_id.is_empty() || agent_id.is_empty()) {
                    return Err(anyhow::anyhow!(
                        "add-task: missing session_id or project_id + agent_id"
                    ));
                }
                let (task_id, position, bound_session) = if session_id.is_empty() {
                    task::queue::add_task_for_target(
                        &WasmHost,
                        &project_id,
                        &agent_id,
                        &prompt,
                        "queue",
                    )
                    .map_err(|e| {
                        anyhow::anyhow!(
                            "add-task enqueue failed (project_id={}, agent_id={}): {}",
                            project_id,
                            agent_id,
                            e
                        )
                    })?
                } else {
                    let (task_id, position) =
                        task::queue::add_task(&WasmHost, &session_id, &prompt).map_err(|e| {
                            anyhow::anyhow!(
                                "add-task enqueue failed (session_id={}): {}",
                                session_id,
                                e
                            )
                        })?;
                    (task_id, position, session_id.clone())
                };
                if !task::queue::is_pending_key(&bound_session) {
                    dispatch_if_eligible_and_broadcast(&bound_session, "add", None, None);
                }
                Ok(serde_json::json!({
                    "task_id": task_id,
                    "position": position,
                    "session_id": bound_session,
                    "pending": task::queue::is_pending_key(&bound_session),
                }))
            }
            // 新建任务任务队列（「创建新的 {配置} 会话」选项）：进按配置分组的
            // 队列，**不立即建会话**（启动/自动模式时才建）；队列存在则并入
            // {config_id, prompt} → {queue_id, task_id, position}
            "session.task.create-and-enqueue" => {
                let a = CommandArgs::new(args);
                let config_id = a.str_or("config_id", "");
                let prompt = a.str_or("prompt", "");
                if config_id.is_empty() {
                    return Err(anyhow::anyhow!("create-and-enqueue: missing config_id"));
                }
                if prompt.is_empty() {
                    return Err(anyhow::anyhow!("create-and-enqueue: missing prompt"));
                }
                let (queue_id, task_id, position) =
                    task::config_queue::create_or_enqueue(&WasmHost, &config_id, &prompt)
                        .map_err(anyhow::Error::msg)?;
                Ok(serde_json::json!({
                    "queue_id": queue_id,
                    "task_id": task_id,
                    "position": position,
                }))
            }
            // 任务队列区列表（只列 ready：未绑定会话的批次）→ {queues}
            "session.task.config-queues-list" => {
                let queues = task::config_queue::list(&WasmHost);
                Ok(serde_json::json!({ "queues": queues }))
            }
            // 启动任务队列：按配置新建会话并迁移整队任务执行 → {session_id}
            "session.task.config-queue-start" => {
                let a = CommandArgs::new(args);
                let queue_id = a.str_or("queue_id", "");
                if queue_id.is_empty() {
                    return Err(anyhow::anyhow!("config-queue-start: missing queue_id"));
                }
                let session_id =
                    task::config_queue::start(&WasmHost, &queue_id).map_err(anyhow::Error::msg)?;
                Ok(serde_json::json!({ "session_id": session_id }))
            }
            // 任务队列自动模式开关（仅 ready 可切）→ {auto_mode}
            "session.task.config-queue-set-auto" => {
                let a = CommandArgs::new(args);
                let queue_id = a.str_or("queue_id", "");
                if queue_id.is_empty() {
                    return Err(anyhow::anyhow!("config-queue-set-auto: missing queue_id"));
                }
                let auto_mode = a.value("auto_mode").and_then(|v| v.as_bool());
                let auto_mode = auto_mode
                    .ok_or_else(|| anyhow::anyhow!("config-queue-set-auto: missing auto_mode"))?;
                task::config_queue::set_auto_mode(&WasmHost, &queue_id, auto_mode)
                    .map_err(anyhow::Error::msg)
            }
            // 预设入队到任务队列（一次性消耗）→ {task_id, position}
            "session.task.preset-enqueue-queue" => {
                let a = CommandArgs::new(args);
                let queue_id = a.str_or("queue_id", "");
                let preset_id = a.str_or("preset_id", "");
                if queue_id.is_empty() {
                    return Err(anyhow::anyhow!("preset-enqueue-queue: missing queue_id"));
                }
                if preset_id.is_empty() {
                    return Err(anyhow::anyhow!("preset-enqueue-queue: missing preset_id"));
                }
                let (task_id, position) =
                    task::config_queue::preset_enqueue(&WasmHost, &queue_id, &preset_id)
                        .map_err(anyhow::Error::msg)?;
                task::preset::broadcast_preset_changed(&WasmHost, &preset_id, "enqueue");
                Ok(serde_json::json!({ "task_id": task_id, "position": position }))
            }
            // 取消队列项（仅 waiting / executing）{session_id, task_id}
            "session.task.queue-cancel" => {
                let a = CommandArgs::new(args);
                let session_id = a.str_or("session_id", "");
                let task_id = a.str_or("task_id", "");
                if session_id.is_empty() {
                    return Err(anyhow::anyhow!("cancel-task: missing session_id"));
                }
                if task_id.is_empty() {
                    return Err(anyhow::anyhow!("cancel-task: missing task_id"));
                }
                if !task::queue::cancel_task(&WasmHost, &session_id, &task_id) {
                    return Err(anyhow::anyhow!(
                        "cancel-task: task not found or not cancellable (only waiting/executing)"
                    ));
                }
                Ok(serde_json::json!({ "cancelled": true }))
            }
            // 移除队列项（仅 pending）{session_id, task_id}
            "session.task.queue-remove" => {
                let a = CommandArgs::new(args);
                let session_id = a.str_or("session_id", "");
                let task_id = a.str_or("task_id", "");
                if session_id.is_empty() {
                    return Err(anyhow::anyhow!("remove-task: missing session_id"));
                }
                if task_id.is_empty() {
                    return Err(anyhow::anyhow!("remove-task: missing task_id"));
                }
                if !task::queue::remove_task(&WasmHost, &session_id, &task_id) {
                    return Err(anyhow::anyhow!("remove-task: task not found: {}", task_id));
                }
                broadcast_queue_after(&session_id, "remove", None, None);
                Ok(serde_json::json!({ "removed": true }))
            }
            // 清空队列 {session_id} → {cleared}
            "session.task.queue-clear" => {
                let session_id = CommandArgs::new(args).str_or("session_id", "");
                if session_id.is_empty() {
                    return Err(anyhow::anyhow!("clear-queue: missing session_id"));
                }
                let cleared = task::queue::clear_queue(&WasmHost, &session_id);
                broadcast_queue_after(&session_id, "clear", None, None);
                Ok(serde_json::json!({ "cleared": cleared }))
            }
            // 改写队列项 prompt（仅 pending）{session_id, task_id, prompt}
            "session.task.queue-update" => {
                let a = CommandArgs::new(args);
                let session_id = a.str_or("session_id", "");
                let task_id = a.str_or("task_id", "");
                let prompt = a.str_or("prompt", "");
                if session_id.is_empty() {
                    return Err(anyhow::anyhow!("update-task: missing session_id"));
                }
                if task_id.is_empty() {
                    return Err(anyhow::anyhow!("update-task: missing task_id"));
                }
                if prompt.is_empty() {
                    return Err(anyhow::anyhow!("update-task: missing prompt"));
                }
                if !task::queue::update_task(&WasmHost, &session_id, &task_id, &prompt) {
                    return Err(anyhow::anyhow!(
                        "update-task: task not found or not pending: {}",
                        task_id
                    ));
                }
                broadcast_queue_after(&session_id, "update", None, None);
                Ok(serde_json::json!({ "updated": true }))
            }
            // 重排队列 {session_id, task_ids[]}（需为该会话 pending 项的全集）
            "session.task.queue-reorder" => {
                let a = CommandArgs::new(args);
                let session_id = a.str_or("session_id", "");
                let task_ids: Vec<String> = a
                    .value("task_ids")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                if session_id.is_empty() {
                    return Err(anyhow::anyhow!("reorder-queue: missing session_id"));
                }
                if task_ids.is_empty() {
                    return Err(anyhow::anyhow!("reorder-queue: missing task_ids"));
                }
                if !task::queue::reorder_queue(&WasmHost, &session_id, &task_ids) {
                    return Err(anyhow::anyhow!(
                        "reorder-queue: id set mismatch for session {}",
                        session_id
                    ));
                }
                broadcast_queue_after(&session_id, "reorder", None, None);
                Ok(serde_json::json!({ "reordered": true }))
            }

            // ==================== 票 16 命令面：定时任务（scheduled 域） ====================
            // 与旧 auto-task 的 4 条 auto-task.*scheduled* 命令逐字段同形（返回体
            // 键名与错误文案都对齐），移动端与桌面任务面板的调用面不因搬迁而变。

            // 定时任务列表 → {jobs[]}（按 trigger_at 升序，插件侧组织）
            "session.task.scheduled-list" => {
                let jobs = task::scheduled::list_jobs(&WasmHost);
                Ok(serde_json::json!({ "jobs": jobs }))
            }
            // 创建 {name?, project_id, agent_id, config_id?, trigger_at, prompts[]} → {job_id}
            "session.task.scheduled-create" => {
                let a = CommandArgs::new(args);
                let name = a.str_or("name", "");
                let project_id = a.str_or("project_id", "");
                let agent_id = a.str_or("agent_id", "");
                let config_id = a.str_or("config_id", "");
                let trigger_at = a.str_or("trigger_at", "");
                let prompts: Vec<String> = a
                    .value("prompts")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                            .filter(|s| !s.is_empty())
                            .collect()
                    })
                    .unwrap_or_default();
                if (project_id.is_empty() || agent_id.is_empty()) && config_id.is_empty() {
                    return Err(anyhow::anyhow!(
                        "create-scheduled-job: missing project_id/agent_id (or legacy config_id)"
                    ));
                }
                if trigger_at.is_empty() {
                    return Err(anyhow::anyhow!("create-scheduled-job: missing trigger_at"));
                }
                if prompts.is_empty() {
                    return Err(anyhow::anyhow!("create-scheduled-job: missing prompts"));
                }
                match task::scheduled::create_job_with_broadcast(
                    &WasmHost,
                    &name,
                    &project_id,
                    &agent_id,
                    &config_id,
                    &trigger_at,
                    &prompts,
                ) {
                    Some(job_id) => Ok(serde_json::json!({ "job_id": job_id })),
                    None => Err(anyhow::anyhow!(
                        "create-scheduled-job: failed to create job for project {} / agent {}",
                        project_id,
                        agent_id
                    )),
                }
            }
            // 删除 {job_id} → {deleted}（仅 pending / missed / failed / executed）
            "session.task.scheduled-delete" => {
                let job_id = CommandArgs::new(args).str_or("job_id", "");
                if job_id.is_empty() {
                    return Err(anyhow::anyhow!("delete-scheduled-job: missing job_id"));
                }
                if task::scheduled::delete_job_with_broadcast(&WasmHost, &job_id) {
                    Ok(serde_json::json!({ "deleted": true }))
                } else {
                    Err(anyhow::anyhow!(
                        "delete-scheduled-job: job not found or not deletable: {}",
                        job_id
                    ))
                }
            }
            // 重置 {job_id, trigger_at?} → {reset, job_id, status}
            // （仅 missed / failed 可重置；trigger_at 缺省保留原触发时间）
            "session.task.scheduled-reset" => {
                let a = CommandArgs::new(args);
                let job_id = a.str_or("job_id", "");
                if job_id.is_empty() {
                    return Err(anyhow::anyhow!("reset-scheduled-job: missing job_id"));
                }
                let trigger_at = a.str_or("trigger_at", "");
                let trigger_param = if trigger_at.is_empty() {
                    None
                } else {
                    Some(trigger_at.as_str())
                };
                if task::scheduled::reset_job_with_broadcast(&WasmHost, &job_id, trigger_param) {
                    Ok(serde_json::json!({ "reset": true, "job_id": job_id, "status": "pending" }))
                } else {
                    Err(anyhow::anyhow!(
                        "reset-scheduled-job: job not found or not resettable (only missed/failed): {}",
                        job_id
                    ))
                }
            }

            // ==================== 票 16：HTTP 端点入口（path 段与旧插件逐字一致） ====
            // 宿主 `ANY /api/plugin/com.wasmnest.bedcode/{path}` 命中后调本命令，
            // `path` 即去掉前缀的相对段。分派表与 [`http_routes::ROUTES`]（ABI v29 单一
            // 事实源）同源（task::HTTP_ENDPOINTS + [BUSINESS_HTTP_ENDPOINTS] 等分派常量，
            // 契约用例锁死）。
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

            // ==================== 项目容器命令面（ADR 0003 / issue #23） ====================
            // `project.*` 是新能力唯一入口（`session.*` 冻结为运行的兼容投影）；
            // 运行读取面只加 `run.list` 一条——运行写面（启动 / 停止 / 输入）继续走
            // `session.*`，`sessionId` 即 `runId`，移动端形状不变。

            // 项目列表 → {projects: ProjectView[]}（含 activeRuns / lastActivityAt 派生）
            "project.list" => project::list_via_host().map_err(anyhow::Error::msg),

            // 建项目 {environment, workingDir, name?, wslDistro?}
            // → {project, created}；同目录同执行环境重复建不报错（created=false）
            "project.create" => {
                let draft: project::model::ProjectDraft = serde_json::from_value(args)
                    .map_err(|e| anyhow::anyhow!("invalid project draft: {}", e))?;
                project::create_via_host(&draft).map_err(anyhow::Error::msg)
            }

            // 打开项目 {id} → ProjectView（刷新 lastOpenedAt）
            "project.open" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("id required"))?;
                project::open_via_host(id).map_err(anyhow::Error::msg)
            }

            // 项目详情 {id} → ProjectView | null
            "project.get" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("id required"))?;
                project::get_via_host(id)
                    .map(|found| found.unwrap_or(serde_json::Value::Null))
                    .map_err(anyhow::Error::msg)
            }

            // 项目改名 {id, name} → ProjectView（空名显性报错）
            "project.rename" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("id required"))?;
                let name = args
                    .get("name")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("name required"))?;
                project::rename_via_host(id, name).map_err(anyhow::Error::msg)
            }

            // 移除项目 {id} → {removed, runsRemoved, configsRemoved}；连带清该目录启动配置
            // 以免激活期迁移重建项目；有活跃运行时拒绝（不静默 kill）
            "project.remove" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("id required"))?;
                project::remove_via_host(id).map_err(anyhow::Error::msg)
            }

            // 选项目目录 {} → {picked, path}（宿主对话框；取消 = picked:false）
            "project.pick-dir" => project::pick_dir_via_host().map_err(anyhow::Error::msg),

            // 项目文件树 {projectId, dirPath?, excludeDirs?} → {children}
            // 单层懒加载（目录树展开一次读一层）；整树递归留给 HTTP 面的移动端。
            "project.file-tree" => {
                let project_id = args
                    .get("projectId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
                let dir_path = args.get("dirPath").and_then(|v| v.as_str()).unwrap_or("");
                let exclude_dirs: Option<Vec<String>> = args
                    .get("excludeDirs")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect()
                    });
                project::files::tree_via_host(project_id, dir_path, exclude_dirs.as_deref())
                    .map_err(anyhow::Error::msg)
            }

            // 项目文件内容 {projectId, filePath} → {content, fileName}
            "project.file-content" => {
                let project_id = args
                    .get("projectId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
                let file_path = args
                    .get("filePath")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("filePath required"))?;
                project::files::content_via_host(project_id, file_path).map_err(anyhow::Error::msg)
            }

            // 项目 Git 提交图 {projectId, limit?} → {isGitRepo, currentBranch, commits, truncated}
            // 只读提交历史（git log --all --topo-order，排除 stash / notes）；图形布局由前端纯函数完成。
            "project.git-log" => {
                let project_id = args
                    .get("projectId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
                let limit = args
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .map(|value| value as usize);
                project::git::graph_via_host(project_id, limit).map_err(anyhow::Error::msg)
            }

            // 运行列表 {projectId?} → {runs: RunView[]}（缺 projectId = 全部；倒序由前端定）
            "run.list" => {
                let project_id = args.get("projectId").and_then(|v| v.as_str());
                session::list_runs_via_host(project_id).map_err(anyhow::Error::msg)
            }

            // 启动运行 {projectId, agentId, cols?, rows?} → {runId, name, configId}
            // 项目 + agent 决定启动参数（同项目同 agent 复用一条 session_configs），
            // 启动本身仍走 `launch` 的唯一那条链（命名唯一化 / PTY spawn / 事件广播）
            "run.start" => run::start_via_host(&args).map_err(anyhow::Error::msg),

            // 运行事件账本 {runId, afterId?, limit?} → {runId, truncated, cursor, events[]}
            // 对话面的唯一读面（ADR 0004）：归一事件按 seq 升序，cursor 做增量轮询
            "run.events" => run::events::list_via_host(&args).map_err(anyhow::Error::msg),

            // 发送消息 {runId, text} → {commandId}（经桥接命令队列；镜像模式显性拒绝）
            "run.send" => run::bridge::send_via_host(&args).map_err(anyhow::Error::msg),

            // ==================== Agent 编排域 ====================
            // `orchestration.*` 命令面 + 宿主定时器回调；未知命令由编排域显性报错。
            name if name.starts_with("orchestration.") || name == orchestration::TICK_COMMAND => {
                orchestration::invoke_command(name, args).map_err(anyhow::Error::msg)
            }

            // agent 控制面（唯一入口）：{runId} → 当前模型/思考等级 + 可选清单 + 能力
            "run.agent.options" => {
                run::agent_control::options_via_host(&args).map_err(anyhow::Error::msg)
            }

            // 切换模型 / 思考等级 {runId, model?, thinkingLevel?}（运行内生效，不重启）
            "run.agent.set" => run::agent_control::set_via_host(&args).map_err(anyhow::Error::msg),

            // ==================== Agent 池（编排的选人真源） ====================
            // `agent.profile.*` 必须在下一行 `agent.*` 的 hub 转发**之前**截获：池是
            // 业务实体（私有库 `agent_profiles`），不是 CLI 安装台的子路由（见
            // `agent_pool` 模块文档）。顺序反过来就被 hub 兜底判成 `unknown command`，
            // 用户面只看到「操作未完成，请稍后重试」。
            name if name.starts_with("agent.profile.") => {
                agent_pool::invoke_command(name, args).map_err(anyhow::Error::msg)
            }

            // ==================== Agent 管理域（原 agent-hub 并入） ====================
            // `agent.*` 命令面整体转发到 hub 域路由（探测/安装/引导/Skills/供应商/
            // 用量），未知 agent.* 命令由 hub 显性报错。**不含 `agent.profile.*`**
            // ——它在上面已被池域截获。
            name if name.starts_with("agent.") => hub::invoke_command(name, args),

            other => Err(anyhow::anyhow!("Unknown command: {}", other)),
        }
    }
}

/// 获取/初始化 QR token 管理器（OnceLock static，跨调用共享）
fn qr_manager() -> &'static QrTokenManager {
    QR_MANAGER.get_or_init(QrTokenManager::new)
}

/// 认证中心就位状态 → 旧 `session.auth.center-status` wire（issue #6 切换）
///
/// 旧 wire 是 `{registered, centerId?, error?}`，设备中心前端据此渲染三态横幅，
/// 切换不改前端：这里把认证中心的 `{state, reason, owner, centerId}` 映射回旧形状。
/// `unknown` / 畸形响应**抛错**而不是 `registered:false`——「读不到」与「确知未就位」
/// 的排障方向不同（后者是重建/注册失败，前者是通信或激活链问题）。
fn auth_center_status_via_auth_center() -> anyhow::Result<serde_json::Value> {
    let status = auth_center_client::status().map_err(anyhow::Error::msg)?;
    map_auth_center_status(&status).map_err(anyhow::Error::msg)
}

/// 认证中心 status 载荷 → 旧 `session.auth.center-status` wire（纯函数，单测直测）
fn map_auth_center_status(status: &serde_json::Value) -> Result<serde_json::Value, String> {
    let state = status
        .get("state")
        .and_then(|v| v.as_str())
        .unwrap_or_default();
    match state {
        "registered" => {
            let mut wire = serde_json::json!({ "registered": true });
            if let Some(center_id) = status.get("centerId").and_then(|v| v.as_str()) {
                wire["centerId"] = serde_json::json!(center_id);
            }
            Ok(wire)
        }
        "not_ready" => {
            let reason = status
                .get("reason")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("auth center not registered");
            Ok(serde_json::json!({ "registered": false, "error": reason }))
        }
        _ => {
            let reason = status
                .get("reason")
                .and_then(|v| v.as_str())
                .unwrap_or("unreadable status");
            Err(format!(
                "auth center status unavailable (state={state:?}): {reason}"
            ))
        }
    }
}

/// 从命令参数组装任务历史查询筛选条件（CommandArgs 统一字段提取）
fn task_history_filter_from_args(args: &CommandArgs) -> task::state::TaskHistoryFilter {
    let opt = |key: &str| -> Option<String> {
        let v = args.str_or(key, "");
        if v.is_empty() {
            None
        } else {
            Some(v)
        }
    };
    task::state::TaskHistoryFilter {
        session_id: opt("session_id"),
        status: opt("status"),
        agent: opt("agent"),
        source: opt("source"),
        since: opt("since"),
        until: opt("until"),
        limit: args.value("limit").and_then(|v| v.as_i64()).unwrap_or(100),
        offset: args.value("offset").and_then(|v| v.as_i64()).unwrap_or(0),
    }
}

/// 入队后在「自动执行开启 + 会话空闲 + 队列无在途项」时才立即调度
///
/// 与手动入队同语义（对照组：旧 auto-task 插件的 add-task / add-preset-to-queue）：
/// `has_active_task` 拦截「会话已有运行中任务」，`has_inflight_task` 拦截「队列仍有
/// 在途项」——此刻调度会把在途 executing 项误归档为 done 并广播。
fn dispatch_if_eligible_and_broadcast(
    session_id: &str,
    action: &str,
    task_id: Option<&str>,
    status: Option<&str>,
) {
    let host = WasmHost;
    if task::state::auto_execute_on(&host, session_id)
        && !task::state::has_active_task(&host, session_id)
        && !task::queue::has_inflight_task(&host, session_id)
    {
        task::queue::try_dispatch_next(&host, session_id);
    }
    broadcast_queue_after(session_id, action, task_id, status);
}

/// 队列变更后按当前待执行数广播（数量恒读取自 `pending_count`，不复用入参估计值）
fn broadcast_queue_after(
    session_id: &str,
    action: &str,
    task_id: Option<&str>,
    status: Option<&str>,
) {
    let host = WasmHost;
    let count = task::queue::pending_count(&host, session_id);
    task::queue::broadcast_queue_changed(&host, session_id, count, action, task_id, status);
}

// ==================== 票 02：业务域 HTTP 端点（configs / quick-actions） ====================

/// 业务域 HTTP 端点清单（票 02）：`configs`（会话配置查询面）与 `quick-actions`
/// （快捷指令查询面）的插件侧实现。ABI v29 起宿主网关查动态注册表
/// （`server/http/registry`）转发——插件 activate 期经 `http_routes::ROUTES` 注册
/// 别名，本清单是分派常量（`_http_endpoint` 分派表与 ROUTES 的契约锚点）。
/// 与 [`task::HTTP_ENDPOINTS`] 一起构成 ROUTES 内部段的并集（契约用例锁死）。
pub const BUSINESS_HTTP_ENDPOINTS: &[&str] = &["configs", "quick-actions"];

/// 文件浏览域 + 工作区 git 域 HTTP 端点（票 03/04）：网关别名表
/// （/api/file-* 等 5 条 + /api/git/* 3 条）的插件接管声明。
/// `file_browse::HTTP_ENDPOINTS` = 5 条文件端点 + 3 条 git 端点（同域模块承载）
pub const FILE_BROWSE_HTTP_ENDPOINTS: &[&str] = file_browse::HTTP_ENDPOINTS;

/// 工作区 git 域 HTTP 端点（票 04）：网关 /api/git/* 的插件接管声明
/// （[`FILE_BROWSE_HTTP_ENDPOINTS`] 的 git 子集视图，供并集测试分域计数）
pub const GIT_HTTP_ENDPOINTS: &[&str] = &["git/branches", "git/status", "git/checkout"];

/// 免凭证（`auth: "none"`）端点清单——ABI v29 起是 `http_routes::ROUTES` 档位的
/// 分派常量（契约锚点）
///
/// 票 08 裁决 1：宿主对 HTTP 端点的缺省档已翻成最严档 `jwt`（未声明 auth 即要求
/// 移动端 JWT 验签）。本清单是**仅有的**必须免凭证可达的端点，逐条理由：
/// - `task-status` / `session-mode`：Claude Code / codex / pi / opencode 的 hook 脚本由
///   插件注入 PTY 环境，拿不到 JWT，只能按环回地址匿名调用（宿主转发的 `caller`
///   字段给 `localhost`，插件据此可自行区分，裁决 3）。**免凭证 ≠ LAN 公开**：两条
///   都过 `task::caller_allowed_for_none_auth` 门禁（T17，宿主服务绑 `0.0.0.0`）——
///   `task-status` 认 `localhost` 与隧道面 `peer`，`session-mode` 另认 `device`
///   （移动端经宿主壳代发带 JWT）；LAN 匿名一律 403。
/// - 桥接四条（`run-*`）：同环回先例，且**额外收紧为只接受 `localhost` 档**
///   （`run::bridge::caller_allowed` 本机门禁，issue #25 H3）——`run-commands`
///   会交出用户待发正文、`run-events` 可注入伪造对话，`auth: none` 只表达
///   「不验签」，非本机档（含已验签远端设备）在分派前 403。
///
/// 认证链七条（`auth/*`）曾是第三批，issue #6 切换后随认证中心迁出本插件，
/// 由 `com.wasmnest.auth-center` 在注册成功后自行登记 `/api/auth/*`。
pub const NO_AUTH_HTTP_ENDPOINTS: &[&str] = &[
    "task-status",
    "session-mode",
    // ADR 0004 桥接：扩展在 agent 进程内，拿不到 JWT（与 task-status 同先例）；
    // run-attach 是共享服务架构下的运行身份握手（同环回先例）。暴露面收口见
    // run::bridge 模块文档：本机门禁（caller=localhost）+ 403 拒绝非本机档
    "run-attach",
    "run-events",
    "run-commands",
    "run-commands-ack",
];

/// 业务域 HTTP 分派入口（先业务域后任务域，路径全等匹配）
///
/// 返回体形状固定为 `{status, body, contentType?}`（`http_response` 辅助），
/// 宿主 `plugin_controller` 提取。未知业务路径落任务域由它自答 404。
fn handle_http_endpoint(
    host: &WasmHost,
    method: &str,
    path: &str,
    body: &serde_json::Value,
    query: &serde_json::Value,
    params: &serde_json::Value,
    device: &serde_json::Value,
    caller: &str,
) -> serde_json::Value {
    match path {
        // GET /api/configs（网关别名）→ 配置真源列表，wire 与宿主 ConfigItem 同形
        "configs" => handle_configs_http(host, method, body, query),
        // GET /api/quick-actions（网关别名）→ 快捷指令真源列表
        "quick-actions" => handle_quick_actions_http(host, method, body, query),
        // 票 03/04：文件浏览域 + 工作区 git 域（file-tree / file-tree-children /
        // file-content / diff-tree / file-diff / git/branches / git/status /
        // git/checkout）——网关别名表同源，未知业务路径落任务域自答 404
        "file-tree" | "file-tree-children" | "file-content" | "diff-tree" | "file-diff"
        | "git/branches" | "git/status" | "git/checkout" => {
            file_browse::handle_http_endpoint(host, method, path, body, query)
        }
        // 桥接回环路由（ADR 0004）：运行身份握手 / 事件入站 / 命令领取 / 命令回执。
        // 环回免凭证（扩展拿不到 JWT），且只接受本机调用方档（issue #25 H3：
        // `run-commands` 暴露用户正文、`run-events` 可注入伪造对话）
        "run-attach" | "run-events" | "run-commands" | "run-commands-ack" => {
            run::bridge::handle_http_endpoint(host, method, path, body, caller)
        }
        // 认证链七端点已随认证中心迁出（issue #6）：本插件不再登记、也不再分派
        // `auth/*`——宿主 `/api/auth/*` 由 `com.wasmnest.auth-center` 接管。
        // 票 11 下沉收尾（ABI v29）：sessions REST 七条（host 模板别名 /api/sessions*）
        // ——内部段 + params（`{id}` 捕获）+ device（JWT claims 派生的设备名）
        "sessions" | "sessions/start" | "sessions/stop" | "sessions/resize" | "sessions/input"
        | "sessions/history" | "sessions/remove" => {
            sessions_http::handle_sessions_http(host, method, path, body, query, params, device)
        }
        // 项目 / 运行 / Agent 的移动端 REST 面（桌面项目化的消费投影）：项目列表、
        // 项目内运行列表、启动运行、agent 清单。项目写面需要桌面目录选择，不在此开放。
        "projects" | "runs" | "runs/start" | "agents" => {
            projects_http::handle_projects_http(host, method, path, body, query, device)
        }
        _ => task::handle_http_via_host(host, method, path, body, query, caller),
    }
}

/// `GET configs`：配置真源（私有库）→ `{configs: ConfigItem[]}`
///
/// 形状与宿主 `config_controller::list_configs` 逐字节一致（双轨对照测试锚点）：
/// `{code: 0, message: "ok", data: {configs: [...]}}`，条目只含 6 个 wire 字段且
/// `wslDistro` 显式 null。排序沿用配置域业务排序（name 升序，宿主旧实现同序）。
fn handle_configs_http(
    host: &WasmHost,
    method: &str,
    _body: &serde_json::Value,
    _query: &serde_json::Value,
) -> serde_json::Value {
    if method != "GET" {
        return wasmnest_plugin_api::http_response::error(
            405,
            &format!("Method not allowed: {method}"),
        );
    }
    let items = match crate::config::list_http_items_via_host() {
        Ok(items) => items,
        Err(e) => {
            host.log_warn(&format!("configs http: {}", e));
            return wasmnest_plugin_api::http_response::error(500, "config store unavailable");
        }
    };
    wasmnest_plugin_api::http_response::ok_with_data(serde_json::json!({
        "configs": items
    }))
}

/// `GET quick-actions`：快捷指令真源（私有库）→ `{actions: QuickActionItem[]}`
///
/// 形状与宿主 `config_controller::list_quick_actions` 逐字节一致（双轨对照测试锚点）：
/// `{code: 0, message: "ok", data: {actions: [...]}}`，条目只含 5 个 wire 字段且
/// `icon` / `color` 显式 null。排序沿用 `sort_order` 升序（宿主旧实现同序）。
fn handle_quick_actions_http(
    host: &WasmHost,
    method: &str,
    _body: &serde_json::Value,
    _query: &serde_json::Value,
) -> serde_json::Value {
    if method != "GET" {
        return wasmnest_plugin_api::http_response::error(
            405,
            &format!("Method not allowed: {method}"),
        );
    }
    let items = match quick_actions::list_http_items_via_host() {
        Ok(items) => items,
        Err(e) => {
            host.log_warn(&format!("quick-actions http: {}", e));
            return wasmnest_plugin_api::http_response::error(
                500,
                "quick action store unavailable",
            );
        }
    };
    wasmnest_plugin_api::http_response::ok_with_data(serde_json::json!({
        "actions": items
    }))
}

wasmnest_plugin_api::wasm_entry!(SessionPlugin);

#[cfg(test)]
mod tests {
    use super::*;

    /// 共享静态状态（`CURRENT_CODE` / `QR_MANAGER`）测试串行化锁：native 下
    /// `static Mutex` 是真共享，并发用例互踩状态
    static PAIRING_STATE_LOCK: Mutex<()> = Mutex::new(());

    fn pairing_state_guard() -> std::sync::MutexGuard<'static, ()> {
        PAIRING_STATE_LOCK.lock().expect("pairing state lock")
    }

    fn reset_pairing_state() {
        *CURRENT_CODE.lock().expect("lock") = None;
        qr_manager().clear();
    }

    /// manifest 与 crate 常量的身份一致性：id / rustLibrary 任一处改名而另一处
    /// 未跟，宿主加载即按目录绑定校验失败——在单测阶段先撞红
    #[test]
    fn manifest_identity_matches_plugin_constants() {
        let manifest = SessionPlugin::manifest();
        assert_eq!(manifest.id, SessionPlugin::ID);
        assert_eq!(manifest.id, "com.wasmnest.bedcode");
        assert_eq!(manifest.rust_library, "bedcode_plugin_terminal_session");
        assert_eq!(env!("CARGO_PKG_NAME"), "bedcode-plugin-terminal-session");
    }

    /// issue #6 切换：本插件**不得**再注册 / 注销认证中心（K4 单中心）
    ///
    /// 结构锁（不是行为锁）：`activate` / `deactivate` 是 WIT 入口、纯宿主调用，
    /// native 无端口可注入 ⇒ 只能钉「不得出现某个调用」这条否定型不变量；
    /// 断言的失败后果就是它存在的理由（双中心 / 半死中心）。
    ///
    /// 认证中心已迁到 `com.wasmnest.auth-center`，它负责注册与 `/api/auth/*` 路由。
    /// BedCode 若仍调用 `auth-center-register`，按其加载顺序只有两种结局：抢在中心
    /// 前面登记（中心被拒 → 切回旧中心，切换形同未发生）或被中心抢先（本插件注册
    /// 失败刷 error）。两种都是静默的双中心/半死中心形态，故用结构锁钉死「不存在」。
    #[test]
    fn bedcode_does_not_register_or_unregister_auth_center() {
        let src = include_str!("lib.rs");
        let activate_start = src
            .find("    fn activate() -> anyhow::Result<()> {")
            .expect("activate fn found");
        let deactivate_start = src
            .find("    fn deactivate() -> anyhow::Result<()> {")
            .expect("deactivate fn found");
        assert!(
            activate_start < deactivate_start,
            "activate 必须先于 deactivate 出现"
        );
        let deactivate_end = src[deactivate_start..]
            .find("    /// 认证策略导出")
            .map(|i| deactivate_start + i)
            .expect("deactivate 后的 verify_device_token_policy 文档锚点");
        let activate_body = &src[activate_start..deactivate_start];
        let deactivate_body = &src[deactivate_start..deactivate_end];

        assert!(
            !activate_body.contains("auth_center_register"),
            "activate 不得注册认证中心（属主已迁至 com.wasmnest.auth-center）"
        );
        assert!(
            !deactivate_body.contains("auth_center_unregister"),
            "deactivate 不得注销认证中心（本插件从来不是属主，注销会撞非属主错误）"
        );
        // 反面锚点：会话 / 任务域的本职注册仍在（防止「删干净」把 activate 掏空后本锁失效）
        assert!(
            activate_body.contains("http_routes::register_all(&host);"),
            "activate 必须保留自身 HTTP 路由注册（本插件仍是业务 HTTP 面的属主）"
        );
    }

    /// H1：deactivate 必须撤销隧道暴露规则（否则租约 / relay 预留 / 对等面泄漏）
    ///
    /// 结构锁（同 `bedcode_does_not_register_or_unregister_auth_center`：WIT 入口
    /// 直调宿主，native 没有端口可注入）。
    #[test]
    fn deactivate_revokes_tunnel_expose() {
        let src = include_str!("lib.rs");
        let start = src
            .find("    fn deactivate() -> anyhow::Result<()> {")
            .expect("deactivate fn found");
        let end = src[start..]
            .find("    /// 认证策略导出")
            .map(|i| start + i)
            .expect("deactivate 后的 verify_device_token_policy 文档锚点");
        assert!(
            src[start..end].contains("tunnel::unexpose_via_host()"),
            "deactivate 必须撤销本插件的 expose 规则（H1）"
        );
    }

    /// 能力面声明只随已落地语义增长：票 05 = pairing 八项 + trust 两项 + consent 一项；
    /// 票 08 = config 三项（配置真源私有库）；票 09 = session-create（创建编排）；
    /// 票 10 = 会话动作四项 + 配置面只读化（v22，`session:config` 权限随写原语退役）；
    /// 票 11 = annotate（注解槽写面）+ devices-connect-list（设备派生视图）；
    /// 会话下沉票 04 = `connection:read`（连接清单换独立原语 `host-connection` 的判据位）。
    /// 权限 = `auth`（host-auth 密钥托管 + 记录面）+ `peer`（consent 取可信集 /
    /// trust peer 段）+ `storage`（票 08 私有库）+ `session:read`（配置读取面 + 会话
    /// 记录）+ `session:write`（创建与动作原语）。未经评审不得预声明（D2 权限
    /// 与能力映射一对一对应）
    #[test]
    fn declares_only_landed_domain_surface() {
        let manifest = SessionPlugin::manifest();
        assert_eq!(
            manifest.permissions,
            vec![
                // Agent 管理域（原 agent-hub 并入）：Node 引导经 host-app
                // register-path 登记 PATH（`app:path` 原语）
                "app:path".to_string(),
                "auth".to_string(),
                // 票 15 任务域按 D2 能力映射补的权限位：
                // `fs:read` / `fs:write`（Agent 集成写项目 hook）、
                // `terminal:input`（终端窗口键盘输入；v27 起经本插件自有命令通道
                // `session.input` 写入，宿主那条导流命令已注销）、
                // `broadcast`（任务/模式/队列状态广播）、
                // `timer:schedule`（队列延迟 clear 与静默超时的周期驱动）
                // **v27（票 10）退役两位**：`session:write`（宿主会话写原语随
                // `host-session` 整 interface 删除）与 `terminal:observe`
                // （提交输入行观察面，注册表/派发点在票 03 已删）。
                "broadcast".to_string(),
                // 票 04：在册连接清单从 `host-session.connections-list` 迁独立原语
                // `host-connection.connections-list`，权限判据同步换挂 `connection:read`
                // （审计单值化：谁能读连接清单只由本位回答，`session:read` 不再代答）
                "connection:read".to_string(),
                // Agent 管理域（原 agent-hub 并入）：工作目录/用量来源目录/技能
                // 本地导入的系统目录选取对话框
                "fs:pick".to_string(),
                "fs:read".to_string(),
                "fs:write".to_string(),
                // ABI v29（HTTP 路由代码注册下沉）：host-http 服务端域
                // register-endpoint / unregister-endpoint（动态路由注册，与前端面
                // `http.registerEndpoint` 同权限位）
                "network:http".to_string(),
                "peer".to_string(),
                // 票 03：文件浏览域 git diff 经 host-process run-sync（同步执行并
                // 捕获输出；与 process:run 同信任域——执行任意命令，声明即信任）
                "process:run".to_string(),
                // 票 08：`session:read`（config-list 精简列表 + get 全量行）——
                // v22 起配置面只读，`session:config` 权限已随写原语退役；
                // 读取面是迁移读 legacy 主库的唯一通道
                // 会话引擎下沉 P1-b：业务会话改走 host-pty 原语——
                // `pty:spawn`（spawn/kill，高风险面）+ `pty:io`（write/resize/
                // ring_fetch/is_running 数据面），会话真源切换的必要能力
                // 排序形态 = manifest-gen 的 `[...permissions].sort()`（ASCII 升序，
                // pty:io < pty:spawn）：本 pin 读的是构建链归一后的清单，非手改顺序
                "pty:io".to_string(),
                "pty:spawn".to_string(),
                "session:read".to_string(),
                // 票 08：host-plugin-database（配置真源私有库）
                "storage".to_string(),
                // 票 21（v20 host-task）：`task:run` ——git 域 diff_file_tree 三路只读
                // 命令改走 execute-batch 并行（池线程真并发，替代 run-sync 串行）
                "task:run".to_string(),
                "terminal:input".to_string(),
                "timer:schedule".to_string(),
                // T06/T07（内网穿透）：`tunnel:serve` = host-tunnel 的
                // expose / unexpose / issue-pairing-ticket（本端是服务端）；
                // `tunnel:connect` 不声明——桌面不拨号，声明即越权。
                "tunnel:serve".to_string(),
                // 票 17：任务队列弹窗的终端工具栏入口（`ui.registerTerminalToolbarItem`
                // 与 `ui.registerInputExtension` 同权限门），纯前端贡献面
                // 会话引擎下沉 P1-b：`pty:spawn`/`pty:io` 按词汇表 apiMap 归位
                // （manifest-gen RUST_PERMISSION_RULES 与 apiMap 逐字对应）
                // 清单顺序 = manifest-gen 的 ASCII 升序口径（release 构建会重排）
                "ui:input".to_string(),
                "ui:settings".to_string(),
                "ui:sidebar".to_string(),
                // 票 09b：`ws:server` ——声明端点 `session-control` 的 events-ws
                // 回包经 host-websocket send-text-to-client（服务端域判据位）
                "ws:server".to_string(),
            ],
            "spec D2 权限表：认证 auth/peer + 进程 process:run（票 03 git）+ 会话 \
             session:read/session:config/session:write + storage + ui:input/ui:sidebar/ui:settings\
             + ws:server（票 09b）+ network:http（ABI v29 动态路由注册）"
        );
        let mut expected = SessionApiDispatcher::API_NAMES
            .iter()
            .map(|s| s.to_string())
            .collect::<Vec<_>>();
        expected.sort();
        let mut actual = manifest.api.clone();
        actual.sort();
        assert_eq!(actual, expected, "manifest api 必须与 trait 声明一致");
        assert_eq!(
            manifest.api.len(),
            34,
            "pairing 八项 + trust 两项（list/revoke）+ consent 一项（decide）+ config 三项 + \
             session-create 一项（票 09）+ 会话动作四项（票 10 restart/remove/rename/resize）\
             + 票 11 annotate + devices-connect-list 两项 + 票 02 quick-actions-import 一项 + \
             2026-09-22 认证记录下沉五项（auth-records-import / devices-list / history-list / \
             connection-touch / connection-close）+ 会话引擎下沉 P1 登记域读取面两项 \
             （session-list / session-get）+ P1-b 停止/输入两项（session-close / session-input）\
             + 票 08 历史快照一项（session-history，websocket 业务下沉）\
             + 票 09b WS 会话控制词表分派一项（session-ws-control）\
             + v32 认证中心组合式出口一项（auth-grant，ADR 0031：宿主 \
             `auth-method-invoke` 零解析窄转发到它，未声明即被互调门禁整片拒）"
        );
    }

    /// 宿主同一插件只保留一个定时器；activate 多注册一次就会顶掉前一个。
    #[test]
    fn activate_registers_exactly_one_timer() {
        let src = include_str!("lib.rs");
        let body = src
            .split("fn activate() -> anyhow::Result<()> {")
            .nth(1)
            .expect("activate body must exist")
            .split("#[cfg(test)]")
            .next()
            .expect("activate body ends before tests");
        assert_eq!(
            body.matches("timer_register(").count(),
            1,
            "activate 必须只注册一个宿主定时器：重复注册会中止旧句柄"
        );
        assert!(
            body.contains("tick::TICK_COMMAND"),
            "activate 必须注册统一 tick 命令"
        );
        assert!(
            !body.contains("SCHEDULER_TICK_COMMAND") && !body.contains("register_timer()"),
            "activate 不得再注册任务域或编排域各自的定时器"
        );
    }

    /// 统一 tick 的命令名是宿主回调契约，改名必须同步升级路径与回归断言。
    #[test]
    fn unified_tick_command_name_is_stable() {
        assert_eq!(tick::TICK_COMMAND, "bedcode.tick");
    }

    /// 命令面：状态命令回传 manifest 声明（含四域），未知命令显性报错（禁止静默）
    #[test]
    fn invoke_command_status_roundtrips_manifest_and_rejects_unknown() {
        let status = SessionPlugin::invoke_command("session.status", serde_json::json!({}))
            .expect("session.status 可调用");
        assert_eq!(status["plugin"], "com.wasmnest.bedcode");
        assert_eq!(
            status["domains"],
            serde_json::json!([
                "pairing",
                "trust",
                "consent",
                "config",
                // ADR 0003：项目容器（一级容器 + 容器迁移）
                "project",
                "session",
                "devices",
                "environment",
                // 票 15：任务域后端①（Agent 集成 + 会话状态）落地
                "task"
            ])
        );
        assert_eq!(
            status["permissions"],
            serde_json::json!(SessionPlugin::manifest().permissions)
        );

        let err = SessionPlugin::invoke_command("session.ghost", serde_json::Value::Null)
            .expect_err("未知命令必须报错");
        assert!(
            err.to_string().contains("Unknown command"),
            "错误信息需含命令名上下文, got: {err}"
        );
    }

    /// 命令面参数校验：trust.revoke 缺 id / consent.decide 载荷非法 → 显性报错
    /// （不猜测语义，不静默走空 id）
    #[test]
    fn invoke_command_rejects_malformed_args() {
        let err = SessionPlugin::invoke_command("session.trust.revoke", serde_json::json!({}))
            .expect_err("缺 id 必须报错");
        assert!(err.to_string().contains("id required"), "got: {err}");

        let err = SessionPlugin::invoke_command(
            "session.consent.decide",
            serde_json::json!({ "nodeId": 1 }),
        )
        .expect_err("载荷非法必须报错");
        assert!(
            err.to_string().contains("invalid consent request"),
            "got: {err}"
        );
    }

    /// Agent 池命令面接线：`agent.profile.*` 必须**先于** `agent.*` 的 hub 转发
    /// 被池域截获。
    ///
    /// 回归锁（2026-11-07 实机 bug）：分派表只写了 `agent.*` → hub，缺池域分支，
    /// 于是五个池命令全被 hub 兜底判成 `unknown command: agent.profile.list`，
    /// 前端只能报通用文案「操作未完成，请稍后重试」（agent 池整面不可用）。
    /// native 下池命令依赖宿主私有库，实现体显性失败——断言的正是**这条错误
    /// 文案**（区别于 hub 的 `unknown command`），证明分派落在池域而不是 hub。
    #[test]
    fn agent_profile_commands_route_to_pool_before_hub() {
        for command in [
            crate::agent_pool::LIST_COMMAND,
            crate::agent_pool::CREATE_COMMAND,
            crate::agent_pool::UPDATE_COMMAND,
            crate::agent_pool::DELETE_COMMAND,
            crate::agent_pool::OPTIONS_COMMAND,
        ] {
            let err = SessionPlugin::invoke_command(command, serde_json::json!({}))
                .expect_err("native 下池命令不可用，必须显性失败");
            let text = err.to_string();
            assert!(
                text.contains("only available in the wasm host"),
                "{command} 必须派发到 agent_pool（而非 hub 的 unknown command）: {text}"
            );
        }
    }

    /// 票 05 命令面接线：`session.auth.rotate-key` 必须**派发到轮换实现体**而非
    /// 落到 `Unknown command` 兜底。
    ///
    /// native（cargo test）下密钥环依赖宿主 secret-store，轮换实现体显性失败——
    /// 断言的正是**这条错误文案**（区别于未知命令的 `Unknown command`）。它锁住
    /// 「命令面确实接到了 `rotate_signing_key`，且失败是显性的（不静默成功）」。
    /// 跨代验签 / 宽限期 / 幂等的真实行为由 `auth_http::jwt` 与 `pairing::keys`
    /// 的 wasm 侧用例覆盖（那里有真密钥环）。
    #[test]
    fn rotate_key_command_face_routes_to_rotation_and_fails_loudly_on_native() {
        let err = SessionPlugin::invoke_command("session.auth.rotate-key", serde_json::json!({}))
            .expect_err("native 下密钥环不可用，必须显性失败");
        assert!(
            err.to_string().contains("unavailable outside wasm runtime"),
            "必须派发到轮换实现体（而非 Unknown command）: {err}"
        );
    }

    /// issue #6 命令面接线：`session.auth.center-status` 经互调问认证中心，并把
    /// 三态如实映射为旧 wire `{registered, centerId? | error?}`。
    ///
    /// 纯映射函数在这里直测三个分支；「读不到 / 畸形」必须抛错（调用方按状态未知
    /// 呈现），不能伪装成 `registered:false`（那会把通信故障误报成中心没就位）。
    #[test]
    fn center_status_maps_auth_center_states() {
        let registered = map_auth_center_status(&serde_json::json!({
            "state": "registered",
            "reason": null,
            "owner": "com.wasmnest.auth-center",
            "centerId": "authc-1234",
            "methods": [],
        }))
        .expect("registered");
        assert_eq!(registered["registered"], true);
        assert_eq!(registered["centerId"], "authc-1234");

        let not_ready = map_auth_center_status(&serde_json::json!({
            "state": "not_ready",
            "reason": "permission denied",
        }))
        .expect("not_ready");
        assert_eq!(not_ready["registered"], false);
        assert_eq!(not_ready["error"], "permission denied", "失败原因必须透出");

        for malformed in [
            serde_json::json!({ "state": "unknown", "reason": "host-call-failed" }),
            serde_json::json!({ "state": "weird" }),
            serde_json::json!({}),
        ] {
            let err = map_auth_center_status(&malformed)
                .expect_err("读不到 / 不可判读必须抛错，不伪装成未就位");
            assert!(err.contains("auth center status unavailable"), "got: {err}");
        }
    }

    /// 命令面在 native 下同样显性失败（转发层不可用，不落 Unknown command）
    #[test]
    fn center_status_command_fails_loudly_on_native() {
        let err =
            SessionPlugin::invoke_command("session.auth.center-status", serde_json::json!({}))
                .expect_err("native 无互调宿主，必须显性失败");
        assert!(
            err.to_string().contains("unavailable outside wasm runtime"),
            "必须派发到认证中心转发层（而非 Unknown command）: {err}"
        );
    }

    /// native 命令面：宿主原语不可用（非 wasm 目标）→ 显性失败，不静默返回空视图
    /// （空列表会被消费方读成「没有任何信任设备」，是危险的默认值）
    #[test]
    fn native_trust_command_fails_loudly() {
        let err = SessionPlugin::invoke_command("session.trust.list", serde_json::json!({}))
            .expect_err("native 必须显性失败");
        assert!(
            err.to_string().contains("unavailable outside wasm runtime"),
            "got: {err}"
        );
    }

    /// 生成 → 宿主 DTO 形状（code/created_at/expires_in 三字段，expires_in=剩余）
    #[test]
    fn ticket13_command_face_fails_loudly_on_native() {
        // 三条命令均依赖 wasm 专属宿主原语（create-with-spec / close / host-platform），
        // native（cargo test）下链接中无对应符号 → 显性失败。静默返回空视图会被
        // 消费方读成「会话已创建 / 已停止 / 没有发行版」，是最危险的默认值。
        for cmd in [
            "session.create",
            "session.close",
            "session.environment.wsl-distros",
        ] {
            let err = SessionPlugin::invoke_command(
                cmd,
                serde_json::json!({ "configId": "c1", "sessionId": "s1" }),
            )
            .expect_err("native 必须显性失败");
            assert!(
                err.to_string().contains("unavailable outside wasm runtime"),
                "{cmd} 错误信息缺上下文: {err}"
            );
        }
    }

    /// 票 15 命令面接线：任务域命令已挂进 `invoke_command` 分发，未知命令显性报错
    ///
    /// `supported-agents` 是纯计算面（agent registry，无宿主调用），native 下即可
    /// 断言其输出——它同时是「搬迁前后同一输入 → 同一输出」的对照锚点：返回集合
    /// 必须与旧插件 `agent::list_supported()` 逐项一致（此处按名钉死，改名即红）。
    #[test]
    fn task_command_face_routes_agent_registry_and_rejects_unknown() {
        let v =
            SessionPlugin::invoke_command("session.task.supported-agents", serde_json::json!({}))
                .expect("supported-agents 已接线");
        assert_eq!(
            v["agents"],
            serde_json::json!(["claude", "pi", "codex", "opencode"]),
            "agent 能力清单必须与旧插件顺序与内容一致（对照基准）"
        );

        let err = SessionPlugin::invoke_command("session.task.ghost", serde_json::Value::Null)
            .expect_err("未知任务命令必须报错");
        assert!(
            err.to_string().contains("Unknown command"),
            "命令名漂移必须显性报错, got: {err}"
        );
    }

    /// 生成 → 宿主 DTO 形状（code/created_at/expires_in 三字段，expires_in=剩余）
    #[test]
    fn pairing_generate_returns_host_dto_shape() {
        let _guard = pairing_state_guard();
        reset_pairing_state();
        let v = pair_code_generate(300).expect("generate");
        assert_eq!(v["code"].as_str().expect("code").len(), 6);
        assert!(v["code"]
            .as_str()
            .unwrap()
            .chars()
            .all(|c| c.is_ascii_digit()));
        assert!(
            pairing::code::parse_rfc3339_utc(v["created_at"].as_str().expect("created_at"))
                .is_some(),
            "created_at 必须 RFC3339: {}",
            v["created_at"]
        );
        let expires = v["expires_in"].as_u64().expect("expires_in");
        assert!(expires <= 300, "expires_in 为剩余秒，必须 <= ttl");
    }

    /// 生成 → 状态 → 验证 → 一次性失效 → 清除（宿主桥接贯穿的同一状态机）
    #[test]
    fn pairing_verify_is_single_use() {
        let _guard = pairing_state_guard();
        reset_pairing_state();
        let v = pair_code_generate(300).expect("generate");
        let code = v["code"].as_str().expect("code").to_string();

        let status = pair_code_status().expect("status");
        assert_eq!(status.expect("当前码存在")["code"], code.as_str());

        assert!(pair_code_verify(&code).expect("verify"));
        assert!(
            !pair_code_verify(&code).expect("reuse"),
            "一次性：二次验证失败"
        );
        assert!(
            pair_code_status().expect("status after").is_none(),
            "消耗后无当前码"
        );
    }

    /// 篡改（错误码）拒绝后正确码仍可用；清除后一律失败
    #[test]
    fn pairing_rejects_tampered_code_and_after_clear() {
        let _guard = pairing_state_guard();
        reset_pairing_state();
        let v = pair_code_generate(300).expect("generate");
        let code = v["code"].as_str().expect("code").to_string();
        let tampered = if code == "000000" { "111111" } else { "000000" };
        assert!(!pair_code_verify(tampered).expect("wrong"), "错误码拒绝");
        // 错误码不消耗：正确码仍可验证（宿主 verify_and_consume 同语义）
        assert!(pair_code_verify(&code).expect("correct after wrong"));

        reset_pairing_state();
        pair_code_generate(300).expect("generate");
        SessionPlugin::pairing_code_clear().expect("clear");
        assert!(
            !pair_code_verify("anything").expect("after clear"),
            "清除后验证失败"
        );
        assert!(pair_code_status().expect("status").is_none());
    }

    /// QR：生成 → 状态 → 验证消耗（一次性）→ 清除，reason 分类与宿主文案同构
    #[test]
    fn qr_generate_verify_single_use_and_clear() {
        let _guard = pairing_state_guard();
        reset_pairing_state();
        let v = qr_generate(300).expect("generate");
        let token = v["token"].as_str().expect("token").to_string();
        assert_eq!(token.len(), 32, "QR token 32 hex 字符");
        assert!(v["remaining"].as_u64().expect("remaining") <= 300);

        assert_eq!(
            qr_status().expect("status").expect("活跃 token")["token"],
            token.as_str()
        );
        assert_eq!(qr_verify(&token).expect("verify")["valid"], true);

        let again = qr_verify(&token).expect("reuse");
        assert_eq!(again["valid"], false);
        assert_eq!(
            again["reason"], "No active QR token",
            "成功消费即清除（宿主同语义）"
        );

        qr_generate(300).expect("generate");
        SessionPlugin::qr_code_clear().expect("clear");
        let none = qr_verify("ghost").expect("no active");
        assert_eq!(none["reason"], "No active QR token");
        assert!(qr_status().expect("status after").is_none());
    }
}

/// 命令面一致性、命名规范、行数红线与依赖方向锁。
#[cfg(test)]
mod command_surface_test;
/// 票 08 / D10 跨端契约测试：本插件的路由公理 × **真实**宿主 server 网关
///
/// 单独成文件而非并入上面的 `mod tests`：它带 8 个端口实现 + 两套闭环，且文件头
/// 有一整段「为什么现在才可能存在」的论证，与其余单测的可读性要求不同。形态与
/// 理由（为何不是 `tests/` 集成目标）见该文件头。
#[cfg(test)]
mod d10_contract_test;
