use std::cell::RefCell;
use std::collections::BTreeMap;

use serde_json::Value;

use super::{
    answer_gate, approve, cancel, command_status, create, create_task, delete, explain, get, inbox,
    list, pause, rebuild_projection_if_needed, recover_all, request_digest, resume, retry_node,
    rollup, set_gate_policy, skip_node, start, start_planning, tick, tick_due, tick_with_clock,
    update_plan, with_receipt, CreateInput, CreateTaskInput, ProjectInfo, RuntimePort,
};
use crate::agent_pool::model::AgentProfile;
use crate::orchestration::clock::FixedClock;
use crate::orchestration::dispatch::{CommandState, DispatchPort, DispatchRequest};
use crate::orchestration::evidence::{CommandResult, EvidencePort, FileFingerprint, GitSnapshot};
use crate::orchestration::model::{
    Acceptance, ContextMode, EventKind, GateStatus, NodeStatus, OrchestrationStatus, Plan,
    PlanMode, ReasonCode, TaskStatus, WaitReason, WorktreeState,
};
use crate::orchestration::recover::RunState;
use crate::orchestration::store::{EvidenceKind, EvidenceRecord, MemoryStore, OrchStore};
use crate::orchestration::worktree::{GitVersion, WorktreePort, WorktreeRef, WorktreeSpec};

fn t(second: u32) -> String {
    format!("2026-11-05T00:00:{second:02}Z")
}

/// 分钟级时间戳：验证超时 / 长墙钟用例用
fn tm(minute: u32, second: u32) -> String {
    format!("2026-11-05T00:{minute:02}:{second:02}Z")
}

fn golden_plan() -> Plan {
    serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/fixtures/orchestration-plan.v2.json"
    )))
    .expect("golden fixture parses")
}

fn single_node_plan(write_scope: &[&str], max_attempts: u8) -> Plan {
    let mut plan = golden_plan();
    plan.nodes.truncate(1);
    plan.nodes[0].depends_on.clear();
    plan.nodes[0].acceptance = Acceptance::None;
    plan.nodes[0].write_scope = write_scope.iter().map(|scope| scope.to_string()).collect();
    plan.nodes[0].max_attempts = max_attempts;
    plan
}

fn snapshot(entries: &[(&str, &str)]) -> GitSnapshot {
    GitSnapshot {
        files: entries
            .iter()
            .map(|(path, content)| {
                (
                    path.to_string(),
                    if *content == "<deleted>" {
                        FileFingerprint::Deleted
                    } else {
                        FileFingerprint::Content(content.to_string())
                    },
                )
            })
            .collect::<BTreeMap<_, _>>(),
    }
}

fn test_profiles() -> Vec<AgentProfile> {
    let profile =
        |id: &str, name: &str, cli: &str, model: Option<&str>, level: Option<&str>| AgentProfile {
            id: id.to_string(),
            name: name.to_string(),
            cli: cli.to_string(),
            model: model.map(str::to_string),
            thinking_level: level.map(str::to_string),
            tags: vec!["test".to_string()],
            specialties: vec![name.to_string()],
            description: format!("{name}的职责描述"),
            enabled: true,
            created_at: "2026-11-05T00:00:00Z".to_string(),
            updated_at: "2026-11-05T00:00:00Z".to_string(),
        };
    vec![
        profile(
            "ap-frontend",
            "前端实现",
            "pi",
            Some("anthropic/claude-sonnet-4.5"),
            Some("high"),
        ),
        profile("ap-reviewer", "独立评审", "opencode", None, None),
        profile("ap-orchestrator", "编排", "pi", None, None),
    ]
}

#[test]
fn planner_roster_skips_profiles_without_a_bridge() {
    let mut profiles = test_profiles();
    let mut claude = profiles[0].clone();
    claude.id = "ap-claude".to_string();
    claude.name = "Claude".to_string();
    claude.cli = "claude".to_string();
    claude.model = None;
    profiles.push(claude);

    let roster = super::planner_roster(&profiles);
    let agents = roster["agents"].as_array().expect("agents array");
    assert_eq!(agents.len(), 3, "无桥接成员不进 planner roster");
    assert!(agents.iter().all(|agent| agent["cli"] != "claude"));
}

#[derive(Default)]
struct FakeRuntime {
    project: Option<ProjectInfo>,
    is_git: bool,
    snapshot: RefCell<GitSnapshot>,
    task_status: RefCell<Option<TaskStatus>>,
    task_questions: RefCell<Option<Value>>,
    bridge_ready: RefCell<bool>,
    slots: u8,
    runs: RefCell<Vec<String>>,
    /// 统一调用计数契约：所有端口副作用按方法名追加，测试只读。
    calls: RefCell<Vec<String>>,
    task_rows: RefCell<usize>,
    sent: RefCell<Vec<String>>,
    commands: RefCell<Vec<Vec<String>>>,
    interrupted: RefCell<Vec<String>>,
    closed: RefCell<Vec<String>>,
    /// 模拟 run 已回收 / 宿主重启时的宿主动作失败（H3 回归）
    interrupt_error: RefCell<Option<String>>,
    assistant_text: RefCell<Option<String>>,
    command_result: CommandResult,
    run_state: RefCell<Option<RunState>>,
    profiles: Vec<AgentProfile>,
    control_commands: RefCell<Vec<(String, Option<String>, Option<String>)>>,
    control_state: CommandState,
    control_state_error: RefCell<Option<String>>,
    /// 单节点 task_status 探测失败（M6 回归）
    task_status_error: RefCell<Option<String>>,
    /// git 快照端口持续失败（证据采集降级回归）
    git_status_error: RefCell<Option<String>>,
    /// PTY 余量探测失败（不得跳过整编排的收敛）
    pty_slots_error: RefCell<Option<String>>,
    /// `.bedcode` 被 git 跟踪的文件（启动拒绝回归）
    tracked_paths: RefCell<Vec<String>>,
    /// 已创建的 worktree 相对路径（模拟 `git worktree list`）
    worktrees: RefCell<Vec<String>>,
    /// 每次 create 使用的 base commit
    worktree_bases: RefCell<Vec<String>>,
    /// worktree 创建失败注入
    worktree_create_error: RefCell<Option<String>>,
    /// worktree 合成 base 合并失败注入
    worktree_merge_error: RefCell<Option<String>>,
    /// git 版本（默认 2.51，可注入低于 merge-tree 门槛的版本）
    worktree_version: RefCell<Option<GitVersion>>,
    /// 上游 worktree 的未提交快照（key = 绝对路径）
    source_snapshots: RefCell<BTreeMap<String, String>>,
    /// worktree 磁盘占用（None = 宿主不可测）
    worktree_bytes: RefCell<Option<u64>>,
}

impl FakeRuntime {
    fn ready() -> Self {
        Self {
            project: Some(ProjectInfo {
                name: "项目".to_string(),
                working_dir: "/repo".to_string(),
            }),
            is_git: true,
            bridge_ready: RefCell::new(true),
            slots: 4,
            command_result: CommandResult {
                exit_code: Some(0),
                timed_out: false,
                output_tail: "ok".to_string(),
            },
            profiles: test_profiles(),
            control_state: CommandState::Done,
            ..Self::default()
        }
    }
}

impl DispatchPort for FakeRuntime {
    fn start_run(&self, _project_id: &str, _agent_id: &str) -> Result<String, String> {
        self.calls.borrow_mut().push("start_run".to_string());
        let mut runs = self.runs.borrow_mut();
        let run_id = format!("run-{}", runs.len() + 1);
        runs.push(run_id.clone());
        Ok(run_id)
    }

    fn create_task_row(
        &self,
        _run_id: &str,
        _prompt: &str,
        _agent_id: &str,
        _source: &str,
    ) -> Result<(), String> {
        self.calls.borrow_mut().push("create_task_row".to_string());
        *self.task_rows.borrow_mut() += 1;
        // 真实宿主里 task 行建成即 InProgress（prompt 是否发出由 send 回执区分）
        *self.task_status.borrow_mut() = Some(TaskStatus::InProgress);
        Ok(())
    }

    fn bridge_ready(&self, _run_id: &str) -> Result<bool, String> {
        Ok(*self.bridge_ready.borrow())
    }

    fn enqueue_agent_control(
        &self,
        run_id: &str,
        model: Option<&str>,
        thinking_level: Option<&str>,
    ) -> Result<i64, String> {
        let mut commands = self.control_commands.borrow_mut();
        commands.push((
            run_id.to_string(),
            model.map(str::to_string),
            thinking_level.map(str::to_string),
        ));
        Ok(commands.len() as i64)
    }

    fn command_state(
        &self,
        _run_id: &str,
        _command_id: i64,
    ) -> Result<Option<CommandState>, String> {
        if let Some(error) = self.control_state_error.borrow().clone() {
            return Err(error);
        }
        Ok(Some(self.control_state.clone()))
    }

    fn send(&self, _run_id: &str, text: &str) -> Result<i64, String> {
        self.calls.borrow_mut().push("send".to_string());
        self.sent.borrow_mut().push(text.to_string());
        Ok(self.sent.borrow().len() as i64)
    }

    fn input_pty(&self, _run_id: &str, text: &str) -> Result<(), String> {
        self.calls.borrow_mut().push("input_pty".to_string());
        self.sent.borrow_mut().push(format!("pty:{text}"));
        Ok(())
    }

    fn converge_task(&self, _run_id: &str, _reason: &str) -> Result<(), String> {
        Ok(())
    }

    fn interrupt(&self, run_id: &str) -> Result<(), String> {
        self.interrupted.borrow_mut().push(run_id.to_string());
        match self.interrupt_error.borrow().clone() {
            Some(error) => Err(error),
            None => Ok(()),
        }
    }

    fn close(&self, run_id: &str) -> Result<(), String> {
        self.closed.borrow_mut().push(run_id.to_string());
        Ok(())
    }
}

impl EvidencePort for FakeRuntime {
    fn git_status(&self, _working_dir: &str, _timeout_secs: u64) -> Result<GitSnapshot, String> {
        if let Some(error) = self.git_status_error.borrow().clone() {
            return Err(error);
        }
        Ok(self.snapshot.borrow().clone())
    }

    fn run_command(
        &self,
        _working_dir: &str,
        _cwd: Option<&str>,
        argv: &[String],
        _timeout_secs: u64,
    ) -> Result<CommandResult, String> {
        self.commands.borrow_mut().push(argv.to_vec());
        Ok(self.command_result.clone())
    }

    fn last_assistant_text(&self, _run_id: &str) -> Result<Option<String>, String> {
        Ok(self.assistant_text.borrow().clone())
    }
}

impl RuntimePort for FakeRuntime {
    fn project(&self, _project_id: &str) -> Result<Option<ProjectInfo>, String> {
        Ok(self.project.clone())
    }

    fn is_git_repo(&self, _working_dir: &str) -> Result<bool, String> {
        Ok(self.is_git)
    }

    fn tracked_files(&self, _working_dir: &str, _path: &str) -> Result<Vec<String>, String> {
        Ok(self.tracked_paths.borrow().clone())
    }

    fn task_status(&self, _run_id: &str) -> Result<Option<TaskStatus>, String> {
        if let Some(error) = self.task_status_error.borrow().clone() {
            return Err(error);
        }
        Ok(*self.task_status.borrow())
    }

    fn task_questions(&self, _run_id: &str) -> Result<Option<Value>, String> {
        Ok(self.task_questions.borrow().clone())
    }

    fn run_active(&self, _run_id: &str) -> Result<bool, String> {
        Ok(true)
    }

