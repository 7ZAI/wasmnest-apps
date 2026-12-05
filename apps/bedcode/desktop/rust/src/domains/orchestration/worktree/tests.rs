use super::{
    branch_name, bytes_limit_reached, count_limit_reached, is_active_state, join_project,
    parse_git_version, plan_readonly_base, short_orchestration_id, supports_merge_tree,
    validate_worktree_path, worktree_path, GitVersion, ReadonlyBasePlan, WorktreeSpec,
};
use crate::orchestration::model::{ReasonCode, WorktreeState};

#[test]
fn worktree_path_is_relative_to_project_and_stable() {
    assert_eq!(
        worktree_path("orch-1", "n1").unwrap(),
        ".bedcode/worktrees/orch-1/n1"
    );
    assert_eq!(
        join_project("/repo/", &worktree_path("o1", "n1").unwrap()),
        "/repo/.bedcode/worktrees/o1/n1"
    );
}

#[test]
fn worktree_path_rejects_separators_and_parent_segments() {
    for id in ["", ".", "..", "a/b", "a\\b"] {
        assert!(
            worktree_path(id, "n1").is_err(),
            "orchestration id {id:?} must be rejected"
        );
    }
    for key in ["", ".", "..", "a/b"] {
        assert!(
            worktree_path("o1", key).is_err(),
            "node key {key:?} must be rejected"
        );
    }
}

#[test]
fn worktree_path_validation_keeps_paths_under_the_root() {
    assert!(validate_worktree_path(".bedcode/worktrees/o1/n1").is_ok());
    for path in [
        "",
        "/abs/worktree",
        "src/worktree",
        ".bedcode/worktrees/../escape",
        ".bedcode/worktrees/o1/",
        "a\\b",
    ] {
        assert!(
            validate_worktree_path(path).is_err(),
            "path {path:?} must be rejected"
        );
    }
}

#[test]
fn writer_gets_a_named_branch_and_readonly_is_detached() {
    assert_eq!(
        branch_name("01234567-89ab-cdef", "n1", false).as_deref(),
        Some("bedcode/orch/01234567/n1")
    );
    assert_eq!(branch_name("o1", "n1", true), None);
    assert_eq!(
        short_orchestration_id("-_-"),
        "orch",
        "无字母数字时用固定前缀，避免空分支段"
    );
}

#[test]
fn resource_limits_are_hard_fences_without_eviction() {
    assert!(!count_limit_reached(19, 20));
    assert!(count_limit_reached(20, 20));
    assert!(count_limit_reached(21, 20));

    assert!(!bytes_limit_reached(None, 100));
    assert!(!bytes_limit_reached(Some(100), 100));
    assert!(bytes_limit_reached(Some(101), 100));
}

#[test]
fn active_states_are_counted_and_legacy_or_removed_are_not() {
    for state in [
        WorktreeState::Ready,
        WorktreeState::Retained,
        WorktreeState::CleanupPending,
    ] {
        assert!(is_active_state(state), "{state:?}");
    }
    assert!(!is_active_state(WorktreeState::LegacySharedTree));
}

#[test]
fn spec_carries_base_and_readonly_intent() {
    let spec = WorktreeSpec {
        project_root: "/repo",
        orchestration_id: "o1",
        node_key: "n1",
        base_commit: "abc123",
        readonly: true,
    };
    assert_eq!(spec.base_commit, "abc123");
    assert!(spec.readonly);
    assert_eq!(
        branch_name(spec.orchestration_id, spec.node_key, spec.readonly),
        None
    );
}
#[test]
fn git_version_parsing_recognizes_merge_tree_threshold() {
    assert_eq!(
        parse_git_version("git version 2.51.0\n"),
        Some(GitVersion {
            major: 2,
            minor: 51
        })
    );
    assert_eq!(
        parse_git_version("git version 2.38.1.windows.1"),
        Some(GitVersion {
            major: 2,
            minor: 38
        })
    );
    assert!(supports_merge_tree(GitVersion {
        major: 2,
        minor: 38
    }));
    assert!(supports_merge_tree(GitVersion { major: 3, minor: 0 }));
    assert!(!supports_merge_tree(GitVersion {
        major: 2,
        minor: 37
    }));
    assert_eq!(parse_git_version("nonsense"), None);
}

