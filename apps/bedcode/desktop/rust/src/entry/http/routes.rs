//! HTTP 路由代码注册（ABI v29 服务端域，spec
//! `.scratch/2026-09-25-http-route-registration-downsink/`）
//!
//! 插件在 `activate` 期经 `host-http.register-endpoint` 注册自身全部 HTTP 路由
//! （内部端点段 + 对外 URL 别名 + 方法 + 认证档位）。**本表 = 插件 HTTP 面的单一
//! 事实源**：取代旧的 manifest `contributes.httpEndpoints` 静态声明面（用户裁定 ④：
//! 不通过声明配置路由，插件代码运行时注册）。
//!
//! 三类路由：
//! - **业务别名**（21 条）：内部段 + 对外别名（`/api/configs` … `/api/git/*`），
//!   移动端经网关别名直达；其中 4 条是项目视角的移动面（`/api/projects`、
//!   `/api/runs`、`/api/runs/start`、`/api/agents`，见 `projects_http`）；
//! - **任务域内部路径**（17 条）：只挂内部路径（`/api/plugin/<id>/<path>`），
//!   hook 脚本 / 移动端任务面经插件代理前缀访问；
//! - **sessions REST**（7 条）：内部段 + 模板别名（`/api/sessions/{id}/…`）；
//! - **桥接回环**（4 条）：`run-attach` / `run-events` / `run-commands` /
//!   `run-commands-ack`（只挂内部路径，auth:none——agent 进程内的扩展拿不到 JWT；
//!   暴露面由 `run::bridge` 的本机调用方门禁收口，issue #25 H3）；
//! - **terminal-bg**（1 条）：内部段 + `/static/terminal-bg`（auth:none +
//!   `fileServe` 静态文件伺服声明——传输面按声明伺服应用数据目录内的背景图）。
//!
//! **认证链七端点不在本表**（issue #6 切换）：`/api/auth/*` 随认证中心迁到
//! `com.wasmnest.auth-center`，由它在注册成功后自行登记。本插件再登记会与
//! 中心抢全局唯一的 host 别名（宿主注册表拒绝 → 中心入口 404）。
//!
//! 认证档位（票 08 裁决 1 沿革）：未显式 `none` 一律最严档 `jwt`（宿主要求验签）；
//! 免凭证只有 `task-status` / `session-mode` / `terminal-bg`（环回 hook / CSS
//! 无法携带凭证）。**免凭证 ≠ LAN 公开**：宿主服务绑 `0.0.0.0`，前两条由
//! `task::caller_allowed_for_none_auth` 按调用方档位收口（T17）：只放行环回
//! hook / 已验签设备（session-mode）/ 隧道对等面 peer，LAN 匿名调用一律 403。

use crate::WasmHost;
use wasmnest_plugin_api::host::{HostHttp, HostLog};

/// 静态文件伺服声明（传输面通用伺服：应用数据目录内 `<filePrefix>.<ext>`，
///
/// 字节上限按声明执行，超限宿主回 413；参数随声明走，宿主零业务语义）
pub struct FileServeDecl {
    /// 文件名前缀（伺服 `<前缀>.<ext>`）
    pub file_prefix: &'static str,
    /// 允许的扩展名（小写）
    pub extensions: &'static [&'static str],
    /// 单文件字节上限
    pub max_bytes: u64,
}

/// 终端背景图伺服声明（壁纸参数随声明下沉，宿主不再持业务常量）
pub(crate) static FILE_SERVE_TERMINAL_BG: FileServeDecl = FileServeDecl {
    file_prefix: "terminal_bg",
    extensions: &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico"],
    max_bytes: 20 * 1024 * 1024,
};

/// 一条路由注册声明（`_http_endpoint` 的 `path` 字段 = 内部端点段）
pub struct HttpRouteDecl {
    /// 内部端点段（宿主拼出 `/api/plugin/<plugin-id>/<path>`；`_http_endpoint`
    /// 收到的 `path` 字段逐字一致）
    pub path: &'static str,
    /// 对外 URL 别名（None = 仅内部路径可达；支持 `{id}` 模板段）
    pub host: Option<&'static str>,
    /// host 别名的允许方法（内部路径不受方法限制——插件自答 405）
    pub methods: &'static [&'static str],
    /// 认证档位（"jwt" | "none"；HTTP 面未声明即最严 jwt）
    pub auth: &'static str,
    /// 静态文件伺服声明（None = 普通插件端点转发；Some = 传输面按声明伺服静态文件）
    pub file_serve: Option<&'static FileServeDecl>,
}

const JWT: &str = "jwt";
const NONE: &str = "none";

