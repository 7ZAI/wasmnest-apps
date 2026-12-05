//! 节点级 worktree：路径 / 分支命名 / 资源上限的纯逻辑与宿主端口。
//!
//! 端口方法只声明语义；git 调用由宿主适配层实现并统一限时。纯函数不触碰
//! 文件系统，便于在 native 测试里直接断言。

use super::model::{ReasonCode, WorktreeState};

/// 项目根内的 worktree 相对目录。
pub(crate) const WORKTREE_ROOT: &str = ".bedcode/worktrees";

/// 单次 git 调用的超时（与证据快照口径一致）。
pub(crate) const GIT_CALL_TIMEOUT_MS: u64 = 30_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorktreeSpec<'a> {
    pub project_root: &'a str,
    pub orchestration_id: &'a str,
    pub node_key: &'a str,
    pub base_commit: &'a str,
    pub readonly: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct WorktreeRef {
    /// 相对项目根的路径（`.bedcode/worktrees/<orch>/<node>`）。
    pub path: String,
    /// writer 为具名分支；readonly 为 detached（None）。
    pub branch: Option<String>,
    pub base: String,
}

/// worktree 的 git 操作面；实现方必须为每个调用加超时并显性失败。
pub(crate) trait WorktreePort {
    fn project_head_commit(&self, project_root: &str) -> Result<String, String>;
    /// 探测项目所用的 git 版本（merge-tree 能力门）。
    fn git_version(&self, project_root: &str) -> Result<GitVersion, String>;
    fn create(&self, spec: &WorktreeSpec<'_>) -> Result<WorktreeRef, String>;
    fn remove(&self, worktree_path: &str, force: bool) -> Result<(), String>;
    fn list(&self, project_root: &str) -> Result<Vec<String>, String>;
    /// 在既有 worktree 内生成「含未提交改动」的游离 commit（不改工作树）。
    fn snapshot_commit(&self, worktree_path: &str) -> Result<Option<String>, String>;
    /// 纯对象合并（无 ref、不可推送）。
    fn merge_snapshot(&self, project_root: &str, commits: &[String]) -> Result<String, String>;
    fn bytes_used(&self, worktree_path: &str) -> Result<Option<u64>, String>;
    fn diff_stat(&self, worktree_path: &str) -> Result<String, String>;
    fn commit_all(&self, worktree_path: &str, message: &str) -> Result<String, String>;
    /// 显式合并 writer 分支到主树（不使用 `--force`，冲突由 git 返回失败）。
    fn merge_branch(
        &self,
        project_root: &str,
        branch: &str,
        message: &str,
    ) -> Result<String, String>;
    /// 删除编排创建的本地分支；实现方必须拒绝 `bedcode/orch/` 之外的名称。
    fn delete_branch(&self, project_root: &str, branch: &str) -> Result<(), String>;
}

/// worktree 活跃态（占用数量额度）。
pub(crate) fn is_active_state(state: WorktreeState) -> bool {
    matches!(
        state,
        WorktreeState::Ready | WorktreeState::Retained | WorktreeState::CleanupPending
    )
}

/// 数量上限：达到上限即拒绝新派发，不驱逐最旧 worktree。
pub(crate) fn count_limit_reached(active_count: u32, max: u32) -> bool {
    active_count >= max
}

/// 磁盘上限：统计失败（None）不阻止派发，只做可见降级。
pub(crate) fn bytes_limit_reached(bytes_used: Option<u64>, max_bytes: u64) -> bool {
    bytes_used.is_some_and(|used| used > max_bytes)
}

/// 编排短 id：取字母数字前 8 位，空则固定前缀。
pub(crate) fn short_orchestration_id(orchestration_id: &str) -> String {
    let short: String = orchestration_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    if short.is_empty() {
        "orch".to_string()
    } else {
        short
    }
}

/// 分支名：writer 具名、readonly detached。
pub(crate) fn branch_name(
    orchestration_id: &str,
    node_key: &str,
    readonly: bool,
) -> Option<String> {
    if readonly {
        return None;
    }
    Some(format!(
        "bedcode/orch/{}/{}",
        short_orchestration_id(orchestration_id),
        node_key
    ))
}

/// 校验路径段可安全拼进 worktree 路径。
fn validate_segment(value: &str, label: &str) -> Result<(), String> {
    if value.is_empty() {
        return Err(format!("worktree {label} is empty"));
    }
    if value == "." || value == ".." || value.contains('/') || value.contains('\\') {
        return Err(format!(
            "worktree {label} contains a path separator: {value}"
        ));
    }
    Ok(())
}

/// 相对项目根的 worktree 路径。
pub(crate) fn worktree_path(orchestration_id: &str, node_key: &str) -> Result<String, String> {
    validate_segment(orchestration_id, "orchestration id")?;
    validate_segment(node_key, "node key")?;
    Ok(format!("{WORKTREE_ROOT}/{orchestration_id}/{node_key}"))
}

/// 校验登记路径必须落在 worktree 根内，拒绝绝对路径 / 上跳。
pub(crate) fn validate_worktree_path(path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Err("worktree path is empty".to_string());
    }
    if path.starts_with('/') || path.contains('\\') {
        return Err(format!("worktree path must be relative: {path}"));
    }
    let prefix = format!("{WORKTREE_ROOT}/");
    if !path.starts_with(&prefix) {
        return Err(format!(
            "worktree path must stay under `{WORKTREE_ROOT}`: {path}"
        ));
    }
    for segment in path.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(format!("worktree path contains an invalid segment: {path}"));
        }
    }
    Ok(())
}

