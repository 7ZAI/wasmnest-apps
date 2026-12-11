//! 项目 Git 提交图（`project.git-log`，桌面命令面）
//!
//! 项目工作台的「Git」页签展示提交历史与分支 DAG：一次读面返回按拓扑序排列的
//! 提交（含父提交 / 引用装饰），图形布局由前端纯函数完成（见
//! `src/utils/gitGraph.ts`）——后端只负责**取数与解析**，不关心像素。
//!
//! 取数口径：`git log --all --topo-order`，显式排除 stash / notes 引用
//! （它们不属于提交历史，混进来会多画一条与项目无关的线）。
//!
//! 为什么不新增宿主能力：git 同步执行端口已经存在（[`GitPort`]，走
//! `host-process run-sync`，权限 `process:run`，与 file_browse 的分支 / 状态 /
//! checkout 同一条通道）。本域只是把「读提交历史」这组只读 git 命令编排进来，
//! containment / 授权 / 非仓库判定与 [`super::files`] 同口径。

use crate::file_browse::ops;
use crate::file_browse::source::{FsPort, GitPort};

/// 默认返回提交数（一次拉太多在窄面板里没有意义；刷新可重取）
pub const DEFAULT_LIMIT: usize = 300;
/// 单次请求上限（防御异常入参把 git log 拉成整库扫描）
pub const MAX_LIMIT: usize = 1000;

/// 字段分隔符（与 `--pretty` 的 `%x1f` 对应）
const FIELD_SEP: char = '\u{1f}';
/// 记录分隔符（与 `--pretty` 的 `%x1e` 对应）
const RECORD_SEP: char = '\u{1e}';

/// 单条提交的 pretty 格式：hash / 短 hash / 父 hash / 作者 / 邮箱 / 作者时间 /
/// 引用装饰 / 标题（最后两个字段的顺序用于截断判断，不要随意调换）
const PRETTY_FORMAT: &str = "--pretty=format:%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%D%x1f%s%x1e";

/// 工作目录是否是一个 git 仓库（`.git` 目录或 worktree / submodule 的 `.git` 文件）
///
/// 与 HTTP 面 `git/branches` 的预检同判据：不跑 git，先挡掉「目录只是普通文件夹」
/// 这种最常见输入；真正的仓库性由后续 git 命令自证。
pub fn is_git_repo(fs: &impl FsPort, working_dir: &str) -> bool {
    fs.exists(&ops::join_path(working_dir, ".git"))
        .unwrap_or(false)
}

/// `git log` 的入参（`limit + 1` 是为了精确判断窗口是否被截断）
///
/// `--all` 包含 `refs/stash` 与 `refs/notes/*`——它们不是提交历史的一部分，
/// 混进来会多出整条「分支」线；显式排除（`--exclude` 作用域是紧随其后的 `--all`）。
fn log_args(limit: usize) -> Vec<String> {
    vec![
        "log".to_string(),
        "--exclude=refs/stash*".to_string(),
        "--exclude=refs/notes/*".to_string(),
        "--all".to_string(),
        "--topo-order".to_string(),
        "--decorate=short".to_string(),
        "--no-color".to_string(),
        PRETTY_FORMAT.to_string(),
        format!("--max-count={}", limit.saturating_add(1)),
    ]
}

/// 解析 `git log` 输出为提交列表（纯函数）
///
/// 空记录（尾部 `%x1e` 之后的新行）直接跳过；字段数不足的记录按空串补齐，
/// 不因为一条畸形记录丢整页历史。`refs` 保留 git 的装饰原文
/// （`HEAD -> dev` / `tag: v1.0.0` / `origin/dev`），分类与配色由前端决定。
pub fn parse_log(output: &str) -> Vec<serde_json::Value> {
    output
        .split(RECORD_SEP)
        .filter_map(|record| {
            let record = record.trim_matches('\n');
            if record.is_empty() {
                return None;
            }
            let mut fields = record.split(FIELD_SEP);
            let hash = fields.next().unwrap_or("").trim();
            if hash.is_empty() {
                return None;
            }
            let short_hash = fields.next().unwrap_or("");
            let parents_raw = fields.next().unwrap_or("");
            let author = fields.next().unwrap_or("");
            let email = fields.next().unwrap_or("");
            let date = fields.next().unwrap_or("");
            let refs_raw = fields.next().unwrap_or("");
            let subject = fields.next().unwrap_or("");

            let parents: Vec<&str> = parents_raw.split_whitespace().collect();
            let refs: Vec<&str> = refs_raw
                .split(',')
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .collect();

            Some(serde_json::json!({
                "hash": hash,
                "shortHash": if short_hash.is_empty() {
                    hash.chars().take(7).collect::<String>()
                } else {
                    short_hash.to_string()
                },
                "parents": parents,
                "author": author,
                "email": email,
                "date": date,
                "refs": refs,
                "subject": subject,
            }))
        })
        .collect()
}