/// 插件 HTTP 路由注册表（单一事实源）
///
/// 顺序即 `_http_endpoint` 分派优先级无关（分派按 path 全等），仅作登记序。
pub const ROUTES: &[HttpRouteDecl] = &[
    // ==================== 业务域别名（网关 /api/* 直达，票 02/03/04） ====================
    HttpRouteDecl {
        path: "configs",
        host: Some("/api/configs"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "quick-actions",
        host: Some("/api/quick-actions"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "file-tree",
        host: Some("/api/file-tree"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "file-tree-children",
        host: Some("/api/file-tree-children"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "file-content",
        host: Some("/api/file-content"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "diff-tree",
        host: Some("/api/diff-tree"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "file-diff",
        host: Some("/api/file-diff"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "git/branches",
        host: Some("/api/git/branches"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "git/status",
        host: Some("/api/git/status"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "git/checkout",
        host: Some("/api/git/checkout"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    // ==================== 任务域内部路径（/api/plugin/<id>/<path> 可达） ====================
    // task-status / session-mode 免凭证（hook 脚本拿不到 JWT），但**不是 LAN 公开**：
    // 分派前过 `task::caller_allowed_for_none_auth` 门禁（T17）——前者认环回与隧道
    // peer，后者另认已验签的 device（移动端经宿主壳代发带 JWT）
    HttpRouteDecl {
        path: "task-status",
        host: None,
        methods: &["GET"],
        auth: NONE,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "session-mode",
        host: None,
        methods: &["GET", "POST"],
        auth: NONE,
        file_serve: None,
    },
    // 桥接回环路由（ADR 0004，4 条）：agent 进程内的扩展拿不到 JWT，只能匿名回环
    // 调用；run-attach 是共享服务架构下的运行身份握手（同环回先例）。auth:none 只
    // 表达「不验签」：非本机调用方由 run::bridge 的本机门禁 403（issue #25 H3）
    HttpRouteDecl {
        path: "run-attach",
        host: None,
        methods: &["POST"],
        auth: NONE,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "run-events",
        host: None,
        methods: &["POST"],
        auth: NONE,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "run-commands",
        host: None,
        methods: &["POST"],
        auth: NONE,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "run-commands-ack",
        host: None,
        methods: &["POST"],
        auth: NONE,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "session-settings",
        host: None,
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-history/current",
        host: None,
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-history/list",
        host: None,
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "supported-agents",
        host: None,
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-queue/add",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-queue/remove",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-queue/list",
        host: None,
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-queue/clear",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-queue/update",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-queue/reorder",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "task-queue/cancel",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "scheduled-jobs/create",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "scheduled-jobs/list",
        host: None,
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "scheduled-jobs/remove",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "scheduled-jobs/reset",
        host: None,
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    // ==================== sessions REST（模板别名 /api/sessions/{id}/…，票 11 下沉收尾） ====================
    HttpRouteDecl {
        path: "sessions",
        host: Some("/api/sessions"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "sessions/start",
        host: Some("/api/sessions/start"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "sessions/stop",
        host: Some("/api/sessions/{id}/stop"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "sessions/resize",
        host: Some("/api/sessions/{id}/resize"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "sessions/input",
        host: Some("/api/sessions/{id}/input"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "sessions/history",
        host: Some("/api/sessions/{id}/history"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "sessions/remove",
        host: Some("/api/sessions/{id}/remove"),
        methods: &["DELETE"],
        auth: JWT,
        file_serve: None,
    },
    // ==================== 项目 / 运行 / Agent（移动端项目视角，ADR 0003） ====================
    // 桌面以项目为一级容器后，移动端需要项目列表与项目内运行；写面（建/改名/删除/
    // 选目录）留在桌面，不开放。响应口径与 sessions REST 一致（HTTP 200 +
    // `{code:1002}` 业务错误），见 `projects_http`。
    HttpRouteDecl {
        path: "projects",
        host: Some("/api/projects"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "runs",
        host: Some("/api/runs"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "runs/start",
        host: Some("/api/runs/start"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "agents",
        host: Some("/api/agents"),
        methods: &["GET"],
        auth: JWT,
        file_serve: None,
    },
    // ==================== 语音输入（移动端经桌面网关探测 / 提交 / 查询） ====================
    // 移动端没有跨应用互调面与本地音频推理，录完的音经已认证的桌面网关提交，
    // 由桌面插件转给 `com.wasmnest.speech`；鉴权与链路加密与其它业务面一致。
    HttpRouteDecl {
        path: "voice/probe",
        host: Some("/api/voice/probe"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "voice/transcribe",
        host: Some("/api/voice/transcribe"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    HttpRouteDecl {
        path: "voice/result",
        host: Some("/api/voice/result"),
        methods: &["POST"],
        auth: JWT,
        file_serve: None,
    },
    // ==================== terminal-bg（/static/terminal-bg，auth:none——CSS 无法携带凭证） ====================
    HttpRouteDecl {
        path: "terminal-bg",
        host: Some("/static/terminal-bg"),
        methods: &["GET"],
        auth: NONE,
        file_serve: Some(&FILE_SERVE_TERMINAL_BG),
    },
];

/// 单条注册失败是否阻断激活？否——路由不可达是 fail-visible 的（404），
/// 一条注册失败不该把整个插件打成 Error（D7 故障隔离口径）
fn register_one(host: &WasmHost, decl: &HttpRouteDecl) {
    let mut config = serde_json::json!({
        "path": decl.path,
        "host": decl.host,
        "methods": decl.methods,
        "auth": decl.auth,
    });
    if let Some(fs) = decl.file_serve {
        config["fileServe"] = serde_json::json!({
            "filePrefix": fs.file_prefix,
            "extensions": fs.extensions,
            "maxBytes": fs.max_bytes,
        });
    }
    match host.http_register_endpoint(&config.to_string()) {
        Ok(id) => host.log_debug(&format!(
            "http route registered: {} -> {} ({})",
            decl.path,
            decl.host.unwrap_or("(internal)"),
            id
        )),
        Err(e) => host.log_warn(&format!(
            "http route registration failed: {} ({})",
            decl.path, e
        )),
    }
}

/// 激活期全量注册（幂等：停用回收后重复激活重新登记）
pub fn register_all(host: &WasmHost) {
    let total = ROUTES.len();
    for decl in ROUTES {
        register_one(host, decl);
    }
    host.log_info(&format!(
        "http routes registered: {total} endpoints (ABI v29 dynamic surface)"
    ));
}

/// 停用期显式注销（宿主侧停用回收同样会 purge；双保险，插件状态自清）
pub fn unregister_all(host: &WasmHost) {
    // 注销需要句柄；注册时未保留句柄清单，故依赖宿主 purge（同 host-websocket
    // 先例：插件停用时宿主自动清空其全部注册路由）。此处仅留痕。
    let _ = host;
    crate::WasmHost.log_info("http routes rely on host purge on deactivate (ABI v29)");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 注册表自洽：内部路径唯一、host 别名非空时以 `/` 开头、方法非空
    #[test]
    fn routes_table_is_self_consistent() {
        let mut seen = std::collections::HashSet::new();
        for r in ROUTES {
            assert!(seen.insert(r.path), "内部路径重复登记: {}", r.path);
            assert!(!r.methods.is_empty(), "{} 必须声明方法", r.path);
            assert!(
                matches!(r.auth, "jwt" | "none"),
                "{} 档位必须是 jwt|none, got: {}",
                r.path,
                r.auth
            );
            if let Some(h) = r.host {
                assert!(
                    h.starts_with('/'),
                    "{} host 别名必须以 / 开头: {}",
                    r.path,
                    h
                );
                if h.contains('{') {
                    assert!(
                        h.matches('/').count() >= 3 && h.contains("{id}"),
                        "{} 模板别名只允许 {{id}} 段: {}",
                        r.path,
                        h
                    );
                }
            }
        }
    }

    /// 免凭证档位逐条可交代（票 08 裁决 1 沿革：none = 公开入口 / 无法携带凭证）
    #[test]
    fn no_auth_routes_are_justified() {
        let none_paths: Vec<&str> = ROUTES
            .iter()
            .filter(|r| r.auth == NONE)
            .map(|r| r.path)
            .collect();
        assert_eq!(
            none_paths,
            vec![
                "task-status",
                "session-mode",
                "run-attach",
                "run-events",
                "run-commands",
                "run-commands-ack",
                "terminal-bg"
            ],
            "none 档清单漂移必须显式交代（环回 hook / 桥接含 run-attach 身份握手 / CSS 无凭证；认证链已随中心迁出）。\n             免凭证 ≠ 免门禁：task-status / session-mode 另过 task::caller_allowed_for_none_auth（T17）"
        );
    }

    /// 业务别名 host 路径 = 旧网关别名表逐字（移动端 URL 零改动锚点）
    #[test]
    fn business_aliases_match_legacy_host_paths() {
        let aliases: Vec<(&str, &[&str])> = ROUTES
            .iter()
            .filter_map(|r| r.host.map(|h| (h, r.methods)))
            .collect();
        // 旧 BUSINESS_ROUTES 的 10 条 + sessions 7 + 项目/运行/Agent 4 + 语音 3 + terminal-bg 1
        for (h, methods) in &aliases {
            assert!(
                h.starts_with("/api/") || *h == "/static/terminal-bg",
                "got: {h}"
            );
            assert!(!methods.is_empty());
        }
        assert_eq!(
            aliases
                .iter()
                .filter(|(h, _)| h.starts_with("/api/"))
                .count(),
            24,
            "别名表 = 业务 10 + sessions 7 + 项目/运行/Agent 4 + 语音 3 = 24 条 /api 别名（auth 7 条已随中心迁出）"
        );
        assert!(
            aliases.iter().any(|(h, _)| *h == "/static/terminal-bg"),
            "terminal-bg 别名必须在册"
        );
    }
}
