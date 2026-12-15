//! 会话登记域（会话引擎整体下沉 P1）——**会话真源 = 本插件**（P1-b 起）
//!
//! 宿主 `session/`（3759 行）的会话真源职责已迁入本域：登记 / 状态机 /
//! 生命周期分发 / 输出消费 / 输入转发。宿主只剩 PTY 引擎 + `host-pty` 原语。
//! 分阶段实施（spec `.scratch/2026-09-23-session-engine-downsink`）：
//!
//! - **P1-a**：登记 / 状态机 / 私有库真源落地 + 双写（宿主仍是权威）——已 land；
//! - **P1-b（本阶段）**：创建改走 `host-pty.spawn`（会话 id 由本插件自产、
//!   `WASMNEST_SESSION_ID` 由本插件注入、`pty_id` 落库），本域转权威；
//!   宿主窄转发层改经互调 api（`session-list` / `session-get` / `session-create` /
//!   `session-close` / `session-input` / `session-remove` / `session-rename` /
//!   `session-resize`）读会话事实；
//! - P1-c / P4：宿主 `session/` 整体退役（目录删除、host-session 12 原语退役）。
//!
//! ## P1-b 的诚实记账（不再有「镜像」）
//!
//! 双写期的 note_* 门面语义升级：从「按宿主事实记账的镜像」变为「真源写入」——
//! 宿主不再持有会话登记，本域记录是唯一事实；`runs` / `session_annotations`
//! 两张私有库表是落盘真源，内存注册表是它的镜像（写库先行）。
//!
//! ## 容器：会话记录就是「运行」（ADR 0003）
//!
//! 表名由 `sessions` 账本式重命名为 `runs`（容器迁移见 `project::migrate`），
//! 记录多出项目 / agent 归属列。**行不再随进程清空**：运行是历史，重启后仍要能
//! 打开看完整对话；启动对账只把上一进程的非终态运行收敛成 `Error` 并清空
//! `pty_id`（PTY 句柄是进程内存，句柄失效即不可能再有后续事件）。
//!
//! ## 生命周期驱动（P1-b 起由本域自持）
//!
//! 宿主 `SessionManager` 不再产生会话生命周期事件；本域改为自驱动：
//!
//! | 事实来源 | 覆盖 |
//! | --- | --- |
//! | 创建编排（`launch::create_via_host`） | Creating（agent 集成先于 spawn）/ Created / 广播 SessionCreated |
//! | 停止编排（[`close_via_pty`]） | Stopping（同步，kill 已发起） |
//! | `<owner>::pty:exit` 总线事件（[`on_pty_exit`]） | Stopped / Error 终态 + 广播 SessionStopped + 任务域收尾 |
//! | 动作编排（`actions`） | 移除 / 改名 / 归属登记 / 重启 |
//!
//! **终态单一发布者不变量**：`SessionStopped` 广播只在 [`on_pty_exit`] 一处发出
//! （自然退出与 kill 同路径），避免「kill 发起即广播 + 退出事件再广播」的双发竞态。
//!
//! ## 失败口径
//!
//! 真源写入失败**必须**显性可见（不再是双写期的 warn 降级）：会话面不可用时
//! 创建 / 停止 / 输入都应报错回给调用方；读取失败同样显性。只有**广播**是
//! 尽力投递（移动端同步通道故障不阻断会话面，warn 留痕）。

pub(crate) mod claim;
pub mod events;
pub(crate) mod hooks;
pub mod input_line;
pub mod model;
pub mod ops;
pub mod registry;
pub mod store;
pub mod view;

use crate::actions::RendererSource;
use model::{SessionRecord, SessionStatus};

#[cfg(target_arch = "wasm32")]
use std::sync::Mutex;

#[cfg(target_arch = "wasm32")]
use registry::Registry;
#[cfg(target_arch = "wasm32")]
use store::SessionStore;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::bus::owned_topic;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostBus, HostEvents, HostLog, HostPty};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::user_facing_string;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 进程级注册表实例（wasm 侧全插件共用一份；同实例串行访问，无需额外并发协议）
#[cfg(target_arch = "wasm32")]
static REGISTRY: Registry = Registry::new();

/// 提交行重建器（进程级；`session-input` 写入管线与停会话清理共用）
#[cfg(target_arch = "wasm32")]
static LINE_TRACKER: std::sync::OnceLock<input_line::SubmittedLineTracker> =
    std::sync::OnceLock::new();

/// 提交行重建器访问（懒初始化；同实例串行访问）
#[cfg(target_arch = "wasm32")]
fn line_tracker() -> &'static input_line::SubmittedLineTracker {
    LINE_TRACKER.get_or_init(input_line::SubmittedLineTracker::new)
}

/// 特殊键中只有 Enter 是「提交」语义，需喂给提交行重建器让任务域建任务行。
///
/// 其余组合键（Ctrl+C、方向键、Shift+Enter 等）是控制键或行内换行，直写不观察；
/// 与 [`crate::keys::special_key_to_pty_bytes`] 的 `enter` = `\r` 对应。移动端常把
/// 内容与 Enter 拆成两次写入，只有把回车字节喂回重建器，任务域才能看到提交行，
/// `task_history` 才会有记录（2026-11-13 回归）。
#[must_use]
pub fn is_submit_key(combo: &str) -> bool {
    combo == "enter"
}

/// 普通输入写入：提交行观察 → 任务域分发 → PTY 直写
#[cfg(target_arch = "wasm32")]
fn observe_and_write(session_id: &str, pty_id: &str, data: &str) -> Result<(), String> {
    for line in line_tracker().feed(session_id, data) {
        hooks::notify_submitted_input(&WasmHost, session_id, &line);
    }
    WasmHost
        .pty_write(pty_id, data.as_bytes())
        .map_err(|e| format!("host pty write failed: {}", e.message))
}

/// 是否有未提交草稿（PTY 斜杠命令注入前的闸门）：有草稿时宁可显性拒绝，
/// 也不把 `/model …` 拼进用户输入行后当 prompt 提交。
#[cfg(target_arch = "wasm32")]
pub fn has_pending_input(session_id: &str) -> bool {
    line_tracker().has_pending_input(session_id)
}