/// 拉取提交历史（`limit` 会被夹到 `[1, MAX_LIMIT]`）
///
/// 返回 `{commits, truncated}`：多取一条只用于判定截断，返回的列表始终 ≤ limit。
/// git 非零退出 / 超时一律显性上抛——把「读不到历史」伪装成空仓库会让用户以为
/// 代码没提交过。
pub fn log(
    git: &impl GitPort,
    working_dir: &str,
    limit: usize,
) -> Result<serde_json::Value, String> {
    let limit = limit.clamp(1, MAX_LIMIT);
    let args = log_args(limit);
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = git.run(working_dir, &arg_refs)?;

    if result.timed_out {
        return Err("git log timed out".to_string());
    }
    if result.exit_code != Some(0) {
        let stderr = result.stderr.trim();
        return Err(if stderr.is_empty() {
            "git log failed".to_string()
        } else {
            format!("git log failed: {stderr}")
        });
    }

    let mut commits = parse_log(&result.stdout);
    let truncated = commits.len() > limit;
    if truncated {
        commits.truncate(limit);
    }
    Ok(serde_json::json!({
        "commits": commits,
        "truncated": truncated,
    }))
}

/// 当前分支（detached HEAD / git 不可用 / 空输出 → `None`）
///
/// 只影响页签头部的分支徽标，失败不值得让整页历史报错。
pub fn current_branch(git: &impl GitPort, working_dir: &str) -> Option<String> {
    let result = git.run(working_dir, &["branch", "--show-current"]).ok()?;
    if result.timed_out || result.exit_code != Some(0) {
        return None;
    }
    result
        .stdout
        .lines()
        .next()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
}

// ==================== 工作区改动清单（改动标记基线：最近一次提交） ====================

/// 工作区改动的归一化类型（前端按类型着色并显示对应字母）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ChangeStatus {
    Modified,
    Added,
    Untracked,
    Deleted,
    Renamed,
    Conflicted,
}

impl ChangeStatus {
    /// 稳定的线协议值；前端只认这几个字面量
    fn as_str(self) -> &'static str {
        match self {
            Self::Modified => "modified",
            Self::Added => "added",
            Self::Untracked => "untracked",
            Self::Deleted => "deleted",
            Self::Renamed => "renamed",
            Self::Conflicted => "conflicted",
        }
    }
}

/// 一条工作区改动：相对路径 + 归一化类型
#[derive(Debug, Clone, PartialEq, Eq)]
struct StatusEntry {
    path: String,
    status: ChangeStatus,
}

/// `git status --porcelain` 的 `XY` 状态位 → 单一展示类型
///
/// 冲突优先于删除 / 重命名 / 新增：`UU` / `AA` / `DD` 这类条目同时带多个状态位，
/// 界面只需要一个能解释「这里需要人处理」的类型。`T`（类型变化）按修改处理。
fn change_status(code: &str) -> ChangeStatus {
    if code == "??" {
        return ChangeStatus::Untracked;
    }
    if code.contains('U') || code == "AA" || code == "DD" {
        return ChangeStatus::Conflicted;
    }
    if code.contains('D') {
        return ChangeStatus::Deleted;
    }
    if code.contains('R') {
        return ChangeStatus::Renamed;
    }
    if code.contains('A') || code.contains('C') {
        return ChangeStatus::Added;
    }
    ChangeStatus::Modified
}