    fn run_state(&self, _run_id: &str) -> Result<RunState, String> {
        Ok(self.run_state.borrow().unwrap_or(RunState::Running))
    }

    fn agent_ready(&self, _agent_id: &str) -> Result<bool, String> {
        Ok(true)
    }

    fn agent_profiles(&self) -> Result<Vec<AgentProfile>, String> {
        Ok(self.profiles.clone())
    }

    fn pty_slots(&self) -> Result<u8, String> {
        if let Some(error) = self.pty_slots_error.borrow().clone() {
            return Err(error);
        }
        Ok(self.slots)
    }

    fn head_commit(&self, _working_dir: &str) -> Result<String, String> {
        Ok("0000000000000000000000000000000000000000".to_string())
    }
}

impl WorktreePort for FakeRuntime {
    fn project_head_commit(&self, _project_root: &str) -> Result<String, String> {
        Ok("0000000000000000000000000000000000000000".to_string())
    }

    fn git_version(&self, _project_root: &str) -> Result<GitVersion, String> {
        Ok(self.worktree_version.borrow().unwrap_or(GitVersion {
            major: 2,
            minor: 51,
        }))
    }

    fn create(&self, spec: &WorktreeSpec<'_>) -> Result<WorktreeRef, String> {
        if let Some(error) = self.worktree_create_error.borrow().clone() {
            return Err(error);
        }
        let path =
            crate::orchestration::worktree::worktree_path(spec.orchestration_id, spec.node_key)?;
        self.worktrees.borrow_mut().push(path.clone());
        self.worktree_bases
            .borrow_mut()
            .push(spec.base_commit.to_string());
        Ok(WorktreeRef {
            path,
            branch: crate::orchestration::worktree::branch_name(
                spec.orchestration_id,
                spec.node_key,
                spec.readonly,
            ),
            base: spec.base_commit.to_string(),
        })
    }

    fn remove(&self, _worktree_path: &str, _force: bool) -> Result<(), String> {
        Ok(())
    }

    fn list(&self, _project_root: &str) -> Result<Vec<String>, String> {
        Ok(self.worktrees.borrow().clone())
    }

    fn snapshot_commit(&self, worktree_path: &str) -> Result<Option<String>, String> {
        Ok(self.source_snapshots.borrow().get(worktree_path).cloned())
    }

    fn merge_snapshot(&self, _project_root: &str, _commits: &[String]) -> Result<String, String> {
        if let Some(error) = self.worktree_merge_error.borrow().clone() {
            return Err(error);
        }
        Ok("1111111111111111111111111111111111111111".to_string())
    }

    fn bytes_used(&self, _worktree_path: &str) -> Result<Option<u64>, String> {
        Ok(*self.worktree_bytes.borrow())
    }

    fn diff_stat(&self, _worktree_path: &str) -> Result<String, String> {
        Ok(String::new())
    }

    fn commit_all(&self, _worktree_path: &str, _message: &str) -> Result<String, String> {
        Ok("2222222222222222222222222222222222222222".to_string())
    }

    fn merge_branch(
        &self,
        _project_root: &str,
        _branch: &str,
        _message: &str,
    ) -> Result<String, String> {
        Ok("3333333333333333333333333333333333333333".to_string())
    }

    fn delete_branch(&self, _project_root: &str, branch: &str) -> Result<(), String> {
        if !branch.starts_with("bedcode/orch/") {
            return Err(format!("refusing to delete `{branch}`"));
        }
        Ok(())
    }
}

fn create_input(id: &str, plan: Plan, mode: PlanMode) -> CreateInput {
    CreateInput {
        id: id.to_string(),
        project_id: "p1".to_string(),
        title: "编排".to_string(),
        goal: "完成目标".to_string(),
        mode,
        orchestrator_agent_id: Some("ap-orchestrator".to_string()),
        require_approval: true,
        plan: Some(plan),
    }
}

fn node_status(store: &MemoryStore, id: &str, key: &str) -> NodeStatus {
    store
        .get_node(id, key)
        .unwrap()
        .expect("node exists")
        .status
}

fn tick_all(store: &MemoryStore, ports: &FakeRuntime, now: &str) {
    let report = tick(store, ports, now).unwrap();
    assert!(report.errors.is_empty(), "tick errors: {:?}", report.errors);
}

#[test]
fn create_task_reuses_the_template_workflow_and_starts() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let mut template_plan = golden_plan();
    template_plan.nodes[0].prompt = "完成目标：实现断点续传".to_string();
    create(
        &store,
        &ports,
        create_input("template", template_plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();

    let created = create_task(
        &store,
        &ports,
        CreateTaskInput {
            id: "task1".to_string(),
            template_id: "template".to_string(),
            title: "修复登录".to_string(),
            goal: "修复登录失败".to_string(),
        },
        &t(1),
    )
    .unwrap();
    assert_eq!(created["status"], "running");
    assert!(created["startError"].is_null());

    let record = store.get("task1").unwrap().expect("task exists");
    assert_eq!(record.template_id.as_deref(), Some("template"));
    assert_eq!(record.title, "修复登录");
    assert_eq!(record.goal, "修复登录失败");
    assert!(record.approved());
    let plan = record.plan.expect("plan copied");
    assert_eq!(plan.goal, "修复登录失败");
    // 模板目标出现在工作单里时被任务目标替换，节点不会继续按旧目标执行。
    assert!(plan.nodes[0].prompt.contains("修复登录失败"));
    assert!(!plan.nodes[0].prompt.contains("完成目标"));
    // 工作流形状（依赖 / 写集 / 验收 / 节点数）原样保留。
    assert_eq!(plan.nodes[1].depends_on, vec!["n1".to_string()]);
    assert_eq!(
        plan.nodes[0].write_scope,
        vec![
            "apps/file-transfer/desktop/src/".to_string(),
            "apps/file-transfer/desktop/rust/".to_string(),
        ]
    );
    assert_eq!(store.nodes("task1").unwrap().len(), 2);
}

#[test]
fn create_task_rejects_a_template_without_a_plan() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        CreateInput {
            id: "template".to_string(),
            project_id: "p1".to_string(),
            title: "空模板".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Manual,
            orchestrator_agent_id: None,
            require_approval: true,
            plan: None,
        },
        &t(0),
    )
    .unwrap();

    let error = create_task(
        &store,
        &ports,
        CreateTaskInput {
            id: "task1".to_string(),
            template_id: "template".to_string(),
            title: "任务".to_string(),
            goal: "目标".to_string(),
        },
        &t(1),
    )
    .unwrap_err();
    assert!(error.starts_with("plan-invalid:"), "{error}");
    assert!(store.get("task1").unwrap().is_none());
}

#[test]
fn create_task_rejects_a_task_as_template() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("template", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    create_task(
        &store,
        &ports,
        CreateTaskInput {
            id: "task1".to_string(),
            template_id: "template".to_string(),
            title: "任务".to_string(),
            goal: "目标".to_string(),
        },
        &t(1),
    )
    .unwrap();

    let error = create_task(
        &store,
        &ports,
        CreateTaskInput {
            id: "task2".to_string(),
            template_id: "task1".to_string(),
            title: "任务 2".to_string(),
            goal: "目标 2".to_string(),
        },
        &t(2),
    )
    .unwrap_err();
    assert!(error.starts_with("plan-invalid:"), "{error}");
    assert!(store.get("task2").unwrap().is_none());
}

#[test]
fn create_task_keeps_the_task_awaiting_approval_when_start_checks_fail() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("template", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    *ports.snapshot.borrow_mut() = snapshot(&[("dirty.txt", "x")]);

    let created = create_task(
        &store,
        &ports,
        CreateTaskInput {
            id: "task1".to_string(),
            template_id: "template".to_string(),
            title: "任务".to_string(),
            goal: "目标".to_string(),
        },
        &t(1),
    )
    .unwrap();
    assert_eq!(created["status"], "awaiting-approval");
    assert!(
        created["startError"]
            .as_str()
            .unwrap()
            .starts_with("working-tree-dirty:"),
        "{created}"
    );

    let record = store.get("task1").unwrap().expect("task exists");
    assert_eq!(record.status, OrchestrationStatus::AwaitingApproval);
    assert!(record.approved());
    assert_eq!(record.failure_reason, Some(ReasonCode::WorkingTreeDirty));
    assert_eq!(store.nodes("task1").unwrap().len(), 2);
}

#[test]
fn create_approve_start_tick_closes_the_loop() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();

    let created = create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    assert_eq!(created["status"], "awaiting-approval");

    let view = get(&store, &ports, "o1").unwrap();
    assert_eq!(view["orchestration"]["approved"], false);
    assert_eq!(view["actions"]["orchestration"][0]["kind"], "approve");

    let approved = approve(&store, "o1", &t(1)).unwrap();
    assert_eq!(approved["status"], "awaiting-approval");
    let view = get(&store, &ports, "o1").unwrap();
    assert_eq!(view["orchestration"]["approved"], true);
    assert_eq!(view["actions"]["orchestration"][0]["kind"], "start");

    start(&store, &ports, "o1", &t(2)).unwrap();

    // 1) 派发 n1：第一拍建 run + task 行并入队 profile 控制命令
    tick_all(&store, &ports, &t(3));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);
    assert_eq!(ports.runs.borrow().len(), 1);
    assert_eq!(*ports.task_rows.borrow(), 1);
    assert_eq!(ports.control_commands.borrow().len(), 1);
    assert!(
        ports.sent.borrow().is_empty(),
        "work order must wait for the profile receipt"
    );

    // 2) 控制命令回执 done → 发 work order
    tick_all(&store, &ports, &t(4));
    assert_eq!(ports.sent.borrow().len(), 1);
    assert!(ports.sent.borrow()[0].contains("BEDCODE WORK ORDER"));
    assert!(ports.sent.borrow()[0].contains("node: n1 / attempt: 1"));

    // 3) 回合进行中 → running
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    tick_all(&store, &ports, &t(5));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Running);

    // 4) 回合结束 → verifying（证据在下一 tick 收集）
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(6));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Verifying);

    // 5) 写集内改动 + 验收 exit 0 → succeeded（采证与裁决分属前后两轮）
    *ports.snapshot.borrow_mut() = snapshot(&[("apps/file-transfer/desktop/src/a.rs", "v1")]);
    tick_all(&store, &ports, &t(7));
    tick_all(&store, &ports, &t(7));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Succeeded);

    // 6) n2（reviewer，无 profile 控制）派发：依赖已成功
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    tick_all(&store, &ports, &t(8));
    assert_eq!(node_status(&store, "o1", "n2"), NodeStatus::Dispatching);
    assert_eq!(ports.runs.borrow().len(), 2);

    *ports.assistant_text.borrow_mut() = Some("review done.\nVERDICT: PASS".to_string());
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(9));
    assert_eq!(node_status(&store, "o1", "n2"), NodeStatus::Verifying);

    // 6) reviewer 的 VERDICT: PASS → succeeded → 编排 completed
    tick_all(&store, &ports, &t(9));
    tick_all(&store, &ports, &t(9));
    tick_all(&store, &ports, &t(9));
    assert_eq!(node_status(&store, "o1", "n2"), NodeStatus::Succeeded);
    tick_all(&store, &ports, &t(10));

    let view = get(&store, &ports, "o1").unwrap();
    assert_eq!(view["orchestration"]["status"], "completed");
    assert!(view["orchestration"]["endedAt"].is_string());

    let evidence = view["evidence"].as_array().expect("evidence array");
    assert!(evidence.iter().any(|item| item["nodeKey"] == "n2"
        && item["kind"] == "verdict"
        && item["payload"]["verdict"] == "pass"));
    assert!(evidence.iter().any(|item| item["nodeKey"] == "n1"
        && item["kind"] == "command"
        && item["payload"]["exitCode"] == 0));

    let kinds: Vec<String> = store
        .events("o1", 0, 1000)
        .unwrap()
        .into_iter()
        .map(|event| event.kind.as_str().to_string())
        .collect();
    for expected in [
        "created",
        "plan_saved",
        "approved",
        "started",
        "dispatched",
        "node_running",
        "verifying",
        "node_succeeded",
        "completed",
    ] {
        assert!(
            kinds.contains(&expected.to_string()),
            "missing {expected}: {kinds:?}"
        );
    }
}

