//! 工作树查询：列表、diff、清理与合并。

use super::*;

/// 只读 diff：worktree 相对其 base 的变更摘要（截断 200 行）。
pub(crate) fn worktree_diff(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    node_key: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    let node = store
        .get_node(id, node_key)?
        .ok_or_else(|| format!("worktree-not-found: node `{node_key}` does not exist"))?;
    let Some(path) = node.worktree_path.as_deref() else {
        return Err(fail(
            ReasonCode::WorktreeBaseUnsupported,
            format!("node `{node_key}` has no worktree"),
        ));
    };
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    let absolute = worktree::join_project(&project.working_dir, path);
    let diff = ports
        .diff_stat(&absolute)
        .map_err(|detail| format!("worktree-not-found: {detail}"))?;
    Ok(json!({
        "nodeKey": node.key,
        "path": path,
        "diff": truncate_lines(&diff, 200),
    }))
}

/// 手动清理：只收敛后的终态允许删除；失败置 `cleanup-pending` 并显性报错。
pub(crate) fn worktree_clean(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    node_key: &str,
    force: bool,
    now: &str,
) -> Result<Value, String> {
    let record = load(store, id)?;
    let mut node = store
        .get_node(id, node_key)?
        .ok_or_else(|| format!("worktree-not-found: node `{node_key}` does not exist"))?;
    let Some(path) = node.worktree_path.clone() else {
        return Err(fail(
            ReasonCode::WorktreeBaseUnsupported,
            format!("node `{node_key}` has no worktree"),
        ));
    };
    if node_is_active(node.status) {
        return Err(format!("worktree-busy: node `{node_key}` is still active"));
    }
    let warnings = converge_failed_run(ports, &node);
    if !warnings.is_empty() {
        return Err(format!(
            "worktree-busy: failed to converge run ({})",
            warnings.join("; ")
        ));
    }
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    let absolute = worktree::join_project(&project.working_dir, &path);
    match ports.remove(&absolute, force) {
        Ok(()) => {
            if let Some(branch) = node.worktree_branch.clone() {
                // 分支删除失败不改变「工作树已移除」的结论，但保持可见。
                let _ = ports.delete_branch(&project.working_dir, &branch);
            }
            node.worktree_path = None;
            node.worktree_branch = None;
            node.worktree_base = None;
            node.worktree_state = None;
            store.put_node(&node)?;
            append_event(
                store,
                id,
                EventKind::WorktreeCleaned,
                Some(node_key),
                Some(node.attempt),
                json!({ "path": path }),
                now,
            )?;
            Ok(json!({ "nodeKey": node_key, "path": path, "cleaned": true }))
        }
        Err(detail) => {
            node.worktree_state = Some(WorktreeState::CleanupPending);
            store.put_node(&node)?;
            append_event(
                store,
                id,
                EventKind::WorktreeCleanupPending,
                Some(node_key),
                Some(node.attempt),
                json!({ "detail": detail }),
                now,
            )?;
            Err(format!("worktree-clean-failed: {detail}"))
        }
    }
}

/// 显式合并：需二次确认 + 主树干净；冲突中止且不自动 resolve。
pub(crate) fn worktree_merge(
    store: &impl OrchStore,
    ports: &impl RuntimePort,
    id: &str,
    node_key: &str,
    confirm: bool,
    now: &str,
) -> Result<Value, String> {
    if !confirm {
        return Err("merge-confirmation-required: `confirm` must be true".to_string());
    }
    let record = load(store, id)?;
    let node = store
        .get_node(id, node_key)?
        .ok_or_else(|| format!("worktree-not-found: node `{node_key}` does not exist"))?;
    let Some(branch) = node.worktree_branch.clone() else {
        return Err(fail(
            ReasonCode::WorktreeBaseUnsupported,
            format!("node `{node_key}` has no writer branch"),
        ));
    };
    let Some(path) = node.worktree_path.as_deref() else {
        return Err(fail(
            ReasonCode::WorktreeBaseUnsupported,
            format!("node `{node_key}` has no worktree"),
        ));
    };
    let project = ports
        .project(&record.project_id)?
        .ok_or_else(|| fail(ReasonCode::RunStartFailed, "project does not exist"))?;
    let snapshot = ports
        .git_status(&project.working_dir, GIT_SNAPSHOT_TIMEOUT_SECS)
        .map_err(|detail| format!("working-tree-dirty: {detail}"))?;
    let dirty: Vec<String> = snapshot
        .files
        .keys()
        .filter(|path| !is_integration_path(path))
        .cloned()
        .collect();
    if !dirty.is_empty() {
        return Err(format!("working-tree-dirty: {}", dirty.join(", ")));
    }
    let absolute = worktree::join_project(&project.working_dir, path);
    let message = format!("bedcode: merge {node_key}");
    let commit = ports
        .commit_all(&absolute, &message)
        .map_err(|detail| format!("worktree-clean-failed: {detail}"))?;
    match ports.merge_branch(&project.working_dir, &branch, &message) {
        Ok(merged) => Ok(json!({
            "nodeKey": node_key,
            "branch": branch,
            "commit": commit,
            "merged": merged,
        })),
        Err(detail) => {
            append_event(
                store,
                id,
                EventKind::WorktreeMergeBlocked,
                Some(node_key),
                Some(node.attempt),
                json!({
                    "reason": "merge-conflict",
                    "conflicts": truncate_lines(&detail, 200),
                }),
                now,
            )?;
            Err(format!("merge-conflict: {detail}"))
        }
    }
}