/// 解析 `git status --porcelain -z` 输出为改动条目
///
/// `-z` 关掉 git 的路径引号转义（默认会把非 ASCII 路径写成 `"\346\226\207"`），
/// 中文文件名才不会变成乱码。条目以 NUL 分隔，每条为 `XY <path>`；重命名 / 复制
/// 条目后面紧跟一段旧路径，只取新路径（旧路径已不存在，标它没有意义），因此按
/// 状态位是否含 `R` / `C` 跳过下一段。
///
/// 畸形条目（短于三段）直接跳过：一条坏记录不该让整份改动清单变空。
fn parse_status_entries(output: &str) -> Vec<StatusEntry> {
    let mut entries = Vec::new();
    let mut skip_next = false;
    for entry in output.split('\0') {
        if skip_next {
            skip_next = false;
            continue;
        }
        if entry.len() < 4 {
            continue;
        }
        let Some(code) = entry.get(..2) else {
            continue;
        };
        let Some(path) = entry.get(3..) else {
            continue;
        };
        if path.is_empty() {
            continue;
        }
        entries.push(StatusEntry {
            path: path.to_string(),
            status: change_status(code),
        });
        if code.contains('R') || code.contains('C') {
            skip_next = true;
        }
    }
    entries
}

/// 工作区未提交改动：`{isGitRepo, changedPaths, changes}`
///
/// `changes` 是 `[{path, status}]` 的明细；`changedPaths` 保留为只关心「有没有改」
/// 的调用方的便捷视图，两者始终同源。非 git 项目返回 `isGitRepo: false` 与空清单
/// ——由界面显性说「改动标记不可用」，不能伪装成「没有改动」。git 自身失败（非零
/// 退出 / 超时）显性上抛：读不到状态与确实没有改动是两件事。
pub fn working_changes(
    git: &impl GitPort,
    fs: &impl FsPort,
    working_dir: &str,
) -> Result<serde_json::Value, String> {
    if !is_git_repo(fs, working_dir) {
        return Ok(serde_json::json!({
            "isGitRepo": false,
            "changedPaths": [],
            "changes": [],
        }));
    }
    let result = git
        .run(
            working_dir,
            &["status", "--porcelain", "-z", "--untracked-files=all"],
        )
        .map_err(|e| format!("Internal error: Failed to execute git status: {e}"))?;
    if result.timed_out {
        return Err("Internal error: git status timed out".to_string());
    }
    if result.exit_code != Some(0) {
        let stderr = result.stderr.trim();
        return Err(if stderr.is_empty() {
            "Internal error: git status failed".to_string()
        } else {
            format!("Internal error: git status failed: {stderr}")
        });
    }
    let entries = parse_status_entries(&result.stdout);
    let changed_paths: Vec<&str> = entries.iter().map(|entry| entry.path.as_str()).collect();
    let changes: Vec<serde_json::Value> = entries
        .iter()
        .map(|entry| {
            serde_json::json!({
                "path": entry.path.as_str(),
                "status": entry.status.as_str(),
            })
        })
        .collect();
    Ok(serde_json::json!({
        "isGitRepo": true,
        "changedPaths": changed_paths,
        "changes": changes,
    }))
}

// ==================== wasm：项目解析 + 授权 + 端口 ====================