#[test]
fn start_requires_approval_and_a_clean_working_tree() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();

    let error = start(&store, &ports, "o1", &t(1)).unwrap_err();
    assert!(error.starts_with("approval-required:"), "{error}");

    approve(&store, "o1", &t(2)).unwrap();
    *ports.snapshot.borrow_mut() = snapshot(&[("src/leftover.rs", "dirty")]);
    let error = start(&store, &ports, "o1", &t(3)).unwrap_err();
    assert!(error.starts_with("working-tree-dirty:"), "{error}");

    // agent 集成目录不算脏
    *ports.snapshot.borrow_mut() = snapshot(&[(".pi/extensions/bridge.ts", "generated")]);
    start(&store, &ports, "o1", &t(4)).unwrap();
}

#[test]
fn update_plan_bumps_revision_and_invalidates_approval() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    assert!(store.get("o1").unwrap().unwrap().approved());

    update_plan(&store, &ports, "o1", &golden_plan(), &t(2)).unwrap();
    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.plan_rev, 2);
    assert!(!record.approved());
    let error = start(&store, &ports, "o1", &t(3)).unwrap_err();
    assert!(error.starts_with("approval-required:"), "{error}");

    let mut invalid = golden_plan();
    invalid.nodes[0].depends_on = vec!["n2".into()];
    invalid.nodes[1].depends_on = vec!["n1".into()];
    let receipt = update_plan(&store, &ports, "o1", &invalid, &t(4)).unwrap();
    assert_eq!(receipt["status"], "draft");
    assert!(receipt["planError"].is_array());
}

#[test]
fn scope_violation_fails_the_node_and_is_not_retryable() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&["src"], 2);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    tick_all(&store, &ports, &t(3));
    *ports.snapshot.borrow_mut() = snapshot(&[("secret.txt", "leak")]);
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(4)); // → verifying
    tick_all(&store, &ports, &t(5)); // 采集证据
    tick_all(&store, &ports, &t(5)); // 证据 → scope-violation
    tick_all(&store, &ports, &t(5)); // 失败投影收敛
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Failed);
    let node = store.get_node("o1", "n1").unwrap().unwrap();
    assert_eq!(node.failure_reason, Some(ReasonCode::ScopeViolation));
    assert!(!node.retryable);

    tick_all(&store, &ports, &t(6)); // pausing → paused
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Paused
    );
    let error = retry_node(&store, &ports, "o1", "n1", false, None, &t(7)).unwrap_err();
    assert!(error.starts_with("not-retryable:"), "{error}");
}

#[test]
fn cancel_propagates_to_active_nodes_after_the_grace_window() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&["src"], 1);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_all(&store, &ports, &t(3));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);

    cancel(&store, &ports, "o1", &t(4)).unwrap();
    tick_all(&store, &ports, &t(5)); // 第一轮 Ctrl-C
    assert_eq!(ports.interrupted.borrow().len(), 1);

    tick_all(&store, &ports, &t(6)); // 宽限期内
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);

    tick_all(&store, &ports, &t(20)); // 超过 10s 宽限 → 强停
    assert_eq!(ports.closed.borrow().len(), 1);
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Cancelled);
    tick_all(&store, &ports, &t(21));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Cancelled
    );
}

#[test]
fn pause_resume_and_skip_are_projected_into_actions() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&["src"], 1);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_all(&store, &ports, &t(3));

    let view = get(&store, &ports, "o1").unwrap();
    let kinds: Vec<&str> = view["actions"]["orchestration"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|action| action["kind"].as_str())
        .collect();
    assert!(kinds.contains(&"pause"));
    assert!(kinds.contains(&"cancel"));

    pause(&store, "o1", &t(4)).unwrap();
    tick_all(&store, &ports, &t(5)); // 等 n1 收敛（仍在 running）
    let view = get(&store, &ports, "o1").unwrap();
    assert_eq!(view["orchestration"]["status"], "pausing");

    // 手动把节点收敛成 succeeded 后，pausing → paused
    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Succeeded;
    store.put_node(&node).unwrap();
    tick_all(&store, &ports, &t(6));
    let view = get(&store, &ports, "o1").unwrap();
    assert_eq!(view["orchestration"]["status"], "paused");

    let resumed = resume(&store, "o1", &t(7)).unwrap();
    assert_eq!(resumed["status"], "running");
}

#[test]
fn skip_node_marks_it_skipped_and_releases_the_lease() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&["src"], 1);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    // 依赖未满足的 pending 节点可跳过
    let receipt = skip_node(&store, "o1", "n1", &t(3)).unwrap();
    assert_eq!(receipt["status"], "running");
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Skipped);
    tick_all(&store, &ports, &t(4));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Completed
    );
}

#[test]
fn list_returns_progress_and_participants() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    let listed = list(&store, &ports, Some("p1")).unwrap();
    let item = &listed["orchestrations"][0];
    assert_eq!(item["projectName"], "项目");
    assert_eq!(item["nodeCount"], 2);
    assert_eq!(item["agents"], serde_json::json!(["pi", "opencode"]));
    // 列表徽章与详情同源：批准标志必须随列表下发，否则批准后行徽章仍「待批准」
    assert_eq!(item["approved"], false);
    approve(&store, "o1", &t(1)).unwrap();
    let listed = list(&store, &ports, Some("p1")).unwrap();
    assert_eq!(listed["orchestrations"][0]["approved"], true);
}

#[test]
fn delete_removes_a_never_started_orchestration_with_all_derived_rows() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    // 未开始执行 = 列表上的删除入口可见。
    let listed = list(&store, &ports, None).unwrap();
    assert_eq!(listed["orchestrations"][0]["deletable"], true);

    let deleted = delete(&store, &ports, "o1").unwrap();
    assert_eq!(deleted["deleted"], true);
    assert_eq!(deleted["warnings"], serde_json::json!([]));
    assert!(store.get("o1").unwrap().is_none());
    assert!(store.nodes("o1").unwrap().is_empty());
    assert!(store.events("o1", 0, 100).unwrap().is_empty());
    assert!(store.evidence("o1").unwrap().is_empty());
    assert!(list(&store, &ports, None).unwrap()["orchestrations"]
        .as_array()
        .unwrap()
        .is_empty());

    // 重复删除（双击 / 断线重试）是幂等成功，不报「找不到编排」。
    let again = delete(&store, &ports, "o1").unwrap();
    assert_eq!(again["deleted"], false);
}

#[test]
fn delete_rejects_an_orchestration_that_is_still_running() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let error = delete(&store, &ports, "o1").unwrap_err();
    assert!(error.starts_with("delete-not-allowed:"), "{error}");
    let record = store.get("o1").unwrap().expect("orchestration survives");
    assert_eq!(record.status, OrchestrationStatus::Running);
    assert_eq!(store.nodes("o1").unwrap().len(), 2, "拒绝时不得半删");
    // 在途编排的动作投影里删除是可见但禁用的。
    let view = get(&store, &ports, "o1").unwrap();
    let actions = view["actions"]["orchestration"].as_array().unwrap();
    let delete_action = actions
        .iter()
        .find(|action| action["kind"] == "delete")
        .expect("delete action is always projected");
    assert_eq!(delete_action["enabled"], false);
    assert_eq!(delete_action["reason"], "delete-not-allowed");
}

#[test]
fn auto_mode_rejects_non_whitelisted_commands_at_plan_save() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let mut plan = golden_plan();
    plan.nodes[0].acceptance = Acceptance::Command {
        command: vec!["rm".into(), "-rf".into(), "/".into()],
        cwd: None,
        timeout_sec: None,
    };
    let receipt = create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Auto),
        &t(0),
    )
    .unwrap();
    assert_eq!(receipt["status"], "draft");
    assert!(receipt["planError"].is_array());
}

#[test]
fn missing_project_is_rejected() {
    let store = MemoryStore::default();
    let mut ports = FakeRuntime::ready();
    ports.project = None;
    let error = create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap_err();
    assert!(error.starts_with("run-start-failed:"), "{error}");
}

// 让 `Value` 的断言错误信息可读（json! 比较失败时打印实际值）
#[allow(dead_code)]
fn debug(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_default()
}

#[test]
fn auto_planning_produces_a_plan_and_waits_for_approval() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let created = create(
        &store,
        &ports,
        CreateInput {
            id: "o1".to_string(),
            project_id: "p1".to_string(),
            title: "自动编排".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Auto,
            orchestrator_agent_id: Some("ap-orchestrator".to_string()),
            require_approval: true,
            plan: None,
        },
        &t(0),
    )
    .unwrap();
    assert_eq!(created["status"], "draft");

    let started = start_planning(&store, &ports, "o1", None, &t(1)).unwrap();
    assert_eq!(started["status"], "planning");
    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.planner_agent_id.as_deref(), Some("pi"));
    assert_eq!(
        record
            .planner_agent
            .as_ref()
            .map(|agent| agent.profile_id.as_str()),
        Some("ap-orchestrator")
    );
    assert_eq!(record.plan_rev, 2);
    assert_eq!(ports.runs.borrow().len(), 1);
    assert_eq!(*ports.task_rows.borrow(), 1);

    tick_all(&store, &ports, &t(2));
    assert!(ports.sent.borrow()[0].contains("BEDCODE ORCHESTRATION SKILL v1"));

    let json = serde_json::to_string(&golden_plan()).unwrap();
    *ports.assistant_text.borrow_mut() = Some(format!("```json\n{json}\n```"));
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(3));

    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.status, OrchestrationStatus::AwaitingApproval);
    assert_eq!(record.plan.as_ref().unwrap().nodes.len(), 2);
    assert!(!record.approved());
    assert!(record.plan_error.is_none());
    assert!(record.planner_output.is_none());
    assert_eq!(store.nodes("o1").unwrap().len(), 2);

    let view = get(&store, &ports, "o1").unwrap();
    assert_eq!(view["actions"]["orchestration"][0]["kind"], "approve");
}

#[test]
fn invalid_planner_output_falls_back_to_draft_with_the_raw_text() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        CreateInput {
            id: "o1".to_string(),
            project_id: "p1".to_string(),
            title: "自动编排".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Auto,
            orchestrator_agent_id: Some("ap-orchestrator".to_string()),
            require_approval: true,
            plan: None,
        },
        &t(0),
    )
    .unwrap();
    start_planning(&store, &ports, "o1", None, &t(1)).unwrap();
    tick_all(&store, &ports, &t(2));

    *ports.assistant_text.borrow_mut() = Some("not a plan".to_string());
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(3));

    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.status, OrchestrationStatus::Draft);
    assert_eq!(record.failure_reason, Some(ReasonCode::PlannerInvalidJson));
    assert_eq!(
        record.plan_error.as_ref().unwrap()[0].code,
        "planner-invalid-json"
    );
    assert_eq!(record.planner_output.as_deref(), Some("not a plan"));
    assert!(record.plan.is_none());
}

