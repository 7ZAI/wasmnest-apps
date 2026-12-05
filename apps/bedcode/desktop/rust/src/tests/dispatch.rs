//! 命令分派行为、路由矩阵与未知命令文案。

use crate::command_surface::{self, Visibility};
use crate::contract::{
    pair_code_generate, pair_code_status, pair_code_verify, qr_generate, qr_status, qr_verify,
};
use crate::plugin::aux::map_auth_center_status;
use crate::*;
use wasmnest_plugin_api::wasm::WasmPlugin;

use super::{pairing_state_guard, reset_pairing_state};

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

    let err =
        SessionPlugin::invoke_command("session.consent.decide", serde_json::json!({ "nodeId": 1 }))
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
    let err = SessionPlugin::invoke_command("session.auth.center-status", serde_json::json!({}))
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
    let v = SessionPlugin::invoke_command("task.supported-agents", serde_json::json!({}))
        .expect("supported-agents 已接线");
    assert_eq!(
        v["agents"],
        serde_json::json!(["claude", "pi", "codex", "opencode"]),
        "agent 能力清单必须与旧插件顺序与内容一致（对照基准）"
    );

    let err = SessionPlugin::invoke_command("task.ghost", serde_json::Value::Null)
        .expect_err("未知任务命令必须报错");
    assert!(
        err.to_string().contains("Unknown command"),
        "命令名漂移必须显性报错, got: {err}"
    );
}

/// 改名双写期：每条旧 id 都有别名，且目标命中命令面与正确域。
#[test]
fn legacy_aliases_forward_to_declared_or_internal_targets() {
    use crate::command_surface::{domain_of, legacy_alias, COMMANDS, LEGACY_ALIASES};

    assert_eq!(LEGACY_ALIASES.len(), 35, "alias table size changed");
    for alias in LEGACY_ALIASES {
        assert_eq!(
            legacy_alias(alias.old).map(|entry| entry.new),
            Some(alias.new),
            "alias lookup failed for {}",
            alias.old
        );
        let target = COMMANDS
            .iter()
            .find(|spec| spec.id == alias.new)
            .unwrap_or_else(|| panic!("alias target missing from command surface: {}", alias.new));
        assert_eq!(
            domain_of(alias.new),
            Some(target.domain),
            "alias target routed to the wrong domain: {}",
            alias.new
        );
    }
}

