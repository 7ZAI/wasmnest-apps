//! 插件互调 api 契约：trait 定义与宏生成的 dispatcher。
//!
//! trait 的方法名对应 `plugin.json.api` 条目（宏在编译期比对防漂移），
//! 实现落在 [`api_impl`]。

use crate::consent;
use wasmnest_plugin_api::host::HostBus;
use wasmnest_plugin_api::plugin_api;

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

mod api_impl;
pub(crate) use api_impl::{
    pair_code_generate, pair_code_status, pair_code_verify, qr_verify, resolve_endpoint_path,
    session_get_view, session_input_write,
};
#[cfg(test)]
pub(crate) use api_impl::{qr_generate, qr_manager, qr_status, CURRENT_CODE};