#[test]
fn planner_plan_failing_validation_keeps_the_parsed_plan_for_editing() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        CreateInput {
            id: "o1".to_string(),
            project_id: "p1".to_string(),
            title: "自动编排".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Auto,
            orchestrator_agent_id: Some("ap-orchestrator".to_string()),
            require_approval: true,
            plan: None,
        },
        &t(0),
    )
    .unwrap();
    start_planning(&store, &ports, "o1", None, &t(1)).unwrap();
    tick_all(&store, &ports, &t(2));

    let mut invalid = golden_plan();
    invalid.nodes[0].write_scope = vec!["../escape".into()];
    *ports.assistant_text.borrow_mut() = Some(serde_json::to_string(&invalid).unwrap());
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(3));

    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.status, OrchestrationStatus::Draft);
    assert!(record.plan.is_some(), "解析成功的计划保留供人工修改");
    assert!(record
        .plan_error
        .as_ref()
        .unwrap()
        .iter()
        .any(|error| error.code == "invalid-write-scope"));
}

#[test]
fn manual_orchestrations_reject_auto_planning() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    let error = start_planning(&store, &ports, "o1", None, &t(1)).unwrap_err();
    assert!(error.starts_with("plan-invalid:"), "{error}");
}

#[test]
fn recovery_marks_ended_runs_failed_and_pauses_without_resending() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&["src"], 1);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Running;
    node.attempt = 1;
    node.run_id = Some("run-1".to_string());
    node.command_id = Some(7);
    store.put_node(&node).unwrap();
    *ports.run_state.borrow_mut() = Some(RunState::Ended);

    let report = recover_all(&store, &ports, &t(3)).unwrap();
    assert_eq!(report.checked, 1);
    assert_eq!(report.failed_nodes, 1);
    assert_eq!(report.paused, 1);

    let node = store.get_node("o1", "n1").unwrap().unwrap();
    assert_eq!(node.status, NodeStatus::Failed);
    assert_eq!(node.failure_reason, Some(ReasonCode::RunEnded));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Paused
    );
    assert!(
        ports.sent.borrow().is_empty(),
        "恢复只对账，不得重发 prompt"
    );
}

#[test]
fn recovery_keeps_live_runs_running() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&["src"], 1);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Running;
    node.attempt = 1;
    node.run_id = Some("run-1".to_string());
    node.command_id = Some(7);
    store.put_node(&node).unwrap();
    *ports.run_state.borrow_mut() = Some(RunState::Running);

    let report = recover_all(&store, &ports, &t(3)).unwrap();
    assert_eq!(report.failed_nodes, 0);
    assert_eq!(report.paused, 0);
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Running
    );
    assert_eq!(
        store.get_node("o1", "n1").unwrap().unwrap().status,
        NodeStatus::Running
    );
}

#[test]
fn recovery_fails_planning_when_the_planner_run_ended() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        CreateInput {
            id: "o1".to_string(),
            project_id: "p1".to_string(),
            title: "自动编排".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Auto,
            orchestrator_agent_id: Some("ap-orchestrator".to_string()),
            require_approval: true,
            plan: None,
        },
        &t(0),
    )
    .unwrap();
    start_planning(&store, &ports, "o1", None, &t(1)).unwrap();
    *ports.run_state.borrow_mut() = Some(RunState::Ended);

    let report = recover_all(&store, &ports, &t(2)).unwrap();
    assert_eq!(report.checked, 1);
    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.status, OrchestrationStatus::Draft);
    assert_eq!(record.failure_reason, Some(ReasonCode::PlannerFailed));
}

#[test]
fn slow_bridge_still_sends_the_work_order_on_a_later_tick() {
    let store = MemoryStore::default();
    let ports = FakeRuntime {
        bridge_ready: RefCell::new(false),
        ..FakeRuntime::ready()
    };
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    tick_all(&store, &ports, &t(3));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);
    assert!(ports.sent.borrow().is_empty());

    // 真实环境里 task 行在 send 之前就是 InProgress（C2 的触发条件）
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    tick_all(&store, &ports, &t(4));
    assert_eq!(
        node_status(&store, "o1", "n1"),
        NodeStatus::Dispatching,
        "unsent node must stay in the resend window"
    );

    *ports.bridge_ready.borrow_mut() = true;
    tick_all(&store, &ports, &t(6)); // agent-control 入队
    tick_all(&store, &ports, &t(7)); // 回执 done → send
    tick_all(&store, &ports, &t(7)); // send 回执 → running
    assert_eq!(
        ports.sent.borrow().len(),
        1,
        "prompt must be sent after the bridge is ready"
    );
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Running);
}

#[test]
fn skipping_a_root_node_skips_its_downstream_chain_and_completes() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    skip_node(&store, "o1", "n1", &t(3)).unwrap();
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Skipped);
    assert_eq!(node_status(&store, "o1", "n2"), NodeStatus::Skipped);
    tick_all(&store, &ports, &t(4));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Completed
    );
}

#[test]
fn retrying_a_failed_node_unblocks_its_dependents() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let mut failed = store.get_node("o1", "n1").unwrap().unwrap();
    failed.status = NodeStatus::Failed;
    failed.retryable = true;
    failed.failure_reason = Some(ReasonCode::NodeFailed);
    store.put_node(&failed).unwrap();
    let mut blocked = store.get_node("o1", "n2").unwrap().unwrap();
    blocked.status = NodeStatus::Blocked;
    blocked.failure_reason = Some(ReasonCode::DependencyFailed);
    store.put_node(&blocked).unwrap();
    let mut record = store.get("o1").unwrap().unwrap();
    record.status = OrchestrationStatus::Paused;
    store.put(&record).unwrap();

    retry_node(&store, &ports, "o1", "n1", false, None, &t(3)).unwrap();
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Ready);
    assert_eq!(
        node_status(&store, "o1", "n2"),
        NodeStatus::Pending,
        "dependency-failed blockers must be released by retry"
    );
}

#[test]
fn failed_node_converges_a_live_run_before_releasing_the_lease() {
    let store = MemoryStore::default();
    let ports = FakeRuntime {
        bridge_ready: RefCell::new(false),
        ..FakeRuntime::ready()
    };
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    tick_all(&store, &ports, &t(3));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);
    tick_all(&store, &ports, &t(30)); // 27s > 20s bridge 上限 → fail
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Failed);
    assert!(ports.interrupted.borrow().contains(&"run-1".to_string()));
    assert!(ports.closed.borrow().contains(&"run-1".to_string()));
    assert!(store.get_node("o1", "n1").unwrap().unwrap().lease.is_none());
}

#[test]
fn cancel_still_converges_when_the_run_cannot_be_interrupted() {
    let store = MemoryStore::default();
    let ports = FakeRuntime {
        interrupt_error: RefCell::new(Some("run already gone".to_string())),
        ..FakeRuntime::ready()
    };
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    tick_all(&store, &ports, &t(3));
    cancel(&store, &ports, "o1", &t(4)).unwrap();
    tick_all(&store, &ports, &t(5)); // interrupt 失败：落 note + 记录时间，不上抛
    tick_all(&store, &ports, &t(20)); // 宽限结束 → close
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Cancelled);
    tick_all(&store, &ports, &t(21));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Cancelled
    );
}

/// M1：Planning 的 planner run 不归 tick 收敛，取消时必须在这里关闭。
#[test]
fn cancelling_planning_closes_the_planner_run() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        CreateInput {
            id: "o1".to_string(),
            project_id: "p1".to_string(),
            title: "规划中".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Auto,
            orchestrator_agent_id: Some("ap-orchestrator".to_string()),
            require_approval: true,
            plan: None,
        },
        &t(0),
    )
    .unwrap();
    start_planning(&store, &ports, "o1", None, &t(1)).unwrap();
    tick_all(&store, &ports, &t(2));
    let before = store.get("o1").unwrap().unwrap();
    assert_eq!(before.status, OrchestrationStatus::Planning);
    let run_id = before.planner_run_id.clone().expect("planner run started");

    cancel(&store, &ports, "o1", &t(3)).unwrap();
    assert!(
        ports.closed.borrow().contains(&run_id),
        "planner run 必须被 close"
    );
    let after = store.get("o1").unwrap().unwrap();
    assert_eq!(after.status, OrchestrationStatus::Cancelling);
    assert!(after.planner_command_id.is_none());
    tick_all(&store, &ports, &t(4));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Cancelled
    );
}

/// M6：单节点探测失败只让该节点降级，不丢掉整轮 tick。
#[test]
fn single_node_probe_error_is_node_level_not_a_tick_failure() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&[], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_all(&store, &ports, &t(3));

    *ports.task_status_error.borrow_mut() = Some("ipc broken".to_string());
    tick_all(&store, &ports, &t(4)); // 不再整轮上抛（tick_all 断言 errors 为空）
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Failed);
    let events = store.events("o1", 0, 100).unwrap();
    assert!(
        events.iter().any(|event| event.kind == EventKind::Note
            && event.payload.to_string().contains("ipc broken")),
        "探测错误要落可见 note"
    );
}

/// M16：非法时间源不得静默折成 0 让全部超时判断失效。
#[test]
fn invalid_tick_timestamp_is_fail_visible() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&[], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let report = tick(&store, &ports, "not-rfc3339").unwrap();
    assert!(!report.errors.is_empty());
    assert!(
        report.errors[0].1.contains("status-unknown"),
        "{:?}",
        report.errors
    );
}

#[test]
fn auto_plan_without_approval_approves_and_starts_immediately() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        CreateInput {
            id: "o1".to_string(),
            project_id: "p1".to_string(),
            title: "自动编排".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Auto,
            orchestrator_agent_id: Some("ap-orchestrator".to_string()),
            require_approval: false,
            plan: None,
        },
        &t(0),
    )
    .unwrap();
    start_planning(&store, &ports, "o1", None, &t(1)).unwrap();
    tick_all(&store, &ports, &t(2));

    *ports.assistant_text.borrow_mut() = Some(serde_json::to_string(&golden_plan()).unwrap());
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(3));

    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.status, OrchestrationStatus::Running);
    assert!(
        record.approved(),
        "auto approval must pin the current plan rev"
    );
    assert_eq!(record.approved_plan_rev, Some(record.plan_rev));
    assert!(record.started_at.is_some());
    assert!(record.plan.is_some());
    assert_eq!(store.nodes("o1").unwrap().len(), 2);

    let events = store.events("o1", 0, 100).unwrap();
    assert!(events.iter().any(|event| event.kind == EventKind::Approved));
    assert!(events.iter().any(|event| event.kind == EventKind::Started));
}

#[test]
fn auto_plan_without_approval_falls_back_to_awaiting_approval_on_start_checks() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    *ports.snapshot.borrow_mut() = snapshot(&[("src/lib.rs", "dirty")]);

    create(
        &store,
        &ports,
        CreateInput {
            id: "o1".to_string(),
            project_id: "p1".to_string(),
            title: "自动编排".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Auto,
            orchestrator_agent_id: Some("ap-orchestrator".to_string()),
            require_approval: false,
            plan: None,
        },
        &t(0),
    )
    .unwrap();
    start_planning(&store, &ports, "o1", None, &t(1)).unwrap();
    tick_all(&store, &ports, &t(2));

    *ports.assistant_text.borrow_mut() = Some(serde_json::to_string(&golden_plan()).unwrap());
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(3));

    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(
        record.status,
        OrchestrationStatus::AwaitingApproval,
        "a failed start check must not discard the plan"
    );
    assert!(record.approved());
    assert_eq!(record.failure_reason, Some(ReasonCode::WorkingTreeDirty));
    assert!(record.plan.is_some());
    assert!(record.started_at.is_none());
}