/// 项目提交图：`{projectId, limit?}` → `{isGitRepo, currentBranch, commits, truncated}`
#[cfg(target_arch = "wasm32")]
pub fn graph_via_host(project_id: &str, limit: Option<usize>) -> Result<serde_json::Value, String> {
    use wasmnest_plugin_api::wasm_host::WasmHost;

    let root = super::files::authorized_working_dir(project_id)?;
    if !is_git_repo(&WasmHost, &root) {
        // 非仓库不是错误：前端给引导态（与 file_browse 的 git/branches 同格）
        return Ok(serde_json::json!({
            "isGitRepo": false,
            "currentBranch": serde_json::Value::Null,
            "commits": [],
            "truncated": false,
        }));
    }
    let mut data = log(&WasmHost, &root, limit.unwrap_or(DEFAULT_LIMIT))?;
    data["isGitRepo"] = serde_json::json!(true);
    data["currentBranch"] = match current_branch(&WasmHost, &root) {
        Some(branch) => serde_json::json!(branch),
        None => serde_json::Value::Null,
    };
    Ok(data)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn graph_via_host(
    _project_id: &str,
    _limit: Option<usize>,
) -> Result<serde_json::Value, String> {
    Err("project git log unavailable outside wasm runtime".to_string())
}

// ==================== 单文件 diff（改动标记的落地视图） ====================

/// 单次返回的 diff 行上限（一万行量级仍是可交互的上限；超出截断并显性告知）
pub const MAX_DIFF_LINES: usize = 20_000;

/// 单文件 unified diff：`{isGitRepo, fileName, binary, empty, truncated, lines[]}`
///
/// 行结构与既有解析器逐字一致（`{type, content, oldLineNo, newLineNo}`），只是把
/// 这条能力接到桌面命令面——移动端早已消费它，桌面端一直没接。
///
/// 口径：
/// - 非 git 项目 → `isGitRepo: false`（界面说「不可用」，不是「没有改动」）；
/// - git 输出为空 → `empty: true`（未跟踪的新文件、被 ignore 的路径，或确实无改动
///   ——由界面把这三种可能一起说出来，不猜是哪一种）；
/// - `Binary files … differ` / `GIT binary patch` → `binary: true` 且不产行；
/// - 超过 [`MAX_DIFF_LINES`] 截断并置 `truncated`，不让一次打开把界面冻住。
pub fn file_diff_view(
    git: &impl GitPort,
    fs: &impl FsPort,
    working_dir: &str,
    file_path: &str,
) -> Result<serde_json::Value, String> {
    let path = file_path.trim();
    if path.is_empty() {
        return Err("Invalid input: filePath must not be empty".to_string());
    }
    if !is_git_repo(fs, working_dir) {
        return Ok(serde_json::json!({
            "isGitRepo": false,
            "fileName": ops::file_name_of(path),
            "binary": false,
            "empty": true,
            "truncated": false,
            "lines": [],
        }));
    }
    // 越界预判与 stat 同口径：diff 只读，但不该因为入参能跑出工作目录而把外部路径
    // 交给 git（词法归一化挡明显越界，`--` 保证后续参数不会被当成选项）
    let abs = if ops::is_absolute_path(path) {
        path.to_string()
    } else {
        ops::join_path(working_dir, path)
    };
    if !ops::path_starts_with(
        &super::files::normalize_lexical(&abs),
        &super::files::normalize_lexical(working_dir),
    ) {
        return Err(format!(
            "Access denied: path is outside working directory: {path}"
        ));
    }

    // 基线 = HEAD：`git diff -- path` 只比较工作区 vs 暂存区，已暂存的文件会显示
    // 「有改动点但 diff 为空」；`HEAD` 把已暂存 / 未暂存都算进同一条基线。
    // 关掉颜色、外部 diff 驱动与 textconv，保证输出是 parser 能吃的纯 unified diff。
    let result = git
        .run(
            working_dir,
            &[
                "diff",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "HEAD",
                "--",
                path,
            ],
        )
        .map_err(|e| format!("Internal error: Failed to execute git diff: {e}"))?;
    if result.timed_out {
        return Err("Internal error: git diff timed out".to_string());
    }
    if result.exit_code != Some(0) {
        let stderr = result.stderr.trim();
        return Err(if stderr.is_empty() {
            "Internal error: git diff failed".to_string()
        } else {
            format!("Internal error: git diff failed: {stderr}")
        });
    }

    let binary = result
        .stdout
        .lines()
        .any(|line| line.starts_with("Binary files ") || line == "GIT binary patch");
    let mut lines = if binary {
        Vec::new()
    } else {
        ops::parse_unified_diff(&result.stdout)
    };
    let truncated = lines.len() > MAX_DIFF_LINES;
    if truncated {
        lines.truncate(MAX_DIFF_LINES);
    }
    Ok(serde_json::json!({
        "isGitRepo": true,
        "fileName": ops::file_name_of(path),
        "binary": binary,
        "empty": !binary && lines.is_empty(),
        "truncated": truncated,
        "lines": lines,
    }))
}

/// 单文件 diff：`{projectId, filePath}`
#[cfg(target_arch = "wasm32")]
pub fn diff_via_host(project_id: &str, file_path: &str) -> Result<serde_json::Value, String> {
    use wasmnest_plugin_api::wasm_host::WasmHost;

    let root = super::files::authorized_working_dir(project_id)?;
    file_diff_view(&WasmHost, &WasmHost, &root, file_path)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn diff_via_host(_project_id: &str, _file_path: &str) -> Result<serde_json::Value, String> {
    Err("project git diff unavailable outside wasm runtime".to_string())
}

/// 项目工作区改动清单：`{projectId}` → `{isGitRepo, changedPaths}`
#[cfg(target_arch = "wasm32")]
pub fn changes_via_host(project_id: &str) -> Result<serde_json::Value, String> {
    use wasmnest_plugin_api::wasm_host::WasmHost;

    let root = super::files::authorized_working_dir(project_id)?;
    working_changes(&WasmHost, &WasmHost, &root)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn changes_via_host(_project_id: &str) -> Result<serde_json::Value, String> {
    Err("project git status unavailable outside wasm runtime".to_string())
}

// ==================== Tests ====================

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_browse::source::tests::{MockFs, MockGit};
    use std::collections::HashMap;
    use wasmnest_plugin_api::host::ProcessSyncResult;

    fn record(hash: &str, parents: &str, refs: &str, subject: &str) -> String {
        format!(
            "{hash}\u{1f}{}\u{1f}{parents}\u{1f}Alice\u{1f}a@example.com\u{1f}2026-11-01T10:00:00+08:00\u{1f}{refs}\u{1f}{subject}\u{1e}\n",
            &hash[..7.min(hash.len())]
        )
    }

    fn log_key(cwd: &str, limit: usize) -> (String, String) {
        (cwd.to_string(), log_args(limit).join(" "))
    }

    #[test]
    fn parse_log_covers_fields_refs_and_parents() {
        let output = format!(
            "{}{}",
            record(
                "aaaaaaa1111",
                "bbbbbbb2222 ccccccc3333",
                "HEAD -> dev, tag: v0.1.0",
                "fix: 合并提交"
            ),
            record("bbbbbbb2222", "", "origin/dev", "feat: 首个提交"),
        );
        let commits = parse_log(&output);
        assert_eq!(commits.len(), 2);

        assert_eq!(commits[0]["hash"], "aaaaaaa1111");
        assert_eq!(commits[0]["shortHash"], "aaaaaaa");
        assert_eq!(
            commits[0]["parents"],
            serde_json::json!(["bbbbbbb2222", "ccccccc3333"])
        );
        assert_eq!(
            commits[0]["refs"],
            serde_json::json!(["HEAD -> dev", "tag: v0.1.0"])
        );
        assert_eq!(commits[0]["subject"], "fix: 合并提交");
        assert_eq!(commits[0]["author"], "Alice");
        assert_eq!(commits[1]["refs"], serde_json::json!(["origin/dev"]));
        assert_eq!(commits[1]["parents"], serde_json::json!([]));
    }

    #[test]
    fn parse_log_skips_empty_and_malformed_records() {
        let output = "\n\u{1e}\n".to_string();
        assert!(parse_log(&output).is_empty());
        // 只有 hash 的畸形记录仍可读出 hash（字段按空串补齐），不吞整页
        let commits = parse_log("abcdef1");
        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0]["hash"], "abcdef1");
        assert_eq!(commits[0]["shortHash"], "abcdef1");
        assert_eq!(commits[0]["date"], "");
    }

    #[test]
    fn log_requests_all_branches_topologically_and_reports_truncation() {
        let cwd = "/srv/app";
        let mut outputs = HashMap::new();
        // limit=2 → 多取一条（3 条），截断判定为 true，只回前 2 条
        let output = format!(
            "{}{}{}",
            record("aaaaaaa1111", "bbbbbbb2222", "", "c1"),
            record("bbbbbbb2222", "ccccccc3333", "", "c2"),
            record("ccccccc3333", "", "", "c3"),
        );
        outputs.insert(log_key(cwd, 2), output);

        let git = MockGit::new(outputs);
        let data = log(&git, cwd, 2).unwrap();
        assert_eq!(data["truncated"], true);
        assert_eq!(data["commits"].as_array().unwrap().len(), 2);

        let calls = git.calls.lock().unwrap();
        let args = &calls[0].1;
        assert_eq!(calls[0].0, cwd);
        assert!(args.contains(&"--all".to_string()));
        // stash / notes 不算提交历史：显式排除，避免多画一条无关分支
        assert!(args.contains(&"--exclude=refs/stash*".to_string()));
        assert!(args.contains(&"--exclude=refs/notes/*".to_string()));
        assert!(args.contains(&"--topo-order".to_string()));
        assert!(args.contains(&"--max-count=3".to_string()));
        assert!(args.contains(&PRETTY_FORMAT.to_string()));
    }

    #[test]
    fn log_under_limit_is_not_truncated_and_clamps_limit() {
        let cwd = "/srv/app";
        let mut outputs = HashMap::new();
        outputs.insert(log_key(cwd, 5), record("aaaaaaa1111", "", "", "only"));
        // 超上限入参 10000 → 夹到 MAX_LIMIT，max-count = MAX_LIMIT + 1
        let key = log_key(cwd, MAX_LIMIT);
        outputs.insert(key, record("aaaaaaa1111", "", "", "only"));

        let git = MockGit::new(outputs);
        let data = log(&git, cwd, 10_000).unwrap();
        assert_eq!(data["truncated"], false);
        assert_eq!(data["commits"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn log_surfaces_git_failure_instead_of_empty_history() {
        let cwd = "/srv/app";
        let args = log_args(10);
        let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let git = MockGit::fail_with(
            cwd,
            &arg_refs,
            ProcessSyncResult {
                exit_code: Some(128),
                stdout: String::new(),
                stderr: "fatal: not a git repository".to_string(),
                timed_out: false,
            },
        );

        let err = log(&git, cwd, 10).unwrap_err();
        assert!(err.contains("git log failed"), "{err}");
        assert!(err.contains("not a git repository"), "{err}");
    }

    #[test]
    fn log_reports_timeout() {
        let cwd = "/srv/app";
        let args = log_args(10);
        let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let git = MockGit::fail_with(
            cwd,
            &arg_refs,
            ProcessSyncResult {
                exit_code: None,
                stdout: String::new(),
                stderr: String::new(),
                timed_out: true,
            },
        );

        assert_eq!(log(&git, cwd, 10).unwrap_err(), "git log timed out");
    }

    #[test]
    fn current_branch_trims_output_and_rejects_failures() {
        let cwd = "/srv/app";
        let mut outputs = HashMap::new();
        outputs.insert(
            (cwd.to_string(), "branch --show-current".to_string()),
            "dev\n".to_string(),
        );
        let git = MockGit::new(outputs);
        assert_eq!(current_branch(&git, cwd).as_deref(), Some("dev"));

        let args = ["branch", "--show-current"];
        let failing = MockGit::fail_with(
            cwd,
            &args,
            ProcessSyncResult {
                exit_code: Some(1),
                stdout: "ignored\n".to_string(),
                stderr: String::new(),
                timed_out: false,
            },
        );
        assert_eq!(current_branch(&failing, cwd), None);
    }

    #[test]
    fn is_git_repo_checks_dot_git_entry() {
        let dir = tempfile::tempdir().expect("tempdir");
        assert!(!is_git_repo(&MockFs, &dir.path().to_string_lossy()));

        std::fs::create_dir(dir.path().join(".git")).expect("create .git");
        assert!(is_git_repo(&MockFs, &dir.path().to_string_lossy()));
    }

    #[test]
    fn parse_status_entries_reads_paths_and_statuses() {
        // 中文路径不转义（-z 的效果）+ 重命名只取新路径 + 删除与未跟踪都在清单里
        let output =
            " M src/main.rs\u{0}?? 新文件.md\u{0}R  src/new.rs\u{0}src/old.rs\u{0}D  gone.txt\u{0}";
        assert_eq!(
            parse_status_entries(output),
            vec![
                StatusEntry {
                    path: "src/main.rs".to_string(),
                    status: ChangeStatus::Modified,
                },
                StatusEntry {
                    path: "新文件.md".to_string(),
                    status: ChangeStatus::Untracked,
                },
                StatusEntry {
                    path: "src/new.rs".to_string(),
                    status: ChangeStatus::Renamed,
                },
                StatusEntry {
                    path: "gone.txt".to_string(),
                    status: ChangeStatus::Deleted,
                },
            ]
        );
        assert!(parse_status_entries("").is_empty());
        // 畸形条目（短于三段）跳过，不吞掉后面的正常条目
        assert_eq!(
            parse_status_entries("X\u{0} M ok.txt\u{0}"),
            vec![StatusEntry {
                path: "ok.txt".to_string(),
                status: ChangeStatus::Modified,
            }]
        );
    }

    #[test]
    fn change_status_prefers_conflicts_then_deletions_and_additions() {
        let cases = [
            (" M", ChangeStatus::Modified),
            ("T ", ChangeStatus::Modified),
            ("??", ChangeStatus::Untracked),
            ("A ", ChangeStatus::Added),
            ("AM", ChangeStatus::Added),
            ("C ", ChangeStatus::Added),
            ("D ", ChangeStatus::Deleted),
            ("MD", ChangeStatus::Deleted),
            ("R ", ChangeStatus::Renamed),
            ("RM", ChangeStatus::Renamed),
            ("UU", ChangeStatus::Conflicted),
            ("AA", ChangeStatus::Conflicted),
            ("DD", ChangeStatus::Conflicted),
            ("DU", ChangeStatus::Conflicted),
        ];
        for (code, expected) in cases {
            assert_eq!(change_status(code), expected, "status {code:?}");
        }
    }

    #[test]
    fn working_changes_reports_paths_and_statuses_for_dirty_repo() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        let cwd = dir.path().to_string_lossy().to_string();
        let mut outputs = HashMap::new();
        outputs.insert(
            (
                cwd.clone(),
                "status --porcelain -z --untracked-files=all".to_string(),
            ),
            " M a.ts\u{0}?? b.ts\u{0}".to_string(),
        );
        let git = MockGit::new(outputs);

        let data = working_changes(&git, &MockFs, &cwd).unwrap();
        assert_eq!(data["isGitRepo"], true);
        assert_eq!(data["changedPaths"], serde_json::json!(["a.ts", "b.ts"]));
        assert_eq!(
            data["changes"],
            serde_json::json!([
                { "path": "a.ts", "status": "modified" },
                { "path": "b.ts", "status": "untracked" },
            ])
        );
    }

    #[test]
    fn working_changes_reports_empty_list_for_clean_repo() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        let cwd = dir.path().to_string_lossy().to_string();
        let mut outputs = HashMap::new();
        outputs.insert(
            (
                cwd.clone(),
                "status --porcelain -z --untracked-files=all".to_string(),
            ),
            String::new(),
        );
        let git = MockGit::new(outputs);

        let data = working_changes(&git, &MockFs, &cwd).unwrap();
        assert_eq!(data["isGitRepo"], true);
        assert_eq!(data["changedPaths"], serde_json::json!([]));
        assert_eq!(data["changes"], serde_json::json!([]));
    }

    #[test]
    fn working_changes_marks_non_repository_instead_of_clean() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cwd = dir.path().to_string_lossy().to_string();
        // 未预置任何输出：非仓库时不应发起 git 命令
        let git = MockGit::new(HashMap::new());

        let data = working_changes(&git, &MockFs, &cwd).unwrap();
        assert_eq!(data["isGitRepo"], false);
        assert_eq!(data["changedPaths"], serde_json::json!([]));
        assert_eq!(data["changes"], serde_json::json!([]));
        assert!(git.calls.lock().unwrap().is_empty(), "非仓库不该跑 git");
    }

    #[test]
    fn working_changes_surfaces_git_failure() {
        use wasmnest_plugin_api::host::ProcessSyncResult;

        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        let cwd = dir.path().to_string_lossy().to_string();
        let git = MockGit::fail_with(
            &cwd,
            &["status", "--porcelain", "-z", "--untracked-files=all"],
            ProcessSyncResult {
                exit_code: Some(128),
                stdout: String::new(),
                stderr: "fatal: index file corrupt".to_string(),
                timed_out: false,
            },
        );

        let error = working_changes(&git, &MockFs, &cwd).expect_err("git failure must surface");
        assert!(error.contains("git status failed"), "{error}");
        assert!(error.contains("index file corrupt"), "{error}");
    }

    fn repo_dir() -> (tempfile::TempDir, String) {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        let cwd = dir.path().to_string_lossy().to_string();
        (dir, cwd)
    }

    fn diff_output(cwd: &str, file_path: &str, stdout: &str) -> MockGit {
        let mut outputs = HashMap::new();
        outputs.insert(
            (
                cwd.to_string(),
                format!("diff --no-color --no-ext-diff --no-textconv HEAD -- {file_path}"),
            ),
            stdout.to_string(),
        );
        MockGit::new(outputs)
    }

    #[test]
    fn file_diff_view_returns_structured_lines() {
        let (_dir, cwd) = repo_dir();
        let git = diff_output(
            &cwd,
            "src/a.ts",
            "@@ -1,2 +1,2 @@\n const a = 1\n-const b = 2\n+const b = 3\n",
        );

        let data = file_diff_view(&git, &MockFs, &cwd, "src/a.ts").unwrap();
        assert_eq!(data["isGitRepo"], true);
        assert_eq!(data["fileName"], "a.ts");
        assert_eq!(data["empty"], false);
        assert_eq!(data["binary"], false);
        assert_eq!(data["truncated"], false);
        let lines = data["lines"].as_array().unwrap();
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0]["type"], "context");
        assert_eq!(lines[1]["type"], "removed");
        assert_eq!(lines[1]["oldLineNo"], 2);
        assert_eq!(lines[2]["type"], "added");
        assert_eq!(lines[2]["newLineNo"], 2);
    }

    #[test]
    fn file_diff_view_distinguishes_empty_binary_and_non_repo() {
        let (_dir, cwd) = repo_dir();

        // 空 diff：未跟踪的新文件 / 被 ignore / 确实无改动，都落到 empty
        let empty = diff_output(&cwd, "new.ts", "");
        let data = file_diff_view(&empty, &MockFs, &cwd, "new.ts").unwrap();
        assert_eq!(data["empty"], true);
        assert_eq!(data["lines"], serde_json::json!([]));

        // 二进制：不产行，显性标 binary
        let binary = diff_output(
            &cwd,
            "logo.png",
            "diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n",
        );
        let data = file_diff_view(&binary, &MockFs, &cwd, "logo.png").unwrap();
        assert_eq!(data["binary"], true);
        assert_eq!(data["empty"], false);
        assert_eq!(data["lines"], serde_json::json!([]));
    }

    #[test]
    fn file_diff_view_marks_non_repository_instead_of_empty_diff() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cwd = dir.path().to_string_lossy().to_string();
        let git = MockGit::new(HashMap::new());

        let data = file_diff_view(&git, &MockFs, &cwd, "a.ts").unwrap();
        assert_eq!(data["isGitRepo"], false);
        assert_eq!(data["fileName"], "a.ts");
        assert!(git.calls.lock().unwrap().is_empty(), "非仓库不该跑 git");
    }

    #[test]
    fn file_diff_view_rejects_paths_outside_workspace_and_truncates_long_diffs() {
        let (_dir, cwd) = repo_dir();
        let git = MockGit::new(HashMap::new());

        let error = file_diff_view(&git, &MockFs, &cwd, "../outside/a.ts")
            .expect_err("escaped path must be rejected");
        assert!(
            error.starts_with("Access denied: path is outside"),
            "{error}"
        );

        // 超长 diff：截断到上限并置 truncated（不一次性把界面冻住）
        let header = "@@ -1 +1 @@\n";
        let body = "+line\n".repeat(MAX_DIFF_LINES + 10);
        let long = diff_output(&cwd, "big.ts", &format!("{header}{body}"));
        let data = file_diff_view(&long, &MockFs, &cwd, "big.ts").unwrap();
        assert_eq!(data["truncated"], true);
        assert_eq!(
            data["lines"].as_array().unwrap().len(),
            MAX_DIFF_LINES,
            "返回行数必须被截到上限"
        );
    }
}