// ==================== 激活期装配（建表 + 进程域对账） ====================

/// 建表（幂等）+ 进程启动对账（把上一进程遗留的非终态运行收敛到 Error）
///
/// 对账理由：PTY 句柄在宿主进程内存里，进程重启后旧句柄必然失效——旧记录若仍
/// 标着 `Running`，列表会显示幽灵「运行中」，任务域的启动恢复也会误判「仍在册」
/// 而不收敛悬挂任务。收敛（而非删除）保证「关掉再打开历史还在」。
///
/// **P1-b 起失败必须阻断激活**（不再是双写期的「降级镜像」）：本域已是会话真源，
/// 建表失败 = 会话面不可用，继续激活只会让创建 / 停止 / 输入全线报「存储不可用」的
/// 半生不熟状态——显性失败让宿主把插件标记为不可用，用户路径立刻可见。
#[cfg(target_arch = "wasm32")]
pub fn ensure_schema_via_host() -> Result<(), String> {
    SessionStore::ensure_schema(&WasmHost)?;
    let converged = REGISTRY.converge_orphans(
        &WasmHost,
        &crate::config::model::now_rfc3339(),
        ORPHAN_RUN_REASON,
    )?;
    if converged > 0 {
        WasmHost.log_warn(&format!(
            "session registry: converged {converged} run(s) left non-terminal by the previous \
             host process to Error (pty handles are process-scoped)"
        ));
    }
    Ok(())
}

/// 启动对账写入的结束原因（`Error` 载荷；用户可见文案由前端按状态渲染，不解析它）
pub const ORPHAN_RUN_REASON: &str = "host process restarted; run interrupted";

#[cfg(not(target_arch = "wasm32"))]
pub fn ensure_schema_via_host() -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

// ==================== 真源写入（P1-b 起：本域即权威，失败显性） ====================

/// 会话概要（**类型化真源**）
///
/// 专项票 02 起 SDK `SyncEvent::SessionCreated.session` 就是这个类型本身
/// （`SyncEvent` 与宿主 `SyncPayload` 同 wire），不再有「宿主拿 Value 试着解析
/// 一下」的中间态——字段名与本域视图的对齐由编译期保证。
///
/// - `status` 是**展示字符串**（[`SessionStatus::wire_name`]）：状态机在本域，
///   折算成移动端要看的字符串是生产者的活，宿主不解读、也不兜底成空值。
///   `Error` 的描述文本不进 `status`（该字段形状是 String，塞对象会让整条载荷
///   解析失败）；错误详情留在本域记录与 `session-get` 视图。
/// - `task_status` / `task_reason` 取自注解槽（空串 = 缺失，与视图同判据）
#[cfg(target_arch = "wasm32")]
fn summary_view(record: &SessionRecord) -> wasmnest_plugin_api::wire::SessionSummary {
    let annotations = REGISTRY
        .annotations(&WasmHost, &record.id)
        .unwrap_or_default();
    let slot = |key: &str| annotations.get(key).filter(|v| !v.is_empty()).cloned();
    wasmnest_plugin_api::wire::SessionSummary {
        id: record.id.clone(),
        name: record.name.clone(),
        status: record.status.wire_name().to_string(),
        created_at: record.created_at.clone(),
        started_at: record.started_at.clone(),
        session_type: Some("pty".to_string()),
        config_id: (!record.config_id.is_empty()).then(|| record.config_id.clone()),
        task_status: slot("taskStatus"),
        task_reason: slot("taskReason"),
    }
}

/// 互调 api / WS 控制面 `session_list` 的逐条形状
///
/// = [`summary_view`] 的 JSON 投影**去掉 null 键**：「缺值不出现键」是这一路的
/// 历史形状（同步载荷那一路走类型化形状，`started_at` 会出 null），两条路的差异
/// 是既存的，本票按字节保持不变。
#[cfg(target_arch = "wasm32")]
fn summary_json(record: &SessionRecord) -> serde_json::Value {
    let mut value = serde_json::to_value(summary_view(record)).expect("SessionSummary 可序列化");
    if let Some(obj) = value.as_object_mut() {
        obj.retain(|_, v| !v.is_null());
    }
    value
}

/// 供编排方（launch）取某会话的创建广播概要
///
/// 不在册 / 读失败 → 显性 `Err`：创建刚刚登记过却读不到概要属真源断链，
/// 发一条只有 id 的空概比对移动端不发的后果更坏（前端按它渲染出无名会话条目）。
#[cfg(target_arch = "wasm32")]
pub fn summary_for(session_id: &str) -> Result<wasmnest_plugin_api::wire::SessionSummary, String> {
    match REGISTRY.get(&WasmHost, session_id) {
        Ok(Some(record)) => Ok(summary_view(&record)),
        Ok(None) => Err(format!("会话不在册（session_id={session_id}）")),
        Err(e) => Err(format!(
            "session summary read failed (session_id={session_id}): {e}"
        )),
    }
}

/// 会话创建登记（`launch::create_via_host` 调用；**真源写入**）
///
/// `start` / `source_device` 与宿主 `create_session_from_spec` 同参：决定初始
/// 状态（P1-b 起 `host-pty.spawn` 即起进程，恒 `Running`）与正统渲染端初始
/// 归属。`pty_id` 由调用方传入（spawn 回执）。
///
/// `project_id` / `agent_id` 是容器归属（ADR 0003）：从启动配置的目录与命令推断，
/// 由 `launch` 传入（配置 → 项目在 `project::ensure_for_directory_via_host` 里
/// 按需创建/复用）。缺省为空 = 未归属（仅配置目录为空的边缘配置会出现）。
#[cfg(target_arch = "wasm32")]
pub fn note_created(
    session_id: &str,
    pty_id: &str,
    config_id: &str,
    name: &str,
    start: bool,
    source_device: Option<&str>,
    project_id: Option<&str>,
    agent_id: Option<&str>,
) -> Result<(), String> {
    let record = ops::new_record(
        session_id,
        config_id,
        name,
        start,
        source_device,
        Some("com.wasmnest.bedcode"),
        &crate::config::model::now_rfc3339(),
    );
    let mut record = record;
    record.pty_id = Some(pty_id.to_string());
    record.project_id = project_id.map(str::to_string);
    record.agent_id = agent_id.map(str::to_string);
    REGISTRY.record(&WasmHost, &record)
}