/// 走到 Verifying 的前置拍：create→approve→start→派发→Running→Completed。
fn drive_to_verifying(store: &MemoryStore, ports: &FakeRuntime, plan: Plan) {
    create(
        store,
        ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(store, "o1", &t(1)).unwrap();
    start(store, ports, "o1", &t(2)).unwrap();
    tick_all(store, ports, &t(3));
    tick_all(store, ports, &t(4));
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    tick_all(store, ports, &t(5));
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(store, ports, &t(6));
    assert_eq!(node_status(store, "o1", "n1"), NodeStatus::Verifying);
}

fn command_acceptance_plan() -> Plan {
    let mut plan = single_node_plan(&["src"], 2);
    plan.nodes[0].acceptance = Acceptance::Command {
        command: vec!["pnpm".into(), "run".into(), "test:run".into()],
        cwd: None,
        timeout_sec: None,
    };
    plan
}

#[test]
fn retry_clears_a_still_active_run_before_redispatch() {
    let store = MemoryStore::default();
    let mut ports = FakeRuntime::ready();
    drive_to_verifying(&store, &ports, command_acceptance_plan());

    // 验收失败 → Failed（run 收敛可能失败，旧 run 仍视为存活）
    ports.command_result.exit_code = Some(1);
    tick_all(&store, &ports, &t(7));
    tick_all(&store, &ports, &t(8));
    tick_all(&store, &ports, &t(8));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Failed);
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Paused
    );

    retry_node(&store, &ports, "o1", "n1", false, None, &t(9)).unwrap();
    assert!(
        store
            .get_node("o1", "n1")
            .unwrap()
            .unwrap()
            .run_id
            .is_none(),
        "旧 run 已收敛，重试必须换新 run，不能复用已关闭的 run"
    );

    ports.command_result.exit_code = Some(0);
    resume(&store, "o1", &t(10)).unwrap();
    tick_all(&store, &ports, &t(11));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);
    assert_eq!(ports.runs.borrow().len(), 2, "重试必须启动新 run");
}

#[test]
fn retry_releases_the_whole_blocked_downstream_chain() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let mut plan = single_node_plan(&["src"], 2);
    let mut n2 = plan.nodes[0].clone();
    n2.key = "n2".to_string();
    n2.depends_on = vec!["n1".to_string()];
    n2.write_scope = vec!["src2".to_string()];
    let mut n3 = plan.nodes[0].clone();
    n3.key = "n3".to_string();
    n3.depends_on = vec!["n2".to_string()];
    n3.write_scope = vec!["src3".to_string()];
    plan.nodes.push(n2);
    plan.nodes.push(n3);

    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    for (key, status) in [
        ("n1", NodeStatus::Failed),
        ("n2", NodeStatus::Blocked),
        ("n3", NodeStatus::Blocked),
    ] {
        let mut node = store.get_node("o1", key).unwrap().unwrap();
        node.status = status;
        node.retryable = true;
        node.failure_reason = Some(if key == "n1" {
            ReasonCode::NodeFailed
        } else {
            ReasonCode::DependencyFailed
        });
        store.put_node(&node).unwrap();
    }
    let mut record = store.get("o1").unwrap().unwrap();
    record.status = OrchestrationStatus::Paused;
    store.put(&record).unwrap();

    retry_node(&store, &ports, "o1", "n1", false, None, &t(3)).unwrap();
    assert_eq!(node_status(&store, "o1", "n2"), NodeStatus::Pending);
    assert_eq!(
        node_status(&store, "o1", "n3"),
        NodeStatus::Pending,
        "孙节点也要解除 Blocked，否则 retry 成功后编排仍不收敛"
    );
}

#[test]
fn evidence_port_failure_degrades_per_node_without_freezing_the_tick() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    drive_to_verifying(&store, &ports, command_acceptance_plan());

    *ports.git_status_error.borrow_mut() = Some("working dir vanished".to_string());
    tick_all(&store, &ports, &t(7));
    assert_eq!(
        node_status(&store, "o1", "n1"),
        NodeStatus::Verifying,
        "瞬时端口失败不判死节点，下一 tick 重采"
    );
    let events = store.events("o1", 0, 1000).unwrap();
    assert!(
        events.iter().any(|event| event.kind == EventKind::Note
            && event.node_key.as_deref() == Some("n1")
            && event.payload["reason"] == "evidence-missing"),
        "证据采集失败必须落可见 note"
    );
}

#[test]
fn verifying_times_out_when_evidence_ports_stay_down() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    drive_to_verifying(&store, &ports, command_acceptance_plan());

    *ports.git_status_error.borrow_mut() = Some("working dir vanished".to_string());
    tick_all(&store, &ports, &t(7));
    tick_all(&store, &ports, &tm(12, 0));
    let events = store.events("o1", 0, 1000).unwrap();
    assert!(
        events
            .iter()
            .any(|event| event.kind == EventKind::RetryScheduled),
        "证据端口持续失败必须安排可重试退避，不能永久判死: {events:?}"
    );
    let node = store.get_node("o1", "n1").unwrap().unwrap();
    assert!(node.retryable, "端口故障判可重试，不能永久判死");
    assert_ne!(
        node.failure_reason,
        Some(ReasonCode::EvidenceMissing),
        "退避重试后节点已离开失败态"
    );
}

#[test]
fn budget_exhaustion_converges_live_runs_to_cancelled() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_all(&store, &ports, &t(3));
    tick_all(&store, &ports, &t(4));
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    tick_all(&store, &ports, &t(5));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Running);

    let mut record = store.get("o1").unwrap().unwrap();
    record.budget.max_wall_seconds = 1;
    store.put(&record).unwrap();

    tick_all(&store, &ports, &t(6));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::BudgetExhausted
    );
    assert!(ports.interrupted.borrow().contains(&"run-1".to_string()));

    tick_all(&store, &ports, &t(17));
    assert_eq!(
        node_status(&store, "o1", "n1"),
        NodeStatus::Cancelled,
        "预算耗尽后活跃 run 仍须走完 interrupt→宽限→close"
    );
    assert!(ports.closed.borrow().contains(&"run-1".to_string()));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::BudgetExhausted
    );
}

#[test]
fn pty_probe_failure_does_not_skip_cancelling_convergence() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    drive_to_verifying(&store, &ports, single_node_plan(&["src"], 1));

    *ports.pty_slots_error.borrow_mut() = Some("pty probe down".to_string());
    cancel(&store, &ports, "o1", &t(7)).unwrap();
    let report = tick(&store, &ports, &t(8)).unwrap();
    assert!(!report.errors.is_empty(), "探测失败要显性记录");
    let report = tick(&store, &ports, &t(19)).unwrap();
    assert!(!report.errors.is_empty());
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Cancelled);
    // 节点落定后的下一拍编排才收敛终态（探测仍失败，错误继续显性记录）
    let report = tick(&store, &ports, &t(20)).unwrap();
    assert!(!report.errors.is_empty());
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Cancelled
    );
}

#[test]
fn recovery_with_live_runs_lands_in_pausing_not_paused() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    drive_to_verifying(&store, &ports, single_node_plan(&["src"], 1));
    // 回到 Running：run 存活但桥接离线
    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Running;
    store.put_node(&node).unwrap();
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    *ports.bridge_ready.borrow_mut() = false;

    recover_all(&store, &ports, &t(7)).unwrap();
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Pausing,
        "还有活跃 run 时必须经 Pausing 让 tick 收敛，不能直接 Paused 撒手"
    );

    *ports.bridge_ready.borrow_mut() = true;
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(8));
    tick_all(&store, &ports, &t(9));
    tick_all(&store, &ports, &t(10));
    tick_all(&store, &ports, &t(11));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Succeeded);
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Paused
    );
}

#[test]
fn invalid_planner_json_keeps_the_previous_plan_and_nodes() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        CreateInput {
            id: "o1".to_string(),
            project_id: "p1".to_string(),
            title: "自动编排".to_string(),
            goal: "目标".to_string(),
            mode: PlanMode::Auto,
            orchestrator_agent_id: Some("ap-orchestrator".to_string()),
            require_approval: true,
            plan: Some(single_node_plan(&["src"], 1)),
        },
        &t(0),
    )
    .unwrap();
    start_planning(&store, &ports, "o1", None, &t(1)).unwrap();
    tick_all(&store, &ports, &t(2));

    *ports.assistant_text.borrow_mut() = Some("totally not a plan".to_string());
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(3));

    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.status, OrchestrationStatus::Draft);
    assert!(
        record.plan.is_some(),
        "重规划输出非法 JSON 不得摧毁上一版可用计划"
    );
    assert_eq!(store.nodes("o1").unwrap().len(), 1);
}

#[test]
fn replan_resets_evidence_and_dispatch_markers_for_reused_keys() {
    let store = MemoryStore::default();
    let mut ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", command_acceptance_plan(), PlanMode::Auto),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_all(&store, &ports, &t(3));
    tick_all(&store, &ports, &t(4));
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    tick_all(&store, &ports, &t(5));
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(6));
    ports.command_result.exit_code = Some(1);
    tick_all(&store, &ports, &t(7));
    tick_all(&store, &ports, &t(8));
    tick_all(&store, &ports, &t(8));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Paused
    );
    assert!(!store.evidence("o1").unwrap().is_empty());

    // Paused 重规划：新计划复用节点键 n1
    start_planning(&store, &ports, "o1", None, &t(9)).unwrap();
    tick_all(&store, &ports, &t(10));
    *ports.assistant_text.borrow_mut() =
        Some(serde_json::to_string(&command_acceptance_plan()).unwrap());
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(11));
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::AwaitingApproval
    );
    assert!(
        store.evidence("o1").unwrap().is_empty(),
        "旧 attempt 证据不得污染新计划"
    );
    assert!(
        !store
            .events("o1", 0, 1000)
            .unwrap()
            .iter()
            .any(|event| event.kind == EventKind::Dispatched),
        "旧派发占位必须清除，否则新 attempt 撞幂等闸"
    );

    // 新计划执行：派发占位可重新认领，证据按新 attempt 重采
    ports.command_result.exit_code = Some(0);
    approve(&store, "o1", &t(12)).unwrap();
    start(&store, &ports, "o1", &t(13)).unwrap();
    tick_all(&store, &ports, &t(14));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);
    assert_eq!(
        ports.runs.borrow().len(),
        3,
        "节点 run + planner run + 重试新 run"
    );
    tick_all(&store, &ports, &t(15));
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    tick_all(&store, &ports, &t(16));
    *ports.task_status.borrow_mut() = Some(TaskStatus::Completed);
    tick_all(&store, &ports, &t(17));
    tick_all(&store, &ports, &t(18));
    tick_all(&store, &ports, &t(18));
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Succeeded);
    assert!(!ports.commands.borrow().is_empty(), "验收命令必须真实重跑");
}

