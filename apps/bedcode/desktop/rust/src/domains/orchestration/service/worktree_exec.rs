//! worktree 资源闸与节点工作树准备。

use super::*;

/// 节点证据的工作目录：worktree 节点用自己的树，legacy 节点用项目主树。
pub(crate) fn node_working_dir(project_root: &str, node: &NodeRecord) -> String {
    node.worktree_path
        .as_deref()
        .map(|path| worktree::join_project(project_root, path))
        .unwrap_or_else(|| project_root.to_string())
}

/// worktree 资源闸：数量硬闸拒绝派发；磁盘记账失败只做一次可见降级。
pub(crate) fn worktree_resource_gate(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &NodeRecord,
    project_root: &str,
    now: &str,
) -> Result<Option<WaitReason>, String> {
    let peers = store.nodes(&record.id)?;
    let active = peers
        .iter()
        .filter(|peer| {
            peer.key != node.key && peer.worktree_state.is_some_and(worktree::is_active_state)
        })
        .count() as u32;
    if worktree::count_limit_reached(active, record.worktree_max_count) {
        return Ok(Some(WaitReason::WorktreeLimit));
    }

    let mut total: u64 = 0;
    let mut unavailable = false;
    for peer in &peers {
        let Some(path) = peer.worktree_path.as_deref() else {
            continue;
        };
        let absolute = worktree::join_project(project_root, path);
        match ports.bytes_used(&absolute) {
            Ok(Some(bytes)) => total = total.saturating_add(bytes),
            Ok(None) | Err(_) => unavailable = true,
        }
    }
    if unavailable {
        // 磁盘记账不可用不是硬闸；只发一次事件，避免每轮重复刷 timeline。
        store.append_transition_event(
            &record.id,
            EventKind::Note,
            Some(&node.key),
            None,
            &format!("disk-usage-unavailable:{}", record.id),
            json!({ "reason": "disk-usage-unavailable", "detail": "worktree bytes are not measurable" }),
            now,
        )?;
    } else if worktree::bytes_limit_reached(Some(total), record.worktree_max_bytes) {
        return Ok(Some(WaitReason::WorktreeLimit));
    }
    Ok(None)
}

/// 派发前确保节点 worktree 就绪。
///
/// 返回 `true` 表示节点有独立 worktree，`false` 表示 legacy 共享树。
/// 创建 / 基线组装失败一律 fail-visible（`Err`），类型上不提供共享树回退。
pub(crate) fn ensure_node_worktree(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    record: &OrchestrationRecord,
    node: &mut NodeRecord,
    project_root: &str,
    now: &str,
) -> Result<bool, (ReasonCode, String)> {
    if node.worktree_state == Some(WorktreeState::LegacySharedTree) {
        return Ok(false);
    }
    if matches!(
        node.worktree_state,
        Some(WorktreeState::Ready | WorktreeState::Retained)
    ) {
        return Ok(true);
    }
    let Some(base) = record
        .base_commit
        .as_deref()
        .filter(|value| !value.is_empty())
    else {
        // 老编排没有钉 base，只能沿用共享树；这是迁移兼容，不是新节点的回退路径。
        node.worktree_state = Some(WorktreeState::LegacySharedTree);
        store
            .put_node(node)
            .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
        append_event(
            store,
            &record.id,
            EventKind::Note,
            Some(&node.key),
            Some(node.attempt),
            json!({
                "reason": "worktree-legacy",
                "detail": "orchestration has no base commit",
            }),
            now,
        )
        .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
        return Ok(false);
    };
    let relative = worktree::worktree_path(&record.id, &node.key)
        .map_err(|detail| (ReasonCode::WorktreeCreateFailed, detail))?;
    let readonly = matches!(node.role, Role::Reviewer | Role::Observer);
    let listed = ports
        .list(project_root)
        .map_err(|detail| (ReasonCode::WorktreeCreateFailed, detail))?;
    if listed
        .iter()
        .any(|path| path.trim_end_matches('/').ends_with(&relative))
    {
        // 幂等认领：上一轮已经建过（或宿主重启后残留），直接复用。
        node.worktree_path = Some(relative);
        node.worktree_branch = worktree::branch_name(&record.id, &node.key, readonly);
        node.worktree_base = Some(base.to_string());
        node.worktree_state = Some(WorktreeState::Ready);
        store
            .put_node(node)
            .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
        return Ok(true);
    }

    let base_commit = if readonly {
        let mut snapshots = Vec::new();
        for dependency in &node.depends_on {
            let snapshot = match store.get_node(&record.id, dependency) {
                Ok(Some(dep)) if dep.status == NodeStatus::Succeeded => {
                    match dep.worktree_path.as_deref() {
                        Some(path) => ports
                            .snapshot_commit(&worktree::join_project(project_root, path))
                            .map_err(|detail| (ReasonCode::WorktreeCreateFailed, detail))?,
                        None => None,
                    }
                }
                Ok(_) => None,
                Err(detail) => return Err((ReasonCode::WorktreeCreateFailed, detail)),
            };
            snapshots.push(snapshot);
        }
        let merge_tree_supported = if snapshots.len() > 1 {
            let version = ports
                .git_version(project_root)
                .map_err(|detail| (ReasonCode::WorktreeBaseUnsupported, detail))?;
            worktree::supports_merge_tree(version)
        } else {
            true
        };
        match worktree::plan_readonly_base(&snapshots, base, merge_tree_supported) {
            Ok(worktree::ReadonlyBasePlan::Direct(commit)) => commit,
            Ok(worktree::ReadonlyBasePlan::Merge(commits)) => ports
                .merge_snapshot(project_root, &commits)
                .map_err(|detail| (ReasonCode::UpstreamConflict, detail))?,
            Err(reason) => {
                return Err((
                    reason,
                    "readonly base has multiple upstreams; upgrade git to >= 2.38 or use a single upstream"
                        .to_string(),
                ))
            }
        }
    } else {
        base.to_string()
    };

    let created = ports
        .create(&WorktreeSpec {
            project_root,
            orchestration_id: &record.id,
            node_key: &node.key,
            base_commit: &base_commit,
            readonly,
        })
        .map_err(|detail| (ReasonCode::WorktreeCreateFailed, detail))?;
    node.worktree_path = Some(created.path.clone());
    node.worktree_branch = created.branch.clone();
    node.worktree_base = Some(created.base.clone());
    node.worktree_state = Some(WorktreeState::Ready);
    store
        .put_node(node)
        .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
    append_event(
        store,
        &record.id,
        EventKind::WorktreeCreated,
        Some(&node.key),
        Some(node.attempt),
        json!({
            "path": created.path,
            "branch": created.branch,
            "base": created.base,
            "readonly": readonly,
        }),
        now,
    )
    .map_err(|error| (ReasonCode::WorktreeCreateFailed, error))?;
    Ok(true)
}
