use super::TICK_COMMAND;

/// 命令面注册是契约：`lib.rs` 匹配臂、`plugin.json`、前端调用名三处必须同步。
/// 匹配臂由本文件的常量与 lib.rs 的分派守卫锁住；这里锁 manifest 声明。
#[test]
fn manifest_declares_the_orchestration_command_surface() {
    let raw = include_str!("../../../../plugin.json");
    let manifest: serde_json::Value = serde_json::from_str(raw).expect("plugin.json must parse");
    let declared: Vec<&str> = manifest["contributes"]["commands"]
        .as_array()
        .expect("contributes.commands")
        .iter()
        .filter_map(|command| command["id"].as_str())
        .collect();

    for command in [
        "orchestration.meta",
        "orchestration.list",
        "orchestration.get",
        "orchestration.create",
        "orchestration.create-task",
        "orchestration.plan",
        "orchestration.update-plan",
        "orchestration.approve",
        "orchestration.start",
        "orchestration.pause",
        "orchestration.resume",
        "orchestration.cancel",
        "orchestration.retry-node",
        "orchestration.skip-node",
        "orchestration.events",
        "orchestration.command-status",
        "orchestration.inbox",
        "orchestration.gate-answer",
        "orchestration.set-gate-policy",
        "orchestration.rollup",
        "orchestration.explain",
        "orchestration.set-limits",
        "orchestration.set-scheduling",
        "orchestration.checkpoint-list",
        "orchestration.checkpoint-diff",
        "orchestration.checkpoint-rollback",
        "orchestration.worktree-list",
        "orchestration.worktree-diff",
        "orchestration.worktree-clean",
        "orchestration.worktree-merge",
    ] {
        assert!(
            declared.contains(&command),
            "manifest missing command `{command}`"
        );
    }
    assert!(
        !declared.contains(&TICK_COMMAND),
        "tick is an internal timer callback and must not be declared: `{TICK_COMMAND}`"
    );
    assert_eq!(TICK_COMMAND, "orchestration.tick");
}

/// 信封形状锁：与 SDK `user_facing_string` 逐字一致（宿主桥按此形状透传）。
#[test]
fn business_error_string_matches_the_sdk_envelope_shape() {
    let code = "com.wasmnest.bedcode.orchestration.reason.node-failed";
    assert_eq!(
        super::business_error_string(code),
        wasmnest_plugin_api::user_facing_string(code, serde_json::Value::Null),
    );
}

#[test]
fn command_error_maps_reason_prefixes_to_registered_i18n_keys() {
    let mapped = super::command_error("plan-invalid: nodes[0].key is empty".to_string());
    assert_eq!(
        mapped,
        super::business_error_string("com.wasmnest.bedcode.orchestration.reason.plan-invalid"),
    );
    // 信封不得携带技术详情
    assert!(!mapped.contains("nodes[0]"), "{mapped}");
}

#[test]
fn command_error_leaves_non_reason_errors_plain() {
    for error in [
        "orchestration.get: id required",
        "orchestration-not-found: o1",
        "unknown orchestration command: bogus",
    ] {
        assert_eq!(super::command_error(error.to_string()), error);
    }
}

/// 安全红线（机器判）：worktree 端口只做本地 git 操作，不得 push 或被自动 resolve。
#[test]
fn worktree_port_never_pushes_and_never_auto_resolves_conflicts() {
    let source = include_str!("worktree.rs");
    assert!(
        !source.contains("\"push\""),
        "worktree port must never push"
    );
    assert!(!source.contains("merge --continue"));
    assert!(!source.contains("merge --abort"));
    assert!(!source.contains("checkout"));
    assert!(!source.contains("reset --hard"));
}

/// fork 默认 fresh：计划与编排的默认上下文模式不得变成 fork。
#[test]
fn default_context_mode_is_fresh() {
    let fresh = super::model::ContextMode::default();
    assert_eq!(fresh, super::model::ContextMode::Fresh);
    let plan: super::model::Plan =
        serde_json::from_str(include_str!("../../../fixtures/orchestration-plan.v2.json"))
            .expect("fixture parses");
    assert!(plan.nodes.iter().all(|node| node.context_mode.is_none()));
}

/// 命令面不暴露 spawn / workflow 运行时入口。
#[test]
fn spawn_and_workflow_commands_are_not_declared() {
    let raw = include_str!("../../../../plugin.json");
    let manifest: serde_json::Value = serde_json::from_str(raw).expect("plugin.json must parse");
    let declared: Vec<&str> = manifest["contributes"]["commands"]
        .as_array()
        .expect("commands")
        .iter()
        .filter_map(|command| command["id"].as_str())
        .collect();
    assert!(declared.iter().all(|id| !id.contains("spawn")));
    assert!(declared.iter().all(|id| !id.contains("workflow")));
}