#[test]
fn readonly_base_is_direct_for_none_or_single_upstream() {
    assert_eq!(
        plan_readonly_base(&[], "base", false),
        Ok(ReadonlyBasePlan::Direct("base".to_string()))
    );
    assert_eq!(
        plan_readonly_base(&[None], "base", false),
        Ok(ReadonlyBasePlan::Direct("base".to_string()))
    );
    assert_eq!(
        plan_readonly_base(&[Some("snap1".to_string())], "base", false),
        Ok(ReadonlyBasePlan::Direct("snap1".to_string()))
    );
}

#[test]
fn multiple_upstreams_require_merge_tree_and_deduplicate() {
    let upstreams = [Some("snap1".to_string()), Some("snap2".to_string())];
    assert_eq!(
        plan_readonly_base(&upstreams, "base", false),
        Err(ReasonCode::WorktreeBaseUnsupported),
        "旧 git 不得静默只读第一个上游"
    );
    assert_eq!(
        plan_readonly_base(&upstreams, "base", true),
        Ok(ReadonlyBasePlan::Merge(vec![
            "snap1".to_string(),
            "snap2".to_string()
        ]))
    );
    assert_eq!(
        plan_readonly_base(
            &[Some("snap1".to_string()), Some("snap1".to_string())],
            "base",
            true
        ),
        Ok(ReadonlyBasePlan::Direct("snap1".to_string())),
        "相同快照折叠为单 commit"
    );
    assert_eq!(
        plan_readonly_base(&[Some("snap1".to_string()), None], "base", true),
        Ok(ReadonlyBasePlan::Merge(vec![
            "snap1".to_string(),
            "base".to_string()
        ]))
    );
}

/// 真实 git 夹具：验证 worktree add / stash create / merge-tree + commit-tree 的
/// 组合在当前 git 版本上可用（TD.2/TD.4 的真实面）。
#[cfg(not(target_arch = "wasm32"))]
#[test]
fn real_git_supports_worktrees_snapshot_and_merge_tree() {
    use std::path::Path;
    use std::process::Command;

    fn git(args: &[&str], cwd: &Path) -> String {
        let output = Command::new("git")
            .args(args)
            .current_dir(cwd)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .expect("git runs");
        assert!(
            output.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    let version = git(&["--version"], Path::new("."));
    let parsed = parse_git_version(&version).expect("git version parses");
    assert!(
        supports_merge_tree(parsed),
        "git {version} must support merge-tree --write-tree"
    );

    let root = std::env::temp_dir().join(format!(
        "bedcode-worktree-fixture-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock")
            .as_nanos()
    ));
    std::fs::create_dir_all(&root).expect("fixture directory");
    let worktree = root.join("writer");
    let cleanup = || {
        let _ = std::process::Command::new("git")
            .args([
                "worktree",
                "remove",
                "--force",
                worktree.to_str().expect("utf8"),
            ])
            .current_dir(&root)
            .output();
        let _ = std::fs::remove_dir_all(&root);
    };

    let result = std::panic::catch_unwind(|| {
        git(&["init", "-q"], &root);
        git(&["config", "user.name", "BedCode Fixture"], &root);
        git(&["config", "user.email", "fixture@example.invalid"], &root);
        std::fs::write(root.join("base.txt"), "base\n").expect("write base");
        git(&["add", "base.txt"], &root);
        git(&["commit", "-qm", "base"], &root);
        let base = git(&["rev-parse", "HEAD"], &root);

        git(
            &[
                "worktree",
                "add",
                "-b",
                "bedcode/orch/o1/n1",
                worktree.to_str().expect("utf8"),
                &base,
            ],
            &root,
        );
        std::fs::write(worktree.join("base.txt"), "changed\n").expect("write change");
        let snapshot = git(&["stash", "create"], &worktree);
        assert!(!snapshot.is_empty(), "stash create must return a commit");

        let tree = git(&["merge-tree", "--write-tree", &base, &snapshot], &root);
        let tree = tree.lines().next().expect("merge-tree tree").trim();
        assert!(!tree.is_empty());
        let merged = git(&["commit-tree", tree, "-m", "bedcode fixture merge"], &root);
        assert_eq!(git(&["cat-file", "-t", &merged], &root), "commit");
    });
    cleanup();
    if let Err(panic) = result {
        std::panic::resume_unwind(panic);
    }
}