#[test]
fn partial_evidence_is_recollected_instead_of_judged_as_missing() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    drive_to_verifying(&store, &ports, command_acceptance_plan());

    // 模拟半套写：diff 已落库、acceptance 写入失败
    store
        .append_evidence(&EvidenceRecord {
            id: "o1:n1:1:diff".to_string(),
            orchestration_id: "o1".to_string(),
            node_key: "n1".to_string(),
            attempt: 1,
            kind: EvidenceKind::Diff,
            payload: serde_json::json!({
                "files": [], "scopeViolations": [], "concurrentWriters": false
            }),
            at: t(6),
        })
        .unwrap();

    tick_all(&store, &ports, &t(7));
    tick_all(&store, &ports, &t(7));
    assert_eq!(
        node_status(&store, "o1", "n1"),
        NodeStatus::Succeeded,
        "半套证据必须重采补齐，不能按 NotRun 判证据缺失"
    );
    assert_eq!(ports.commands.borrow().len(), 1);
}
#[test]
fn injected_clock_drives_tick_without_the_wall_clock() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let clock = FixedClock::new(1_700_000_000_000, "2026-11-28T00:00:00Z");

    let report = tick_with_clock(&store, &ports, &clock).unwrap();
    assert_eq!(report.ticked, 0, "空库不应产生编排 tick");
    assert!(report.errors.is_empty());
}
#[test]
fn recovery_marks_legacy_shared_tree_and_exempts_gate_less_awaiting_input() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();

    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let mut record = store.get("o1").unwrap().unwrap();
    assert!(
        record.base_commit.is_some(),
        "新编排启动时必须钉住 base commit"
    );
    record.base_commit = None;
    record.status = OrchestrationStatus::Paused;
    store.put(&record).unwrap();

    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::AwaitingInput;
    node.attempt = 1;
    node.run_id = Some("run-legacy".to_string());
    node.command_id = Some(1);
    node.worktree_state = None;
    node.wait_reason = None;
    store.put_node(&node).unwrap();

    let report = recover_all(&store, &ports, &t(3)).unwrap();
    assert!(
        report.errors.is_empty(),
        "recovery errors: {:?}",
        report.errors
    );

    let stored = store.get_node("o1", "n1").unwrap().unwrap();
    assert_eq!(
        stored.worktree_state,
        Some(WorktreeState::LegacySharedTree),
        "老编排已开始节点保留共享树语义"
    );
    assert_eq!(
        stored.wait_reason,
        Some(WaitReason::LegacyNoGate),
        "历史 awaiting-input 无 gate 时必须显式豁免"
    );

    let exempt_count = || {
        store
            .events("o1", 0, 200)
            .unwrap()
            .into_iter()
            .filter(|event| event.kind == EventKind::GateLegacyExempt)
            .count()
    };
    assert_eq!(exempt_count(), 1, "豁免事件只发一次");

    recover_all(&store, &ports, &t(4)).unwrap();
    assert_eq!(exempt_count(), 1, "重复恢复不得重复发豁免事件");
}
#[test]
fn tick_due_self_heals_active_orchestrations_without_a_due_row() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    assert!(store.get_due("o1").unwrap().is_none(), "启动时还没有到期行");

    let report = tick_due(&store, &ports, &t(3)).unwrap();
    assert_eq!(report.ticked, 1, "缺失到期行的活跃编排必须自愈");
    assert!(
        store.get_due("o1").unwrap().is_some(),
        "处理完必须重排到期行"
    );

    let report = tick_due(&store, &ports, &t(3)).unwrap();
    assert_eq!(report.ticked, 0, "未到期不得重复处理");
}

#[test]
fn tick_due_drops_due_rows_for_terminal_orchestrations() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    store
        .upsert_due(&crate::orchestration::store::DueRecord::new(
            "o1",
            3_000,
            vec!["heartbeat".to_string()],
            t(3),
        ))
        .unwrap();

    let mut record = store.get("o1").unwrap().unwrap();
    record.status = OrchestrationStatus::Cancelled;
    store.put(&record).unwrap();

    let report = tick_due(&store, &ports, &t(3)).unwrap();
    assert_eq!(report.ticked, 0, "终态编排不进入到期处理");
    assert!(
        store.get_due("o1").unwrap().is_none(),
        "终态编排的到期行必须清理"
    );
}
#[test]
fn command_receipts_make_writes_idempotent_and_detect_conflicts() {
    let store = MemoryStore::default();
    let mut calls = 0;
    let digest = request_digest(&["start", "o1"]);

    let first = with_receipt(&store, Some("c1"), "start", "o1", &digest, &t(1), || {
        calls += 1;
        Ok(serde_json::json!({"status": "running"}))
    })
    .unwrap();
    assert_eq!(first["receipt"]["applied"], true);

    let replay = with_receipt(&store, Some("c1"), "start", "o1", &digest, &t(2), || {
        calls += 1;
        Ok(serde_json::json!({"status": "running"}))
    })
    .unwrap();
    assert_eq!(replay["receipt"]["alreadyApplied"], true);
    assert_eq!(calls, 1, "重放不得重复执行副作用");
    assert_eq!(replay["status"], "running", "必须返回原结果");

    let conflict = with_receipt(
        &store,
        Some("c1"),
        "start",
        "o1",
        &request_digest(&["start", "o2"]),
        &t(3),
        || {
            calls += 1;
            Ok(serde_json::json!({}))
        },
    );
    assert!(conflict.is_err(), "同一 commandId 不同摘要必须显性拒绝");
    assert_eq!(calls, 1);

    let status = command_status(&store, "c1").unwrap();
    assert_eq!(status["status"], "applied");
    assert!(
        command_status(&store, "missing").is_err(),
        "未命中不得返回空成功"
    );
}
#[test]
fn command_wake_signal_bypasses_the_due_schedule() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_due(&store, &ports, &t(3)).unwrap();

    crate::orchestration::wake::reset_for_tests();
    let before = tick_due(&store, &ports, &t(3)).unwrap();
    assert_eq!(before.ticked, 0, "到期前且无唤醒时不得处理");

    let outcome = crate::orchestration::wake::enqueue(crate::orchestration::wake::WakeSignal {
        orchestration_id: Some("o1".to_string()),
        node_key: None,
        source: crate::orchestration::wake::WakeSource::Command,
        dedup_key: "command:start:o1:c1".to_string(),
        at_ms: 3_000,
    });
    assert_eq!(outcome, crate::orchestration::wake::WakeOutcome::Accepted);

    let after = tick_due(&store, &ports, &t(3)).unwrap();
    assert_eq!(after.ticked, 1, "唤醒信号必须绕过到期时间立即处理");
    crate::orchestration::wake::reset_for_tests();
}
#[test]
fn projection_rebuilds_from_the_latest_transition_event() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Pending;
    store.put_node(&node).unwrap();
    store
        .append_transition_event(
            "o1",
            EventKind::NodeRunning,
            Some("n1"),
            Some(1),
            "node_running:n1:1:running",
            serde_json::json!({"attempt": 1, "to": "running"}),
            &t(3),
        )
        .unwrap();

    tick_all(&store, &ports, &t(3));
    let record = store.get("o1").unwrap().unwrap();
    let mut nodes = store.nodes("o1").unwrap();
    rebuild_projection_if_needed(&store, &record, &mut nodes, &t(4)).unwrap();
    assert_eq!(
        nodes.iter().find(|node| node.key == "n1").unwrap().status,
        NodeStatus::Running,
        "事件已记 running 而投影仍是 Pending 时必须重建"
    );
    assert!(
        store
            .events("o1", 0, 200)
            .unwrap()
            .iter()
            .any(|event| event.kind == EventKind::ProjectionRebuilt),
        "重建必须落可见事件"
    );
}

#[test]
fn tick_entrance_rebuilds_a_stale_projection_before_deciding() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Pending;
    node.last_event_seq = None;
    store.put_node(&node).unwrap();
    store
        .append_transition_event(
            "o1",
            EventKind::NodeRunning,
            Some("n1"),
            Some(1),
            "node_running:n1:1:running",
            serde_json::json!({"attempt": 1, "to": "running"}),
            &t(3),
        )
        .unwrap();

    tick_all(&store, &ports, &t(3));
    assert!(
        store
            .events("o1", 0, 200)
            .unwrap()
            .iter()
            .any(|event| event.kind == EventKind::ProjectionRebuilt),
        "tick 入口必须先重建投影再决策"
    );
}

#[test]
fn stale_transition_event_does_not_overwrite_a_newer_projection() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    store
        .append_transition_event(
            "o1",
            EventKind::NodeFailed,
            Some("n1"),
            Some(1),
            "node_failed:n1:1:failed",
            serde_json::json!({"attempt": 1, "to": "failed"}),
            &t(3),
        )
        .unwrap();
    let last_seq = store
        .events("o1", 0, 200)
        .unwrap()
        .last()
        .map(|event| event.seq)
        .expect("transition event exists");

    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Dispatching;
    node.attempt = 2;
    node.last_event_seq = Some(last_seq);
    store.put_node(&node).unwrap();

    let record = store.get("o1").unwrap().unwrap();
    let mut nodes = store.nodes("o1").unwrap();
    rebuild_projection_if_needed(&store, &record, &mut nodes, &t(4)).unwrap();
    assert_eq!(
        nodes[0].status,
        NodeStatus::Dispatching,
        "已应用的新投影不得被旧 attempt 的事件覆盖"
    );
}

#[test]
fn get_reports_wake_degradation_and_recovers() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = golden_plan();
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();

    crate::orchestration::wake::reset_for_tests();
    crate::orchestration::wake::record_drain_error("store unavailable");
    let degraded = get(&store, &ports, "o1").unwrap();
    assert_eq!(degraded["degraded"], true);
    assert_eq!(degraded["degradedReason"], "store unavailable");

    crate::orchestration::wake::record_drain_success();
    let recovered = get(&store, &ports, "o1").unwrap();
    assert_eq!(recovered["degraded"], false);
    assert!(
        recovered["degradedReason"].is_null(),
        "恢复后必须清空降级原因"
    );
    crate::orchestration::wake::reset_for_tests();
}
#[test]
fn budget_consumption_is_attempt_independent() {
    let store = MemoryStore::default();
    let mut ports = FakeRuntime::ready();
    // 让首轮派发穿过 profile 控制回执，落到真实 send；否则 t24 会走
    // resume_dispatch 直连超时，绕过预算判据。
    ports.control_state = CommandState::Done;
    let plan = single_node_plan(&["src"], 3);
    let attempt_sum: u32 = plan.nodes.iter().map(|node| node.max_attempts as u32).sum();
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();

    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(
        record.budget.max_dispatches, 2,
        "默认预算给每个节点留出默认重试额度"
    );
    assert_ne!(
        record.budget.max_dispatches, attempt_sum,
        "派发预算必须与 Σ maxAttempts 解耦"
    );

    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    // 压到节点数下限，专门验证预算闸（可配范围下界合法）。
    let mut tight = store.get("o1").unwrap().unwrap();
    tight.budget.max_dispatches = 1;
    store.put(&tight).unwrap();
    tick_all(&store, &ports, &t(3)); // profile 控制命令入队
    tick_all(&store, &ports, &t(4)); // 回执 done → send
    tick_all(&store, &ports, &t(4)); // send 回执 → running
    assert_eq!(
        store.get("o1").unwrap().unwrap().dispatches_used,
        1,
        "首次派发独立计数 +1"
    );
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Running);
    let events = store.events("o1", 0, 1000).unwrap();
    assert!(
        events
            .iter()
            .any(|event| event.kind == EventKind::BudgetDimension),
        "到限必须落预算维度事件: {events:?}"
    );

    // 首次派发已用尽预算：可重试失败不得获得额外额度。
    *ports.task_status.borrow_mut() = Some(TaskStatus::Interrupted);
    tick_all(&store, &ports, &t(24));
    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(
        record.status,
        OrchestrationStatus::BudgetExhausted,
        "dispatches_used={} limit={}",
        record.dispatches_used,
        record.budget.max_dispatches
    );
    assert_eq!(record.dispatches_used, 1);
    let node = store.get_node("o1", "n1").unwrap().unwrap();
    assert_eq!(node.failure_reason, Some(ReasonCode::BudgetExceeded));
    let dispatched = store
        .events("o1", 0, 1000)
        .unwrap()
        .iter()
        .filter(|event| event.kind == EventKind::Dispatched)
        .count();
    assert_eq!(dispatched, 1, "预算耗尽后不得再派发");
}
#[test]
fn release_blocked_downstream_restores_the_whole_chain() {
    let mut plan = single_node_plan(&["src"], 1);
    let base = plan.nodes[0].clone();
    let mut n2 = base.clone();
    n2.key = "n2".to_string();
    n2.depends_on = vec!["n1".to_string()];
    n2.write_scope = vec!["src2".to_string()];
    let mut n3 = base;
    n3.key = "n3".to_string();
    n3.depends_on = vec!["n2".to_string()];
    n3.write_scope = vec!["src3".to_string()];
    plan.nodes.push(n2);
    plan.nodes.push(n3);

    let mut nodes = super::nodes_from_plan("o1", &plan);
    nodes[0].status = NodeStatus::Succeeded;
    for node in nodes.iter_mut().skip(1) {
        node.status = NodeStatus::Blocked;
        node.failure_reason = Some(ReasonCode::DependencyFailed);
        node.ended_at = Some(t(3));
    }

    let released = super::release_blocked_downstream(&mut nodes, "n1");
    assert_eq!(
        released,
        vec!["n2".to_string(), "n3".to_string()],
        "整条链都要释放，不能只放直接子节点"
    );
    for node in nodes.iter().skip(1) {
        assert_eq!(node.status, NodeStatus::Pending);
        assert!(node.failure_reason.is_none());
        assert!(node.ended_at.is_none());
    }

    // 与上游无依赖关系的 Blocked 节点不得被顺手释放。
    nodes[2].status = NodeStatus::Blocked;
    nodes[2].failure_reason = Some(ReasonCode::DependencyFailed);
    nodes[2].depends_on = vec!["other".to_string()];
    let released = super::release_blocked_downstream(&mut nodes, "n2");
    assert!(
        !released.contains(&"n3".to_string()),
        "不可达的 Blocked 节点不得释放"
    );
    assert_eq!(nodes[2].status, NodeStatus::Blocked);
}
fn mark_node_failed(store: &MemoryStore, attempt: u8, max_attempts: u8) {
    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Failed;
    node.attempt = attempt;
    node.max_attempts = max_attempts;
    node.failure_reason = Some(ReasonCode::TaskTimeout);
    node.retryable = true;
    node.ended_at = Some(t(4));
    store.put_node(&node).unwrap();
    let mut record = store.get("o1").unwrap().unwrap();
    record.status = OrchestrationStatus::Paused;
    store.put(&record).unwrap();
}