/// 旧 id 在双写期仍走同一实现，参数与错误文案不因改名分叉。
#[test]
fn legacy_ids_keep_working_during_the_double_write_window() {
    let old = SessionPlugin::invoke_command("session.task.supported-agents", serde_json::json!({}))
        .expect("legacy id must stay callable");
    let new = SessionPlugin::invoke_command("task.supported-agents", serde_json::json!({}))
        .expect("new id must be callable");
    assert_eq!(
        old, new,
        "legacy id forwarded to a different implementation"
    );

    let legacy_error =
        SessionPlugin::invoke_command("session.task.queue-add", serde_json::json!({}))
            .expect_err("missing prompt must fail");
    let current_error = SessionPlugin::invoke_command("task.queue-add", serde_json::json!({}))
        .expect_err("missing prompt must fail");
    assert_eq!(
        format!("{legacy_error:#}"),
        format!("{current_error:#}"),
        "legacy id must forward arguments unchanged"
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
        pairing::code::parse_rfc3339_utc(v["created_at"].as_str().expect("created_at")).is_some(),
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

#[test]
fn every_declared_command_is_routable() {
    // native 下宿主 import 是 `unreachable!()`，逐条执行会在首条宿主调用处 abort，
    // 无法用行为遍历。改为与分派源码同源的静态路由矩阵：精确臂引用命令面常量，
    // 任务域按二段动作路由；删臂或常量写错都会点名失败。
    fn command_constants(source: &str) -> Vec<(String, String)> {
        let mut out = Vec::new();
        for line in source.lines() {
            let trimmed = line.trim_start();
            let Some(rest) = trimmed
                .strip_prefix("pub(crate) const ")
                .or_else(|| trimmed.strip_prefix("pub const "))
                .or_else(|| trimmed.strip_prefix("const "))
            else {
                continue;
            };
            let Some((name, value)) = rest.split_once(": &str = \"") else {
                continue;
            };
            let Some((id, _)) = value.split_once('"') else {
                continue;
            };
            out.push((name.to_string(), id.to_string()));
        }
        out
    }

    fn constant_arm_paths(source: &str) -> Vec<String> {
        source
            .lines()
            .filter_map(|line| {
                let trimmed = line.trim_start();
                let rest = trimmed.strip_prefix("crate::command_surface::")?;
                let (path, _) = rest.split_once(" =>")?;
                Some(format!("crate::command_surface::{path}"))
            })
            .collect()
    }

    fn match_arms(source: &str) -> Vec<String> {
        source
            .lines()
            .filter_map(|line| {
                let trimmed = line.trim_start();
                let rest = trimmed.strip_prefix('"')?;
                let (id, _) = rest.split_once('"')?;
                trimmed.contains("=>").then(|| id.to_string())
            })
            .collect()
    }

    let mut const_path = std::collections::HashMap::new();
    for (module, source) in [
        (
            "session",
            include_str!("../entry/command_surface/session.rs"),
        ),
        ("task", include_str!("../entry/command_surface/task.rs")),
        (
            "project",
            include_str!("../entry/command_surface/project.rs"),
        ),
        ("code", include_str!("../entry/command_surface/code.rs")),
        ("run", include_str!("../entry/command_surface/run.rs")),
        ("agent", include_str!("../entry/command_surface/agent.rs")),
        (
            "orchestration",
            include_str!("../entry/command_surface/orchestration.rs"),
        ),
    ] {
        for (name, id) in command_constants(source) {
            const_path.insert(id, format!("crate::command_surface::{module}::{name}"));
        }
    }

    let mut routed = std::collections::HashSet::new();
    for source in [
        include_str!("../entry/dispatch/session.rs"),
        include_str!("../entry/dispatch/project.rs"),
        include_str!("../entry/dispatch/code.rs"),
        include_str!("../entry/dispatch/run.rs"),
        include_str!("../entry/dispatch/internal.rs"),
        include_str!("../domains/orchestration/mod.rs"),
    ] {
        routed.extend(constant_arm_paths(source));
    }

    let mut task_routes = std::collections::HashSet::new();
    for source in [
        include_str!("../domains/task/command/queue.rs"),
        include_str!("../domains/task/command/preset.rs"),
        include_str!("../domains/task/command/scheduled.rs"),
        include_str!("../domains/task/command/history.rs"),
        include_str!("../domains/task/command/settings.rs"),
    ] {
        for action in match_arms(source) {
            task_routes.insert(format!("task.{action}"));
        }
    }

    let mut missing = Vec::new();
    for spec in command_surface::COMMANDS
        .iter()
        .filter(|spec| spec.visibility == Visibility::Declared)
    {
        let ok = match spec.domain {
            command_surface::Domain::Task => task_routes.contains(spec.id),
            command_surface::Domain::Agent => spec.id.starts_with("agent."),
            _ => const_path
                .get(spec.id)
                .is_some_and(|path| routed.contains(path)),
        };
        if !ok {
            missing.push(spec.id);
        }
    }
    assert!(missing.is_empty(), "路由遗漏: {missing:?}");
}

#[test]
fn unknown_commands_report_the_requested_id() {
    for id in ["session.ghost", "project.ghost", "run.ghost", "foo.bar"] {
        let error = SessionPlugin::invoke_command(id, serde_json::json!({}))
            .expect_err("unknown command must fail");
        assert!(
            format!("{error:#}").contains(&format!("Unknown command: {id}")),
            "{id} -> {error:#}"
        );
    }
}