/// 状态迁移（真源写入；非法迁移显性报错）
#[cfg(target_arch = "wasm32")]
pub fn note_status(session_id: &str, to: SessionStatus) -> Result<(), String> {
    REGISTRY
        .set_status(
            &WasmHost,
            session_id,
            to,
            &crate::config::model::now_rfc3339(),
        )
        .map(|_| ())
}

/// 会话移除（连带清注解槽 + 回收未确认窗口水位）
#[cfg(target_arch = "wasm32")]
pub fn note_removed(session_id: &str) -> Result<bool, String> {
    let removed = REGISTRY.remove(&WasmHost, session_id)?;
    // 会话销毁 → 输出背压水位/驻留态回收（重启换新 PTY，残留水位会误判为永久驻留）
    crate::output::forget_via_host(session_id);
    Ok(removed)
}

/// 恢复旧记录（重启重建失败时把摘掉的记录原样写回——旧会话永久消失是
/// 最坏结果，恢复后会话列表至少显示一个不可操作的记录，比凭空消失诚实）
///
/// 语义：`REGISTRY.record` 是 upsert（幂等），旧记录重新入册；注解槽等
/// 会话级状态不在此恢复（重启本来就要重算）
#[cfg(target_arch = "wasm32")]
pub fn note_restore(record: &SessionRecord) -> Result<(), String> {
    REGISTRY.record(&WasmHost, record)
}

/// 改名
#[cfg(target_arch = "wasm32")]
pub fn note_renamed(session_id: &str, name: &str) -> Result<(), String> {
    REGISTRY
        .set_name(
            &WasmHost,
            session_id,
            name,
            &crate::config::model::now_rfc3339(),
        )
        .map(|_| ())
}

/// 正统渲染端归属登记（尺寸裁决的登记事实）
#[cfg(target_arch = "wasm32")]
pub fn note_canonical(session_id: &str, source: &RendererSource) -> Result<(), String> {
    REGISTRY
        .set_canonical(
            &WasmHost,
            session_id,
            source,
            &crate::config::model::now_rfc3339(),
        )
        .map(|_| ())
}

/// 注解槽写入（会话不在册 → 显性报错，不写孤儿键）
#[cfg(target_arch = "wasm32")]
pub fn note_annotation(session_id: &str, key: &str, value: &str) -> Result<(), String> {
    match REGISTRY.annotate(&WasmHost, session_id, key, value)? {
        true => Ok(()),
        false => Err(user_facing_string(
            // ADR 0030 决定 6：业务码 = 插件 i18n 注册后的完整 key（宿主只透传不解释）
            "com.wasmnest.bedcode.session.error.sessionNotFound",
            serde_json::json!({ "sessionId": session_id }),
        )),
    }
}