/// 项目根 + 相对路径（统一 `/`，去尾斜杠）。
pub(crate) fn join_project(project_root: &str, relative: &str) -> String {
    format!(
        "{}/{}",
        project_root.trim_end_matches('/'),
        relative.trim_start_matches('/')
    )
}

/// `git merge-tree --write-tree` 的最低版本。
pub(crate) const MERGE_TREE_MIN_VERSION: (u32, u32) = (2, 38);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct GitVersion {
    pub major: u32,
    pub minor: u32,
}

/// 解析 `git version 2.51.0`（兼容 `2.38.1.windows.1` 等后缀）。
pub(crate) fn parse_git_version(stdout: &str) -> Option<GitVersion> {
    let version = stdout.trim().strip_prefix("git version ")?;
    let mut parts = version.split('.').take(2);
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    Some(GitVersion { major, minor })
}

/// `merge-tree --write-tree` 需要 git >= 2.38。
pub(crate) fn supports_merge_tree(version: GitVersion) -> bool {
    (version.major, version.minor) >= MERGE_TREE_MIN_VERSION
}

/// readonly 节点的 base 组装计划：单上游直接建，多上游先合成。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ReadonlyBasePlan {
    Direct(String),
    Merge(Vec<String>),
}

/// 按上游快照组装 readonly base。
///
/// - 无上游：用编排起点 `fallback`；
/// - 单上游：有未提交快照用快照，否则用 `fallback`；
/// - 多上游：git 不满足 merge-tree 版本时显性失败，绝不只读第一个上游。
pub(crate) fn plan_readonly_base(
    upstream_snapshots: &[Option<String>],
    fallback: &str,
    merge_tree_supported: bool,
) -> Result<ReadonlyBasePlan, ReasonCode> {
    if upstream_snapshots.is_empty() {
        return Ok(ReadonlyBasePlan::Direct(fallback.to_string()));
    }
    if upstream_snapshots.len() == 1 {
        return Ok(ReadonlyBasePlan::Direct(
            upstream_snapshots[0]
                .clone()
                .unwrap_or_else(|| fallback.to_string()),
        ));
    }
    if !merge_tree_supported {
        return Err(ReasonCode::WorktreeBaseUnsupported);
    }
    let mut commits: Vec<String> = Vec::new();
    for snapshot in upstream_snapshots {
        let commit = snapshot.clone().unwrap_or_else(|| fallback.to_string());
        if !commits.contains(&commit) {
            commits.push(commit);
        }
    }
    if commits.len() == 1 {
        return Ok(ReadonlyBasePlan::Direct(commits.remove(0)));
    }
    Ok(ReadonlyBasePlan::Merge(commits))
}

#[cfg(test)]
mod tests;