#[test]
fn force_retry_grants_exactly_one_overrun_attempt() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    mark_node_failed(&store, 1, 1);

    let error = retry_node(&store, &ports, "o1", "n1", false, None, &t(5)).unwrap_err();
    assert!(error.starts_with("attempts-exhausted:"), "{error}");
    let error = retry_node(
        &store,
        &ports,
        "o1",
        "n1",
        true,
        Some("retry-despite-not-the-reason"),
        &t(5),
    )
    .unwrap_err();
    assert!(error.starts_with("not-retryable:"), "{error}");

    retry_node(
        &store,
        &ports,
        "o1",
        "n1",
        true,
        Some("retry-despite-task-timeout"),
        &t(6),
    )
    .unwrap();
    let node = store.get_node("o1", "n1").unwrap().unwrap();
    assert_eq!(node.attempt_overrun, 1, "force 只授予一次超限");
    assert_eq!(node.status, NodeStatus::Ready);
    assert_eq!(node.max_attempts, 1, "force 不改 maxAttempts");
    let events = store.events("o1", 0, 1000).unwrap();
    assert_eq!(
        events
            .iter()
            .filter(|event| event.kind == EventKind::AttemptsExceededByUser)
            .count(),
        1,
        "授予事件只发一次"
    );

    // 超限 attempt 再失败后不可重复授予。
    mark_node_failed(&store, 2, 1);
    let error = retry_node(
        &store,
        &ports,
        "o1",
        "n1",
        true,
        Some("retry-despite-task-timeout"),
        &t(7),
    )
    .unwrap_err();
    assert!(error.starts_with("force-attempt-failed:"), "{error}");
}

#[test]
fn force_retry_is_rejected_when_dispatch_budget_is_exhausted() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    mark_node_failed(&store, 1, 1);
    let mut record = store.get("o1").unwrap().unwrap();
    record.dispatches_used = record.budget.max_dispatches;
    store.put(&record).unwrap();

    let error = retry_node(
        &store,
        &ports,
        "o1",
        "n1",
        true,
        Some("retry-despite-task-timeout"),
        &t(5),
    )
    .unwrap_err();
    assert!(error.starts_with("budget-exceeded:"), "{error}");
    assert_eq!(
        store.get_node("o1", "n1").unwrap().unwrap().attempt_overrun,
        0,
        "预算拒绝时不得授予超限"
    );
}

#[test]
fn start_rejects_a_project_that_tracks_bedcode() {
    let store = MemoryStore::default();
    let mut ports = FakeRuntime::ready();
    *ports.tracked_paths.borrow_mut() = vec![".bedcode/worktrees/o1/n1/README".to_string()];
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();

    let error = start(&store, &ports, "o1", &t(2)).unwrap_err();
    assert!(error.starts_with("worktree-project-dirty:"), "{error}");
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::AwaitingApproval,
        "拒绝启动不得改变计划状态"
    );

    ports.tracked_paths.borrow_mut().clear();
    start(&store, &ports, "o1", &t(3)).expect("clean project starts");
}

/// 把节点手工置为「已成功」，用于只读节点的上游 base 组装用例。
fn mark_node_succeeded(store: &MemoryStore, key: &str) {
    let mut node = store.get_node("o1", key).unwrap().unwrap();
    node.status = NodeStatus::Succeeded;
    node.attempt = 1;
    node.worktree_state = Some(WorktreeState::Ready);
    node.worktree_path = Some(format!(".bedcode/worktrees/o1/{key}"));
    node.worktree_base = Some("base-commit".to_string());
    store.put_node(&node).unwrap();
}

/// 两个并行 writer + 一个依赖两者的 reviewer。
fn two_upstream_plan() -> Plan {
    let mut plan = golden_plan();
    let mut n3 = plan.nodes[0].clone();
    n3.key = "n3".to_string();
    n3.title = "第三个".to_string();
    n3.prompt = "第三个任务".to_string();
    n3.depends_on.clear();
    n3.write_scope = vec!["apps/news/desktop/src/".to_string()];
    plan.nodes.push(n3);
    plan.nodes[1].depends_on = vec!["n1".to_string(), "n3".to_string()];
    plan
}

#[test]
fn dispatch_creates_a_node_worktree_before_running() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    tick_all(&store, &ports, &t(3));

    let node = store.get_node("o1", "n1").unwrap().unwrap();
    assert_eq!(node.worktree_state, Some(WorktreeState::Ready));
    assert_eq!(
        node.worktree_path.as_deref(),
        Some(".bedcode/worktrees/o1/n1")
    );
    assert_eq!(ports.worktrees.borrow().len(), 1);
    assert!(store
        .events("o1", 0, 100)
        .unwrap()
        .iter()
        .any(|event| event.kind == EventKind::WorktreeCreated));
}

#[test]
fn worktree_create_failure_fails_the_node_without_shared_tree_fallback() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    *ports.worktree_create_error.borrow_mut() = Some("disk full".to_string());
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    tick_all(&store, &ports, &t(3));

    let node = store.get_node("o1", "n1").unwrap().unwrap();
    assert_eq!(node.status, NodeStatus::Failed);
    assert_eq!(node.failure_reason, Some(ReasonCode::WorktreeCreateFailed));
    assert_ne!(
        node.worktree_state,
        Some(WorktreeState::LegacySharedTree),
        "创建失败不得回退共享树"
    );
    assert!(ports.sent.borrow().is_empty());
}

#[test]
fn legacy_shared_tree_node_skips_worktree_creation() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", single_node_plan(&["src"], 1), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();

    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.worktree_state = Some(WorktreeState::LegacySharedTree);
    node.worktree_path = None;
    store.put_node(&node).unwrap();

    tick_all(&store, &ports, &t(3));

    assert!(
        ports.worktrees.borrow().is_empty(),
        "legacy 节点沿用共享树，不得创建 worktree"
    );
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);
}

#[test]
fn readonly_base_uses_upstream_worktree_snapshot() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", golden_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    mark_node_succeeded(&store, "n1");
    ports.source_snapshots.borrow_mut().insert(
        "/repo/.bedcode/worktrees/o1/n1".to_string(),
        "snap-1".to_string(),
    );

    tick_all(&store, &ports, &t(3));

    assert_eq!(node_status(&store, "o1", "n2"), NodeStatus::Dispatching);
    assert_eq!(
        ports.worktree_bases.borrow().last().map(String::as_str),
        Some("snap-1"),
        "reviewer 必须看到上游未提交改动"
    );
}

#[test]
fn multiple_upstreams_with_old_git_fail_explicitly() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", two_upstream_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    mark_node_succeeded(&store, "n1");
    mark_node_succeeded(&store, "n3");
    ports.source_snapshots.borrow_mut().insert(
        "/repo/.bedcode/worktrees/o1/n1".to_string(),
        "snap-1".to_string(),
    );
    *ports.worktree_version.borrow_mut() = Some(GitVersion {
        major: 2,
        minor: 37,
    });

    tick_all(&store, &ports, &t(3));

    let node = store.get_node("o1", "n2").unwrap().unwrap();
    assert_eq!(node.status, NodeStatus::Failed);
    assert_eq!(
        node.failure_reason,
        Some(ReasonCode::WorktreeBaseUnsupported),
        "多上游 + 老 git 必须显性失败，不能静默只读第一个上游"
    );
}

#[test]
fn multiple_upstreams_merge_conflict_fails_explicitly() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", two_upstream_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    mark_node_succeeded(&store, "n1");
    mark_node_succeeded(&store, "n3");
    ports.source_snapshots.borrow_mut().insert(
        "/repo/.bedcode/worktrees/o1/n1".to_string(),
        "snap-1".to_string(),
    );
    ports.source_snapshots.borrow_mut().insert(
        "/repo/.bedcode/worktrees/o1/n3".to_string(),
        "snap-2".to_string(),
    );
    *ports.worktree_merge_error.borrow_mut() = Some("CONFLICT (content): src/a.rs".to_string());

    tick_all(&store, &ports, &t(3));

    let node = store.get_node("o1", "n2").unwrap().unwrap();
    assert_eq!(node.status, NodeStatus::Failed);
    assert_eq!(
        node.failure_reason,
        Some(ReasonCode::UpstreamConflict),
        "合成 base 冲突必须显性失败"
    );
}
/// 两个无依赖的并行 writer。
fn two_parallel_writer_plan() -> Plan {
    let mut plan = single_node_plan(&["src-a"], 1);
    let mut n2 = plan.nodes[0].clone();
    n2.key = "n2".to_string();
    n2.title = "第二路".to_string();
    n2.prompt = "第二路".to_string();
    n2.write_scope = vec!["src-b".to_string()];
    plan.nodes.push(n2);
    plan
}

fn mark_node_ready_with_worktree(store: &MemoryStore, key: &str) {
    let mut node = store.get_node("o1", key).unwrap().unwrap();
    node.status = NodeStatus::Ready;
    node.worktree_state = Some(WorktreeState::Ready);
    node.worktree_path = Some(format!(".bedcode/worktrees/o1/{key}"));
    node.worktree_base = Some("base-commit".to_string());
    store.put_node(&node).unwrap();
}