/// 桥接心跳（`run-events` / `run-commands` 入站时刷新）
///
/// 只改 `bridge_seen_at`，**不**碰 `updated_at`（桥接在跑不是用户活动）。
/// 相同秒内的重复轮询不写库（`Registry::update` 的比较短路）；未知运行显性报错，
/// 调用方（路由）已经在入口校验过存在性，走到这里说明运行刚被移除。
#[cfg(target_arch = "wasm32")]
pub fn note_bridge_seen(session_id: &str, at: &str) -> Result<(), String> {
    let updated = REGISTRY.update(&WasmHost, session_id, |current| {
        let mut next = current.clone();
        next.bridge_seen_at = Some(at.to_string());
        Ok(next)
    })?;
    match updated {
        Some(_) => Ok(()),
        None => Err(format!("session not found: {session_id}")),
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn note_bridge_seen(_session_id: &str, _at: &str) -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

/// 结构化运行创建登记（ACP 域调用）：与 PTY 路径共用同一张 `runs` 表，
/// `pty_id` 恒为 None；`launch_mode = structured` 是唯一形态判据。
#[cfg(target_arch = "wasm32")]
pub fn note_structured_started(record: &SessionRecord) -> Result<(), String> {
    if record.launch_mode != model::LaunchMode::Structured {
        return Err("note_structured_started: launch mode must be structured".to_string());
    }
    REGISTRY.record(&WasmHost, record)
}

/// 通用运行记录更新（只改调用方声明的字段；写库先行、缓存随后）。
///
/// `None` = 运行不在册（调用方决定是否视为幂等）；闭包内错误原样上抛，
/// 不落半截更新。
#[cfg(target_arch = "wasm32")]
pub fn update_record_via_host<F>(
    session_id: &str,
    update: F,
) -> Result<Option<SessionRecord>, String>
where
    F: FnOnce(&mut SessionRecord) -> Result<(), String>,
{
    REGISTRY.update(&WasmHost, session_id, |current| {
        let mut next = current.clone();
        update(&mut next)?;
        Ok(next)
    })
}

/// 结构化运行失败留痕（原因码 + 摘要；摘要不得含正文与凭据）。
#[cfg(target_arch = "wasm32")]
pub fn note_structured_failure(session_id: &str, code: &str, summary: &str) -> Result<(), String> {
    let now = crate::config::model::now_rfc3339();
    update_record_via_host(session_id, |record| {
        record.failure_code = Some(code.to_string());
        record.failure_summary = Some(summary.to_string());
        record.updated_at = now.clone();
        Ok(())
    })?
    .ok_or_else(|| format!("session not found: {session_id}"))?;
    Ok(())
}

/// 结构化运行进程退出 → 终态收尾（与 `on_pty_exit` 同语义的单一发布点）。
///
/// `reason = "error"` 落 `Error`（附退出码摘要），其余落 `Stopped`；已终态幂等跳过。
/// 任务域仍按会话结束收尾，保证 agent 没机会推 task-status 时也能收敛。
#[cfg(target_arch = "wasm32")]
pub fn on_structured_exit(session_id: &str, reason: &str, exit_code: Option<i32>) {
    let record = match REGISTRY.get(&WasmHost, session_id) {
        Ok(Some(record)) => record,
        Ok(None) => {
            WasmHost.log_debug(&format!(
                "structured exit: run not found (session_id={session_id})"
            ));
            return;
        }
        Err(e) => {
            WasmHost.log_warn(&format!("structured exit: registry read failed: {e}"));
            return;
        }
    };
    if record.status.is_terminal() {
        WasmHost.log_debug(&format!(
            "structured exit: run already terminal (session_id={session_id})"
        ));
        return;
    }
    let now = crate::config::model::now_rfc3339();
    let to = if reason == "error" {
        SessionStatus::Error(exit_code.map(|code| format!("adapter exited with code {code}")))
    } else {
        SessionStatus::Stopped
    };
    match update_record_via_host(session_id, |next| {
        if next.status.is_terminal() {
            return Err("run already terminal".to_string());
        }
        next.status = to.clone();
        if next.stopped_at.is_none() {
            next.stopped_at = Some(now.clone());
        }
        next.updated_at = now.clone();
        Ok(())
    }) {
        Ok(Some(_)) => {}
        Ok(None) => return,
        Err(e) => {
            // 并发终态（task-status 已收口）→ 幂等忽略
            WasmHost.log_debug(&format!(
                "structured exit: status finalize skipped (session_id={session_id}): {e}"
            ));
            return;
        }
    }
    publish_terminal(&record, exit_code, "");
    WasmHost.log_info(&format!(
        "structured run terminated (session_id={session_id}, reason={reason}, exit_code={exit_code:?})"
    ));
}

/// 运行 meta 回填（agent 会话 id / 标题 / 模型；只写非空且有变化的字段）
///
/// 有变化时刷新 `updated_at`：meta 更新来自 agent 的真实活动（首条消息 / 标题），
/// 与桥接心跳不同。字段无变化时 `Registry::update` 不落库。
#[cfg(target_arch = "wasm32")]
pub fn note_run_meta(
    session_id: &str,
    agent_session_id: Option<&str>,
    title: Option<&str>,
    model: Option<&str>,
) -> Result<(), String> {
    let now = crate::config::model::now_rfc3339();
    let updated = REGISTRY.update(&WasmHost, session_id, |current| {
        let mut next = current.clone();
        if let Some(value) = agent_session_id.filter(|value| !value.is_empty()) {
            if next.agent_session_id.as_deref() != Some(value) {
                next.agent_session_id = Some(value.to_string());
            }
        }
        if let Some(value) = title.filter(|value| !value.is_empty()) {
            if next.title.as_deref() != Some(value) {
                next.title = Some(value.to_string());
            }
        }
        if let Some(value) = model.filter(|value| !value.is_empty()) {
            if next.model.as_deref() != Some(value) {
                next.model = Some(value.to_string());
            }
        }
        if next != *current {
            next.updated_at = now.clone();
        }
        Ok(next)
    })?;
    match updated {
        Some(_) => Ok(()),
        None => Err(format!("session not found: {session_id}")),
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn note_run_meta(
    _session_id: &str,
    _agent_session_id: Option<&str>,
    _title: Option<&str>,
    _model: Option<&str>,
) -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

/// 某会话的全部注解槽（键值对；不在册返回 `None`）
///
/// 供运行域读 `agent.thinking` 这类「不属于运行行形状」的控制状态：注解槽是
/// 既有唯一通用槽位，不为单个字段加库列（迁移成本 > 收益）。
#[cfg(target_arch = "wasm32")]
pub fn annotations_via_host(session_id: &str) -> Result<Option<Vec<(String, String)>>, String> {
    match REGISTRY.get(&WasmHost, session_id)? {
        Some(_) => Ok(Some(
            REGISTRY
                .annotations(&WasmHost, session_id)?
                .into_iter()
                .collect(),
        )),
        None => Ok(None),
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn annotations_via_host(_session_id: &str) -> Result<Option<Vec<(String, String)>>, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

/// REGISTRY 快照（桥接 run-attach 列举可服务运行用； Registry 是本域私有）
#[cfg(target_arch = "wasm32")]
pub fn records_snapshot_via_host() -> Result<Vec<model::SessionRecord>, String> {
    REGISTRY.all(&WasmHost)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn records_snapshot_via_host() -> Result<Vec<model::SessionRecord>, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

/// 桥接认领（`run-attach` 的存储面）：把 agent 会话绑定到本项目一条可服务运行上
///
/// 候选裁决（纯逻辑在 [`claim::claim_bridge_run`]，native 可测）由
/// 本函数喂 `REGISTRY` 快照并落库：幂等重绑只刷心跳；新认领（`claim = true`，
/// 仅事件驱动路径）写 `agent_session_id`（绑定即认领，先到先得）+ `bridge_seen_at`。
/// 无可认领运行返回 `None`（调用方显性回给扩展，扩展稍后重试）。
#[cfg(target_arch = "wasm32")]
pub fn bind_bridge_via_host(
    project_ids: &[String],
    agent_session_id: Option<&str>,
    claim: bool,
    now: &str,
) -> Result<Option<String>, String> {
    let records = REGISTRY.all(&WasmHost)?;
    let Some(record) = claim::claim_bridge_run(&records, project_ids, agent_session_id, claim)
    else {
        return Ok(None);
    };
    if agent_session_id.is_some() && record.agent_session_id.is_none() {
        note_run_meta(&record.id, agent_session_id, None, None)?;
    }
    note_bridge_seen(&record.id, now)?;
    Ok(Some(record.id.clone()))
}

#[cfg(not(target_arch = "wasm32"))]
pub fn bind_bridge_via_host(
    _project_ids: &[String],
    _agent_session_id: Option<&str>,
    _claim: bool,
    _now: &str,
) -> Result<Option<String>, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

/// 诊断快照（`session.status` 命令面）：`{count, active}`；读取失败只降级该字段
#[cfg(target_arch = "wasm32")]
pub fn diagnostics_via_host() -> serde_json::Value {
    match REGISTRY.all(&WasmHost) {
        Ok(records) => {
            let active = records.iter().filter(|r| ops::is_active(&r.status)).count();
            serde_json::json!({ "count": records.len(), "active": active })
        }
        Err(e) => {
            WasmHost.log_warn(&format!("session registry diagnostics degraded: {e}"));
            serde_json::json!({ "error": e })
        }
    }
}

// ==================== 读取面（互调 api `session-list` / `session-get` 的实现） ====================

/// 是否属于**终端会话面**（无项目归属的会话）
///
/// 项目运行的会话带 `project_id`（`launch.rs` 按配置目录 + 执行环境推断，
/// ADR 0003），它们在 `runs` 表里与终端会话同表共存，但归 `run.list` 消费。
/// 终端会话面（`session.list { scope: "session" }`）只列无归属的行——用户
/// 2026-11-06 裁定两套入口不互相透出。
///
/// 纯函数：不过滤链、不碰注册表，native 可全量断言（`list_views_via_host`
/// 是 wasm-gated 的）。
pub fn is_session_scope(project_id: Option<&str>) -> bool {
    !project_id.is_some_and(|v| !v.is_empty())
}

/// 全部会话的对外视图（`SessionInfoView` 形状，见 [`view`]）→ `{sessions: [...]}`
///
/// 可选入参 `{filter: "running"}`：只返回需要关窗确认的会话
/// （[`ops::needs_close_confirmation`]，Running / Starting / WaitingInput）——
/// 宿主窗口关闭守卫的专用过滤，判据语义在本域（2026-09-25 自宿主下沉）。
/// 缺省 / 其他值 = 全量（向后兼容，老调用方无感知）。
///
/// 可选入参 `{scope: "session"}`：**只返回终端会话面**（[`is_session_scope`]）。
/// 项目运行的会话行照常落库（项目工作台 / 任务队列 / agent 桥接都读它），但不再
/// 出现在终端会话列表里。
///
/// 两个入参正交：`filter=running` 是守卫判据（必须看全部，含项目运行——正在跑的
/// 项目会话同样要阻止关窗），`scope=session` 是列表面的可见性裁剪
/// （`hub/install` 也走 running 过滤且不需要裁剪）。
#[cfg(target_arch = "wasm32")]
pub fn list_views_via_host(draft: &serde_json::Value) -> Result<serde_json::Value, String> {
    let records = REGISTRY.all(&WasmHost)?;
    let filter_running = draft.get("filter").and_then(|v| v.as_str()) == Some("running");
    let session_scope = draft.get("scope").and_then(|v| v.as_str()) == Some("session");
    let mut sessions = Vec::with_capacity(records.len());
    for record in records {
        // 终端会话面只认无项目归属的行；带 project_id 的属于项目运行，归 run.list
        if session_scope && !is_session_scope(record.project_id.as_deref()) {
            continue;
        }
        if filter_running && !ops::needs_close_confirmation(&record.status) {
            continue;
        }
        sessions.push(view_of_record(&record)?);
    }
    Ok(serde_json::json!({ "sessions": sessions }))
}

/// 全部会话的 SessionSummary 形状（snake_case wire，票 09b/09c WS 控制面
/// `session_list` 载荷）→ `{sessions: [...]}`；逐条形状与 [`summary_json`]
/// 同源（id/name/status/created_at/started_at/session_type/config_id/
/// task_status/task_reason），供 [`crate::ws_control`] 直接回包。
#[cfg(target_arch = "wasm32")]
pub fn summaries_json() -> Result<serde_json::Value, String> {
    let records = REGISTRY.all(&WasmHost)?;
    let mut sessions = Vec::with_capacity(records.len());
    for record in records {
        sessions.push(summary_json(&record));
    }
    Ok(serde_json::json!({ "sessions": sessions }))
}

/// 单个会话的对外视图；不在册 → `Ok(None)`（调用方按「无此会话」分类，不产半成品）
#[cfg(target_arch = "wasm32")]
pub fn view_via_host(session_id: &str) -> Result<Option<serde_json::Value>, String> {
    match REGISTRY.get(&WasmHost, session_id)? {
        None => Ok(None),
        Some(record) => Ok(Some(view_of_record(&record)?)),
    }
}

/// 完整记录读取（含 `pty_id` / `canonical_renderer` / `name` 等内部事实；
/// 供动作编排域（actions）与内部消费方使用，不经互调面出网）
#[cfg(target_arch = "wasm32")]
pub fn record_via_host(session_id: &str) -> Result<Option<SessionRecord>, String> {
    REGISTRY.get(&WasmHost, session_id)
}

/// 记录 + 其注解槽 → 视图 JSON（告警在此落日志，视图函数保持纯逻辑）
#[cfg(target_arch = "wasm32")]
fn view_of_record(record: &model::SessionRecord) -> Result<serde_json::Value, String> {
    let annotations = REGISTRY.annotations(&WasmHost, &record.id)?;
    let (view, warning) = view::view_json(record, &annotations);
    if let Some(text) = warning {
        WasmHost.log_warn(&text);
    }
    Ok(view)
}

/// 内部消费方（本插件各域）读取会话**原始记录 + 注解槽**数组（含 `ptyId` /
/// `canonicalRenderer` / `owner` 等私有字段——只供插件内部派生，不经互调面出网）。
///
/// 与宿主旧 `host-session.list-sessions` 的数组形状同构（camelCase 记录 +
/// `annotations` 槽对象），供设备派生视图 / 任务域回填等域级消费方零改动迁移。
#[cfg(target_arch = "wasm32")]
pub fn internal_records_json() -> Result<serde_json::Value, String> {
    let records = REGISTRY.all(&WasmHost)?;
    let mut out = Vec::with_capacity(records.len());
    for record in records {
        let mut json = serde_json::to_value(&record)
            .map_err(|e| format!("session record serialize failed: {e}"))?;
        let annotations = REGISTRY.annotations(&WasmHost, &record.id)?;
        json["annotations"] = serde_json::json!(annotations);
        out.push(json);
    }
    Ok(serde_json::json!(out))
}

/// 「仍在册」的运行 id（**非终态**）——任务域启动恢复的判据面
///
/// 与 [`internal_records_json`] 的区别：后者含历史（终态）运行，用它判 live 会把
/// 上一进程的运行误当成「还活着」，悬挂任务因此永不被收敛。
#[cfg(target_arch = "wasm32")]
pub fn live_ids_via_host() -> Result<Vec<String>, String> {
    REGISTRY.live_ids(&WasmHost)
}

/// 运行活动快照（项目列表的派生统计输入：活跃数 / 最近活动 / 最近 agent）
#[cfg(target_arch = "wasm32")]
pub fn run_activity_via_host() -> Result<Vec<model::RunActivity>, String> {
    Ok(REGISTRY
        .all(&WasmHost)?
        .into_iter()
        .map(|record| model::RunActivity {
            project_id: record.project_id.clone(),
            agent_id: record.agent_id.clone(),
            updated_at: record.updated_at.clone(),
            active: !record.status.is_terminal(),
        })
        .collect())
}

/// 某项目下的运行列表（`project.list` 的派生面与项目工作台的运行列表）
///
/// 与 `session-list`（`SessionInfoView`，有逐字形状锁、服务移动端）**不同形状**：
/// 这里带项目 / agent / 标题 / 模型等容器字段，只供桌面项目面消费。
///
/// 顺序 = **最新在前**（工作台要的是「刚才那条跑完了吗」，不是考古）。注册表给的是
/// `created_at, id` 升序，这里整体反转即可（同一稳定序的逆序仍稳定）。
#[cfg(target_arch = "wasm32")]
pub fn list_runs_via_host(project_id: Option<&str>) -> Result<serde_json::Value, String> {
    let records = REGISTRY.all(&WasmHost)?;
    let now = crate::config::model::now_rfc3339();
    let mut runs = Vec::new();
    for record in records.into_iter().rev() {
        if let Some(project) = project_id {
            if record.project_id.as_deref() != Some(project) {
                continue;
            }
        }
        runs.push(view::run_json(&record, &now));
    }
    Ok(serde_json::json!({ "runs": runs }))
}

/// 移除某项目下的全部运行（项目移除的级联面）
///
/// 调用方（`project::remove_via_host`）必须先确认没有非终态运行——本函数只做删除，
/// 不做「先杀进程」的编排：静默 kill 用户正在跑的 agent 比拒绝删除更坏。
#[cfg(target_arch = "wasm32")]
pub fn remove_runs_of_project_via_host(project_id: &str) -> Result<usize, String> {
    // 输出背压水位/驻留态按运行 id 记账：删除后同 id 新运行会误判驻留，先收集再回收
    let doomed: Vec<String> = REGISTRY
        .all(&WasmHost)?
        .into_iter()
        .filter(|r| r.project_id.as_deref() == Some(project_id))
        .map(|r| r.id)
        .collect();
    let removed = REGISTRY.remove_by_project(&WasmHost, project_id)?;
    for id in doomed {
        crate::output::forget_via_host(&id);
        line_tracker().remove_session(&id);
    }
    Ok(removed)
}

/// 某项目下是否有非终态运行（项目删除的前置校验）
#[cfg(target_arch = "wasm32")]
pub fn active_runs_of_project_via_host(project_id: &str) -> Result<usize, String> {
    Ok(REGISTRY
        .all(&WasmHost)?
        .into_iter()
        .filter(|r| r.project_id.as_deref() == Some(project_id) && !r.status.is_terminal())
        .count())
}

// ==================== 停止编排（互调 api `session-close` / 队列超时关闭共用） ====================

/// 待 pty:exit 到达时广播 `SessionStopped` 的来源设备名（kill 发起时登记、
/// 退出事件到达时消耗）——`SessionStopped` 广播只在 [`on_pty_exit`] 一处发出，
/// 但 `source_device` 只存在于 kill 请求侧，故经此表跨事件传递。
#[cfg(target_arch = "wasm32")]
static PENDING_STOP_SOURCE: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

/// 停止会话：登记 `Stopping`（同步）→ 发起 `host-pty.kill`（异步终止）→
/// 终态由 `<owner>::pty:exit` 事件驱动（[`on_pty_exit`]：翻 `Stopped` +
/// 广播 `SessionStopped` + 任务域收尾）。
///
/// 语义对齐内核 `kill_session_with_source`：
/// - 未知会话显性报错；
/// - 已终态（Stopped / Error）→ 幂等 `Ok`（**不**重复广播——比内核的重复
///   广播更干净，记账于 spec）；
/// - `Stopping`（并发停止在途）→ 幂等 `Ok`；
/// - kill 失败（句柄已摘除 = 进程已自然退出）→ `Ok`（退出事件已/将广播，
///   不做第二次终态处理）。
#[cfg(target_arch = "wasm32")]
pub fn close_via_pty(session_id: &str, source_device: Option<&str>) -> Result<(), String> {
    let record = REGISTRY.get(&WasmHost, session_id)?.ok_or_else(|| {
        user_facing_string(
            "com.wasmnest.bedcode.session.error.sessionNotFound",
            serde_json::json!({ "sessionId": session_id }),
        )
    })?;
    // 停止即回收输出背压水位/驻留态：进程终止后环不再产出，残留水位无意义
    // （重启会走 `note_removed` → 新 PTY 环偏移从 0 起，需与旧水位彻底解耦）
    crate::output::forget_via_host(session_id);
    match &record.status {
        SessionStatus::Stopped | SessionStatus::Error(_) | SessionStatus::Stopping => {
            return Ok(());
        }
        _ => {}
    }
    let Some(pty_id) = record.pty_id.as_deref() else {
        return Err(format!("会话缺少 PTY 句柄，无法停止：{session_id}"));
    };
    // Stopping 先落（kill 与退出事件之间的过渡态；失败按在途处理——退出事件
    // 会把状态推到终态，这里不因状态机竞态阻塞停止请求）
    if let Err(e) = note_status(session_id, SessionStatus::Stopping) {
        WasmHost.log_warn(&format!(
            "close: status note to Stopping failed (session_id={session_id}): {e}"
        ));
    }
    PENDING_STOP_SOURCE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .push((
            session_id.to_string(),
            source_device.unwrap_or_default().to_string(),
        ));
    match WasmHost.pty_kill(pty_id) {
        Ok(()) => Ok(()),
        Err(e) => {
            let msg = e.to_string();
            if msg.contains("not found") || msg.contains("not owner") {
                // 句柄已摘除 = 进程已自然退出：退出事件已（或将）完成终态处理，
                // 这里只清掉待广播的来源登记，不重复处理
                WasmHost.log_debug(&format!(
                    "close: pty already gone, exit event will finalize (session_id={session_id}): {msg}"
                ));
                drain_pending_stop(session_id);
                Ok(())
            } else {
                drain_pending_stop(session_id);
                Err(format!("host pty kill failed: {msg}"))
            }
        }
    }
}

/// 取出并移除某会话的待广播来源设备名
#[cfg(target_arch = "wasm32")]
fn drain_pending_stop(session_id: &str) -> Option<String> {
    let mut pending = PENDING_STOP_SOURCE
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let idx = pending.iter().position(|(id, _)| id == session_id)?;
    Some(pending.remove(idx).1)
}

// ==================== 输入转发（互调 api `session-input`） ====================

/// 普通输入写入：提交行重建 → 任务域分发 → `host-pty.write`
///
/// 语义对齐内核 `SessionManager::write_input` 的观察部分（ADR 0001）：
/// - 提交行重建（[`input_line`]）在**写入前**完成，任务域只看到已提交行；
/// - 重建为纯观察：失败只降级任务域，输入照写（D7）；
/// - 写入后的状态恒 `Running`（P1-b 起会话创建即 Running，无需迁移）。
///
/// 特殊键（票 06 下沉）：`special_key` 为按键组合串（如 `"ctrl+c"`）时，
/// 本插件自译（[`crate::keys`]）成 ANSI/ASCII 转义字节后**直写**——除 Enter 外
/// 绕过提交行重建与任务域观察（用户裁定统一直写语义：Ctrl+C 就是 `\x03` 直接进 pty），
/// 宿主不再消费按键组合类型。Enter 是提交键，额外把 `\r` 喂给重建器，让任务域
/// 观察到「用户刚提交的那一行」（见 [`is_submit_key`]）。提交键与 `data` 同来时
/// 先按普通输入写，不丢内容；其余控制键维持直写语义。
#[cfg(target_arch = "wasm32")]
pub fn input_via_pty(
    session_id: &str,
    data: &str,
    special_key: Option<&str>,
) -> Result<(), String> {
    let record = REGISTRY.get(&WasmHost, session_id)?.ok_or_else(|| {
        user_facing_string(
            "com.wasmnest.bedcode.session.error.sessionNotFound",
            serde_json::json!({ "sessionId": session_id }),
        )
    })?;
    let Some(pty_id) = record.pty_id.as_deref() else {
        return Err(format!("会话缺少 PTY 句柄，无法写入：{session_id}"));
    };
    // 特殊键：自译自写；Enter 额外触发提交行观察，其余键仍绕过（见模块文档）
    if let Some(combo) = special_key {
        let bytes = crate::keys::special_key_to_pty_bytes(combo)
            .ok_or_else(|| format!("unsupported special key: {combo}"))?;
        // Enter 的回车字节要喂回重建器：HTTP / WS 通道常把内容与 Enter 拆成
        // 两次写入，第一次的 data 已在缓冲里，这次的 \r 让它成为完整提交行 →
        // 任务域建 task_history 行。空提交产出空行，由 handle_submitted_input 过滤。
        if is_submit_key(combo) {
            // data 与 Enter 同来时（未拆分的通道）按普通输入先写，避免丢内容
            if !data.is_empty() {
                observe_and_write(session_id, pty_id, data)?;
            }
            for line in line_tracker().feed(session_id, "\r") {
                hooks::notify_submitted_input(&WasmHost, session_id, &line);
            }
        }
        return WasmHost
            .pty_write(pty_id, &bytes)
            .map_err(|e| format!("host pty write failed: {}", e.message));
    }
    observe_and_write(session_id, pty_id, data)
}

// ==================== 进程退出 → 终态收尾（唯一 SessionStopped 广播点） ====================

/// 终态收尾的单一发布点：PTY 退出与 ACP sidecar 退出都经这里发布
/// `SessionStopped`、通知任务域并清理提交行缓冲。
#[cfg(target_arch = "wasm32")]
fn publish_terminal(record: &SessionRecord, exit_code: Option<i32>, source_device: &str) {
    events::publish_stopped(&record.id, &record.name, source_device);
    hooks::notify_session_end(
        &WasmHost,
        &record.id,
        exit_code,
        model::SessionEndTrigger::PtyExit,
    );
    line_tracker().remove_session(&record.id);
}

/// 进程退出事件（任意原因：自然退出 / kill / 启动错误）→ 终态收尾
///
/// 载荷 `{ ptyId, reason, exitCode? }`（camelCase；reason =
/// `"stopped" | "killed" | "error"`）。按 `ptyId` 反查会话记录：
/// - 不在册（已移除 / 非本插件句柄）→ 忽略（不产生孤儿终态）；
/// - 已终态（重复事件）→ 幂等忽略（单一发布者不变量）；
/// - 否则：翻 `Stopped` / `Error` + 广播 `SessionStopped`（kill 的来源设备名
///   经 [`PENDING_STOP_SOURCE`] 跨事件传递）+ 任务域会话结束收尾 +
///   提交行缓冲清理（残余内容不补发）。
#[cfg(target_arch = "wasm32")]
pub fn on_pty_exit(pty_id: &str, reason: &str, exit_code: Option<i32>) {
    let record = match find_by_pty(pty_id) {
        Ok(Some(r)) => r,
        Ok(None) => {
            WasmHost.log_debug(&format!(
                "pty exit: no tracked session for pty (pty_id={pty_id}, reason={reason})"
            ));
            return;
        }
        Err(e) => {
            WasmHost.log_warn(&format!("pty exit: registry read failed: {e}"));
            return;
        }
    };
    let session_id = record.id.clone();
    if record.status.is_terminal() {
        WasmHost.log_debug(&format!(
            "pty exit: session already terminal, idempotent skip (session_id={session_id})"
        ));
        return;
    }
    let to = if reason == "error" {
        SessionStatus::Error(exit_code.map(|c| format!("pty exited with error code {c}")))
    } else {
        SessionStatus::Stopped
    };
    match note_status(&session_id, to) {
        Ok(()) => {}
        Err(e) => {
            // 状态机拒绝（如已由并发路径置 Stopped）→ 幂等忽略
            WasmHost.log_debug(&format!(
                "pty exit: status transition skipped (session_id={session_id}): {e}"
            ));
            return;
        }
    }
    // 广播 SessionStopped（kill 请求携带的来源设备名；自然退出为空串）
    let source_device = drain_pending_stop(&session_id).unwrap_or_default();
    publish_terminal(&record, exit_code, &source_device);
    WasmHost.log_info(&format!(
        "session terminated via pty exit (session_id={session_id}, pty_id={pty_id}, reason={reason}, exit_code={exit_code:?})"
    ));
}

/// 按 pty_id 反查会话记录（退出事件回寻；同 pty 多条记录取其一——记录是
/// 唯一 pty 的镜像，正常不重复）
#[cfg(target_arch = "wasm32")]
fn find_by_pty(pty_id: &str) -> Result<Option<SessionRecord>, String> {
    Ok(REGISTRY
        .all(&WasmHost)?
        .into_iter()
        .find(|r| r.pty_id.as_deref() == Some(pty_id)))
}

/// 按 pty_id 取会话 id（票 04：WS 终端连接在 pty:exit 后按会话收尾停止帧；
/// 读失败 / 不在册 → `None`，调用方跳过终端收尾不阻断终态处理）
#[cfg(target_arch = "wasm32")]
pub fn session_id_by_pty(pty_id: &str) -> Option<String> {
    match find_by_pty(pty_id) {
        Ok(Some(record)) => Some(record.id),
        _ => None,
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn session_id_by_pty(_pty_id: &str) -> Option<String> {
    None
}

// ==================== native：无私有库，编排入口为空实现 ====================
//
// native（cargo test）下 `WasmHost` 没有 `SessionStore` / `HostPty` impl
// （wasm 专属 import 符号不在 native 链接），故真源写入与编排入口是空实现——
// 与 `actions::flush_pending_restart` 的 native 分档同模式。native 单测覆盖的
// 是 [`ops`] / [`registry`] / [`store`] / [`input_line`] 的纯逻辑与端口语义。

#[cfg(not(target_arch = "wasm32"))]
pub fn note_created(
    _session_id: &str,
    _pty_id: &str,
    _config_id: &str,
    _name: &str,
    _start: bool,
    _source_device: Option<&str>,
    _project_id: Option<&str>,
    _agent_id: Option<&str>,
) -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn note_status(_session_id: &str, _to: SessionStatus) -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn note_removed(_session_id: &str) -> Result<bool, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn note_restore(_record: &SessionRecord) -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn note_renamed(_session_id: &str, _name: &str) -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn note_canonical(_session_id: &str, _source: &RendererSource) -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn note_annotation(_session_id: &str, _key: &str, _value: &str) -> Result<(), String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn diagnostics_via_host() -> serde_json::Value {
    serde_json::json!({ "available": false })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn list_views_via_host(_draft: &serde_json::Value) -> Result<serde_json::Value, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn summaries_json() -> Result<serde_json::Value, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn view_via_host(_session_id: &str) -> Result<Option<serde_json::Value>, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn record_via_host(_session_id: &str) -> Result<Option<SessionRecord>, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn internal_records_json() -> Result<serde_json::Value, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn live_ids_via_host() -> Result<Vec<String>, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_activity_via_host() -> Result<Vec<model::RunActivity>, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn list_runs_via_host(_project_id: Option<&str>) -> Result<serde_json::Value, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn remove_runs_of_project_via_host(_project_id: &str) -> Result<usize, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn active_runs_of_project_via_host(_project_id: &str) -> Result<usize, String> {
    Err("session registry store unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn close_via_pty(_session_id: &str, _source_device: Option<&str>) -> Result<(), String> {
    Err("session close unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn input_via_pty(
    _session_id: &str,
    _data: &str,
    _special_key: Option<&str>,
) -> Result<(), String> {
    Err("session input unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn on_pty_exit(_pty_id: &str, _reason: &str, _exit_code: Option<i32>) {}

// ==================== 回归锁（移动端执行键不建任务行） ====================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_enter_counts_as_submit_key() {
        assert!(is_submit_key("enter"), "Enter 必须触发任务行创建");
        for key in [
            "ctrl+c",
            "ctrl_c",
            "shift+enter",
            "backspace",
            "escape",
            "tab",
            "up",
            "",
        ] {
            assert!(!is_submit_key(key), "{key} 是控制键，不得触发提交行观察");
        }
    }

    /// Enter 特殊键必须把提交符喂给提交行重建器并交给任务域，否则移动端
    /// 「预设执行 / 输入栏执行」只写一个回车字节、不产生提交行，task_history
    /// 永远缺这一行（任务日志为空）。wasm-only 函数体在 native 测试里编译不到，
    /// 故锁接线形状而非运行结果。
    #[test]
    fn enter_special_key_must_observe_submitted_line() {
        // 只锁生产代码：测试模块里的字面量本身也会被 include_str! 读进来
        let source = include_str!("mod.rs");
        let production = source
            .split("// ==================== 回归锁")
            .next()
            .expect("生产代码段缺失");
        let guard = production
            .find("if is_submit_key(combo)")
            .expect("特殊键分支必须按提交键判定，不能一律直写");
        let window = &production[guard..guard + 400];
        assert!(
            window.contains("hooks::notify_submitted_input"),
            "提交键必须把提交行交给任务域，否则 task_history 不建行"
        );
        assert!(
            window.contains("line_tracker().feed"),
            "提交键必须把回车字节喂给提交行重建器"
        );
    }
}
