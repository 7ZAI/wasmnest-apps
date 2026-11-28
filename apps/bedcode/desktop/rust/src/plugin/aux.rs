//! 生命周期实现与 HTTP 入口共享的辅助函数。

use wasmnest_plugin_api::host::HostLog;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::CommandArgs;

use crate::{
    auth_center_client, file_browse, projects_http, quick_actions, run, sessions_http, task,
};

/// 认证中心就位状态 → 旧 `session.auth.center-status` wire（issue #6 切换）
///
/// 旧 wire 是 `{registered, centerId?, error?}`，设备中心前端据此渲染三态横幅，
/// 切换不改前端：这里把认证中心的 `{state, reason, owner, centerId}` 映射回旧形状。
/// `unknown` / 畸形响应**抛错**而不是 `registered:false`——「读不到」与「确知未就位」
/// 的排障方向不同（后者是重建/注册失败，前者是通信或激活链问题）。
pub(crate) fn auth_center_status_via_auth_center() -> anyhow::Result<serde_json::Value> {
    let status = auth_center_client::status().map_err(anyhow::Error::msg)?;
    map_auth_center_status(&status).map_err(anyhow::Error::msg)
}

/// 认证中心 status 载荷 → 旧 `session.auth.center-status` wire（纯函数，单测直测）
pub(crate) fn map_auth_center_status(
    status: &serde_json::Value,
) -> Result<serde_json::Value, String> {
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
pub(crate) fn task_history_filter_from_args(args: &CommandArgs) -> task::state::TaskHistoryFilter {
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
pub(crate) fn dispatch_if_eligible_and_broadcast(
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
pub(crate) fn broadcast_queue_after(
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
#[expect(
    clippy::too_many_arguments,
    reason = "HTTP 入口按宿主回调形状逐一传入参数"
)]
pub(crate) fn handle_http_endpoint(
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
        // 语音输入（移动端录好的音频提交桌面，由桌面转给语音服务识别）
        "voice/probe" | "voice/transcribe" | "voice/result" => {
            crate::voice::handle_http_endpoint(host, method, path, body)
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