#[test]
fn worktree_count_limit_waits_instead_of_evicting() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", two_parallel_writer_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    let mut record = store.get("o1").unwrap().unwrap();
    record.worktree_max_count = 1;
    store.put(&record).unwrap();
    mark_node_ready_with_worktree(&store, "n1");

    tick_all(&store, &ports, &t(3));

    let n2 = store.get_node("o1", "n2").unwrap().unwrap();
    assert_eq!(
        n2.wait_reason,
        Some(WaitReason::WorktreeLimit),
        "数量到限必须拒绝新派发，不得驱逐最旧"
    );
    assert_eq!(node_status(&store, "o1", "n1"), NodeStatus::Dispatching);
}

#[test]
fn worktree_disk_limit_waits_before_creating() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", two_parallel_writer_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    let mut record = store.get("o1").unwrap().unwrap();
    record.worktree_max_bytes = 1;
    store.put(&record).unwrap();
    *ports.worktree_bytes.borrow_mut() = Some(100);
    mark_node_ready_with_worktree(&store, "n1");

    tick_all(&store, &ports, &t(3));

    let n2 = store.get_node("o1", "n2").unwrap().unwrap();
    assert_eq!(
        n2.wait_reason,
        Some(WaitReason::WorktreeLimit),
        "磁盘到限必须拒绝新派发"
    );
}

#[test]
fn disk_usage_unavailable_is_reported_once() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    create(
        &store,
        &ports,
        create_input("o1", two_parallel_writer_plan(), PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    mark_node_ready_with_worktree(&store, "n1");

    tick_all(&store, &ports, &t(3));
    tick_all(&store, &ports, &t(4));

    let reports = store
        .events("o1", 0, 200)
        .unwrap()
        .iter()
        .filter(|event| {
            event.payload.get("reason").and_then(Value::as_str) == Some("disk-usage-unavailable")
        })
        .count();
    assert_eq!(reports, 1, "磁盘记账不可用只发一次可见事件");
}

fn gate_questions() -> Value {
    serde_json::json!([{
        "kind": "permission",
        "tool": "Read",
        "prompt": "允许读取文件？",
        "options": [
            {"value": "allow-once", "label": "Allow once"},
            {"value": "deny", "label": "Deny"}
        ],
        "defaultOption": "deny"
    }])
}

/// 推进单节点到 awaiting-input 并返回当前 open gates。
fn drive_to_gate(
    store: &MemoryStore,
    ports: &FakeRuntime,
    write_scope: &[&str],
    policy: Option<&str>,
) -> Vec<crate::orchestration::store::GateRecord> {
    let plan = single_node_plan(write_scope, 2);
    create(
        store,
        ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    if let Some(policy) = policy {
        set_gate_policy(store, "o1", policy, Some("enable-all-auto-approve"), &t(1)).unwrap();
    }
    approve(store, "o1", &t(1)).unwrap();
    start(store, ports, "o1", &t(2)).unwrap();
    tick_all(store, ports, &t(3));
    tick_all(store, ports, &t(4));
    *ports.task_status.borrow_mut() = Some(TaskStatus::InProgress);
    tick_all(store, ports, &t(5));
    assert_eq!(node_status(store, "o1", "n1"), NodeStatus::Running);
    *ports.task_status.borrow_mut() = Some(TaskStatus::Asking);
    *ports.task_questions.borrow_mut() = Some(gate_questions());
    tick_all(store, ports, &t(6));
    tick_all(store, ports, &t(7));
    assert_eq!(node_status(store, "o1", "n1"), NodeStatus::AwaitingInput);
    store.open_gates("o1").unwrap()
}

#[test]
fn awaiting_input_opens_a_gate_and_off_policy_keeps_it_open() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let gates = drive_to_gate(&store, &ports, &[], None);
    assert_eq!(gates.len(), 1);
    assert_eq!(gates[0].kind, "permission");
    assert_eq!(gates[0].status, GateStatus::Open);

    let view = get(&store, &ports, "o1").unwrap();
    assert_eq!(view["gates"][0]["kind"], "permission");
    assert_eq!(view["nodes"][0]["waitReason"], "gate");
    let inbox = inbox(&store, None, 20).unwrap();
    assert_eq!(inbox["gates"].as_array().unwrap().len(), 1);
    assert!(store
        .events("o1", 0, 200)
        .unwrap()
        .iter()
        .any(|event| event.kind == EventKind::GateOpened));
}

#[test]
fn readonly_policy_auto_answers_with_audit_and_unconfirmed_reply() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let gates = drive_to_gate(&store, &ports, &[], Some("readonly"));
    assert!(
        gates.is_empty(),
        "auto-answered gate must leave the open set"
    );

    let audit = store.gate_audit("o1").unwrap();
    assert_eq!(
        audit.len(),
        1,
        "each auto answer writes exactly one audit row"
    );
    assert_eq!(audit[0].policy, "readonly");
    assert_eq!(audit[0].decision, "allow-once");

    let answered = store
        .events("o1", 0, 200)
        .unwrap()
        .into_iter()
        .find(|event| event.kind == EventKind::GateAnswered)
        .expect("gate answered event");
    assert_eq!(answered.payload["policy"], "readonly");
    // 桥接回执 Done 但状态仍 Asking → 显性 pending，不假装送达。
    assert_eq!(answered.payload["replyState"], "pending");
}

#[test]
fn all_policy_requires_the_exact_confirmation_string() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&[], 2);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();

    let error = set_gate_policy(&store, "o1", "all", None, &t(1)).unwrap_err();
    assert!(error.starts_with("gate-policy-confirm-required"), "{error}");
    set_gate_policy(&store, "o1", "all", Some("enable-all-auto-approve"), &t(2)).unwrap();
    let view = get(&store, &ports, "o1").unwrap();
    assert_eq!(view["gatePolicy"]["policy"], "all");
    assert_eq!(
        view["gatePolicy"]["readonlyAllowVersion"],
        crate::orchestration::gate::READONLY_ALLOW_VERSION
    );
}

#[test]
fn expired_gate_pauses_orchestration_and_an_answer_resumes_it() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let gates = drive_to_gate(&store, &ports, &[], None);
    let gate_id = gates[0].id.clone();

    let report = tick_due(&store, &ports, &tm(30, 0)).unwrap();
    assert!(report.errors.is_empty(), "tick errors: {:?}", report.errors);
    let gate = store.get_gate(&gate_id).unwrap().unwrap();
    assert_eq!(gate.status, GateStatus::Expired);
    let record = store.get("o1").unwrap().unwrap();
    assert_eq!(record.status, OrchestrationStatus::Paused);
    assert_eq!(record.failure_reason, Some(ReasonCode::GateTimeout));

    answer_gate(&store, &ports, "o1", &gate_id, "deny", "", &tm(31, 0)).unwrap();
    assert_eq!(
        store.get_gate(&gate_id).unwrap().unwrap().status,
        GateStatus::Answered
    );
    assert_eq!(
        store.get("o1").unwrap().unwrap().status,
        OrchestrationStatus::Running,
        "answering an expired gate auto-resumes the paused orchestration"
    );
}

#[test]
fn cancelling_an_orchestration_cancels_its_gates_without_deleting_rows() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let gates = drive_to_gate(&store, &ports, &[], None);
    let gate_id = gates[0].id.clone();

    cancel(&store, &ports, "o1", &t(8)).unwrap();
    assert!(store.open_gates("o1").unwrap().is_empty());
    assert_eq!(
        store.get_gate(&gate_id).unwrap().unwrap().status,
        GateStatus::Cancelled
    );
    assert!(store
        .events("o1", 0, 200)
        .unwrap()
        .iter()
        .any(|event| event.kind == EventKind::GateCancelled));
}

#[test]
fn fork_budget_is_checked_before_capability_and_fails_visible() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&[], 2);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    let mut record = store.get("o1").unwrap().unwrap();
    record.context_mode = ContextMode::Fork;
    record.fork_sessions_limit = 0;
    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Ready;
    node.depends_on = vec!["n0".into()];
    store.put_node(&node).unwrap();

    super::dispatch_node(&store, &ports, &mut record, &mut node, 1, &t(3)).unwrap();
    assert_eq!(node.status, NodeStatus::Failed);
    assert_eq!(node.failure_reason, Some(ReasonCode::ForkSessionsExhausted));

    let mut node = store.get_node("o1", "n1").unwrap().unwrap();
    node.status = NodeStatus::Ready;
    node.failure_reason = None;
    record.fork_sessions_used = 0;
    record.fork_sessions_limit = 1;
    super::dispatch_node(&store, &ports, &mut record, &mut node, 2, &t(4)).unwrap();
    assert_eq!(node.failure_reason, Some(ReasonCode::ForkUnavailable));
}

#[test]
fn dispatch_persists_session_reference_and_new_session_event() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&[], 2);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_all(&store, &ports, &t(3));

    let node = store.get_node("o1", "n1").unwrap().unwrap();
    assert_eq!(node.session_ref, node.run_id);
    assert!(store
        .events("o1", 0, 200)
        .unwrap()
        .iter()
        .any(|event| event.kind == EventKind::NewSession));
}

#[test]
fn rollup_and_explain_are_read_only_projections() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&[], 2);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();

    let rollup = rollup(&store, None).unwrap();
    let items = rollup["orchestrations"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], "o1");
    assert!(items[0]["counts"]["succeeded"].is_u64());
    assert!(rollup["serverTime"].is_string());

    let explained = explain(&store, "o1", Some("n1")).unwrap();
    assert_eq!(explained["nodes"][0]["nodeKey"], "n1");
    assert_eq!(explained["nodes"][0]["explain"]["statusSource"], "hook");
    let view = get(&store, &ports, "o1").unwrap();
    assert!(view["nodes"][0]["explain"]["capabilities"].is_array());
    assert!(view["nodes"][0]["refs"]["runId"].is_null());
}

#[test]
fn dispatch_acquires_a_lease_and_stale_leases_are_swept() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&["src"], 2);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_all(&store, &ports, &t(3));

    let lease = store.get_lease("o1:n1").unwrap().expect("lease acquired");
    assert_eq!(lease.scopes, vec!["src".to_string()]);
    let mut stale = lease;
    stale.stale_at = 0;
    store.upsert_lease(&stale).unwrap();

    tick_due(&store, &ports, &t(4)).unwrap();
    // 清扫事件必须可见；活跃节点在同一轮 apply 里会以新 heartbeat 重建 lease。
    assert!(store
        .events("o1", 0, 200)
        .unwrap()
        .iter()
        .any(|event| event.kind == EventKind::LeaseReleased));
}

#[test]
fn fake_runtime_records_dispatch_calls() {
    let store = MemoryStore::default();
    let ports = FakeRuntime::ready();
    let plan = single_node_plan(&[], 2);
    create(
        &store,
        &ports,
        create_input("o1", plan, PlanMode::Manual),
        &t(0),
    )
    .unwrap();
    approve(&store, "o1", &t(1)).unwrap();
    start(&store, &ports, "o1", &t(2)).unwrap();
    tick_all(&store, &ports, &t(3));
    tick_all(&store, &ports, &t(4));
    let calls = ports.calls.borrow().clone();
    assert!(calls.iter().any(|call| call == "start_run"));
    assert!(calls.iter().any(|call| call == "create_task_row"));
    assert!(calls.iter().any(|call| call == "send"));
}

#[test]
fn retries_beyond_max_parallel_are_deferred_by_one_heartbeat() {
    assert_eq!(super::deferred_retry_delay(0, 2, 5_000), 5_000);
    assert_eq!(super::deferred_retry_delay(1, 2, 5_000), 5_000);
    assert_eq!(super::deferred_retry_delay(2, 2, 5_000), 10_000);
    assert_eq!(
        super::deferred_retry_delay(0, 0, 5_000),
        5_000,
        "0 并发按 1 处理"
    );
}
