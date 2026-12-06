//! activate / deactivate 的源码结构锁。

use std::path::{Path, PathBuf};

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
    let activation = include_str!("../entry/plugin/activation.rs");
    let runtime = include_str!("../entry/plugin/runtime.rs");
    let deactivate_start = runtime
        .find("    fn deactivate() -> anyhow::Result<()> {")
        .expect("deactivate fn found");
    let deactivate_end = runtime[deactivate_start..]
        .find("    /// 认证策略导出")
        .map(|i| deactivate_start + i)
        .expect("deactivate 后的 verify_device_token_policy 文档锚点");
    let deactivate_body = &runtime[deactivate_start..deactivate_end];

    assert!(
        !activation.contains("auth_center_register"),
        "activate 不得注册认证中心（属主已迁至 com.wasmnest.auth-center）"
    );
    assert!(
        !deactivate_body.contains("auth_center_unregister"),
        "deactivate 不得注销认证中心（本插件从来不是属主，注销会撞非属主错误）"
    );
    assert!(
        activation.contains("http_routes::register_all(&host);"),
        "activate 必须保留自身 HTTP 路由注册（本插件仍是业务 HTTP 面的属主）"
    );
}

/// H1：deactivate 必须撤销隧道暴露规则（否则租约 / relay 预留 / 对等面泄漏）
///
/// 结构锁（同 `bedcode_does_not_register_or_unregister_auth_center`：WIT 入口
/// 直调宿主，native 没有端口可注入）。
#[test]
fn deactivate_revokes_tunnel_expose() {
    let src = include_str!("../entry/plugin/runtime.rs");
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

/// 宿主同一插件只保留一个定时器；activate 多注册一次就会顶掉前一个。
#[test]
fn activate_registers_exactly_one_timer() {
    let src = include_str!("../entry/plugin/activation.rs");
    assert_eq!(
        src.matches("timer_register(").count(),
        1,
        "activate 必须只注册一个宿主定时器：重复注册会中止旧句柄"
    );
    assert!(
        src.contains("tick::TICK_COMMAND"),
        "定时器回调必须是统一 tick 命令"
    );
}
fn collect_rs_sources(dir: &Path) -> Vec<(PathBuf, String)> {
    let mut sources = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap_or_else(|e| panic!("read {}: {e}", dir.display())) {
        let path = entry.expect("dir entry").path();
        if path.is_dir() {
            sources.extend(collect_rs_sources(&path));
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            let source = std::fs::read_to_string(&path)
                .unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
            sources.push((path, source));
        }
    }
    sources
}

fn production_source(source: &str) -> &str {
    source.split("#[cfg(test)]").next().unwrap_or(source)
}

/// 域层不得反向依赖宿主入口适配层；`command_surface` 是跨域共享的命令词汇，豁免。
#[test]
fn domains_do_not_import_entry_adapters() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/domains");
    for (path, source) in collect_rs_sources(&root) {
        for (index, raw) in production_source(&source).lines().enumerate() {
            let line = raw.trim();
            if line.starts_with("//") {
                continue;
            }
            for forbidden in [
                "crate::dispatch",
                "crate::plugin",
                "crate::http_routes",
                "crate::projects_http",
                "crate::sessions_http",
            ] {
                assert!(
                    !line.contains(forbidden),
                    "{}:{} depends on entry adapter {forbidden}",
                    path.display(),
                    index + 1
                );
            }
        }
    }
}

/// 会话登记与工作区域不得反向依赖任务 / 运行实现（依赖必须经窄回调口）。
#[test]
fn session_and_workspace_do_not_depend_on_task_or_run() {
    for relative in ["src/domains/terminal/session", "src/domains/workspace"] {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
        for (path, source) in collect_rs_sources(&root) {
            for (index, raw) in production_source(&source).lines().enumerate() {
                let line = raw.trim();
                if line.starts_with("//") {
                    continue;
                }
                for forbidden in ["crate::task", "crate::run"] {
                    assert!(
                        !line.contains(forbidden),
                        "{}:{} depends on {forbidden}",
                        path.display(),
                        index + 1
                    );
                }
            }
        }
    }
}
