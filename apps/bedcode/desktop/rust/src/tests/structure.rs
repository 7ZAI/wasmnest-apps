//! activate / deactivate 的源码结构锁。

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
    let activation = include_str!("../plugin/activation.rs");
    let runtime = include_str!("../plugin/runtime.rs");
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
    let src = include_str!("../plugin/runtime.rs");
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
    let src = include_str!("../plugin/activation.rs");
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
