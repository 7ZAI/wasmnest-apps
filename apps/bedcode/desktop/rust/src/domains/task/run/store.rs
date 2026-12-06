//! 执行记录存储：表结构、端口与 native 内存实现
//!
//! `task_run` 是执行结果的唯一权威；`task_history` / `task_queue` /
//! `task_scheduled` 只承载可重放的派生投影。所有 DDL 均按单语句拆分，
//! 适配宿主只允许一次执行一条语句的私有库原语。

use std::cell::RefCell;
use std::collections::{BTreeMap, HashSet};

use super::finalize::{OutputSnapshot, SNAPSHOT_MAX_BYTES, SNAPSHOT_MAX_LINES};
#[cfg(feature = "wasm")]
use super::model::{decode_degrade_kinds, encode_degrade_kinds};
use super::model::{
    DegradeKind, EndReason, HookAuthority, InteractionKind, RunSource, RunState, RunStatus,
    RunSubState, VerdictSource,
};

/// 执行记录表。列语义见模块文档与表结构注释。
pub const TASK_RUN_SCHEMA: &[&str] = &[
    r#"
CREATE TABLE IF NOT EXISTS task_run (
    id                   TEXT PRIMARY KEY,
    session_id           TEXT NOT NULL,
    queue_item_id        TEXT,
    scheduled_job_id     TEXT,
    run_index            INTEGER NOT NULL DEFAULT 1,
    source               TEXT NOT NULL,
    agent                TEXT,
    agent_authority      TEXT NOT NULL DEFAULT 'identity-only',
    state                TEXT NOT NULL,
    sub_state            TEXT,
    end_reason           TEXT,
    verdict_source       TEXT,
    degrade_kinds        TEXT,
    interaction_kind     TEXT,
    dispatch_seq         INTEGER NOT NULL DEFAULT 0,
    observed_watermark_ms INTEGER NOT NULL DEFAULT 0,
    last_effective_at    TEXT,
    first_evidence_at    TEXT,
    produced_at          TEXT,
    started_at           TEXT,
    completed_at         TEXT,
    output_snapshot      TEXT,
    snapshot_truncated   INTEGER NOT NULL DEFAULT 0,
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
)"#,
    "CREATE INDEX IF NOT EXISTS idx_task_run_state ON task_run(state, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_task_run_session ON task_run(session_id, state)",
    "CREATE INDEX IF NOT EXISTS idx_task_run_queue_item ON task_run(queue_item_id)",
    "CREATE INDEX IF NOT EXISTS idx_task_run_scheduled ON task_run(scheduled_job_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_task_run_created ON task_run(created_at)",
];

/// 放行审计表。一次自动放行恰一条，只增不改。
pub const TASK_INTERACTION_AUDIT_SCHEMA: &[&str] = &[
    r#"
CREATE TABLE IF NOT EXISTS task_interaction_audit (
    id               TEXT PRIMARY KEY,
    run_id           TEXT NOT NULL,
    session_id       TEXT NOT NULL,
    interaction_kind TEXT NOT NULL,
    tool_name        TEXT,
    request_digest   TEXT,
    decision         TEXT NOT NULL,
    policy           TEXT NOT NULL,
    observed_at      TEXT NOT NULL
)"#,
    "CREATE INDEX IF NOT EXISTS idx_task_interaction_audit_run ON task_interaction_audit(run_id)",
];

/// 既有表的增量列（幂等补列）。每条只含一条 `ALTER TABLE`。
pub const RUN_DOMAIN_COLUMNS: &[(&str, &str, &str)] = &[
    (
        "task_queue",
        "run_id",
        "ALTER TABLE task_queue ADD COLUMN run_id TEXT",
    ),
    (
        "task_queue",
        "rotation_needed",
        "ALTER TABLE task_queue ADD COLUMN rotation_needed INTEGER NOT NULL DEFAULT 0",
    ),
    (
        "task_scheduled",
        "run_id",
        "ALTER TABLE task_scheduled ADD COLUMN run_id TEXT",
    ),
    (
        "task_scheduled",
        "outcome",
        "ALTER TABLE task_scheduled ADD COLUMN outcome TEXT",
    ),
    (
        "task_history",
        "run_id",
        "ALTER TABLE task_history ADD COLUMN run_id TEXT",
    ),
    (
        "task_history",
        "verdict_source",
        "ALTER TABLE task_history ADD COLUMN verdict_source TEXT",
    ),
    (
        "task_history",
        "degrade_kinds",
        "ALTER TABLE task_history ADD COLUMN degrade_kinds TEXT",
    ),
    (
        "task_history",
        "end_reason",
        "ALTER TABLE task_history ADD COLUMN end_reason TEXT",
    ),
    (
        "task_history",
        "observed_at",
        "ALTER TABLE task_history ADD COLUMN observed_at TEXT",
    ),
    (
        "task_history",
        "output_snapshot",
        "ALTER TABLE task_history ADD COLUMN output_snapshot TEXT",
    ),
    (
        "task_history",
        "snapshot_truncated",
        "ALTER TABLE task_history ADD COLUMN snapshot_truncated INTEGER NOT NULL DEFAULT 0",
    ),
];

/// 新建一条执行记录所需的字段。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewRun {
    pub id: String,
    pub session_id: String,
    pub queue_item_id: Option<String>,
    pub scheduled_job_id: Option<String>,
    pub run_index: i64,
    pub source: RunSource,
    pub agent: Option<String>,
    pub agent_authority: HookAuthority,
    pub state: RunState,
    pub sub_state: Option<RunSubState>,
    pub dispatch_seq: i64,
    pub started_at: Option<String>,
    pub created_at: String,
    /// 旧数据迁移时写入的判定来源；正常派发为 `None`。
    pub verdict_source: Option<VerdictSource>,
    /// 建记录时已有的降级标识；正常派发为空。
    pub degrade_kinds: Vec<DegradeKind>,
}

impl NewRun {
    /// 新建后立即可以落库；运行态必须携带子态。
    pub fn status(&self) -> Result<RunStatus, super::model::StatusError> {
        match self.sub_state {
            Some(sub) => Ok(RunStatus::running(sub)),
            None => RunStatus::terminal(self.state),
        }
    }
}

/// 一条执行记录的完整投影。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunSnapshot {
    pub id: String,
    pub session_id: String,
    pub queue_item_id: Option<String>,
    pub scheduled_job_id: Option<String>,
    pub run_index: i64,
    pub source: RunSource,
    pub agent: Option<String>,
    pub agent_authority: HookAuthority,
    pub status: RunStatus,
    pub end_reason: Option<EndReason>,
    pub verdict_source: Option<VerdictSource>,
    pub degrade_kinds: Vec<DegradeKind>,
    pub interaction_kind: Option<InteractionKind>,
    pub dispatch_seq: i64,
    pub observed_watermark_ms: u64,
    pub last_effective_at: Option<String>,
    pub first_evidence_at: Option<String>,
    pub produced_at: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub output_snapshot: Option<String>,
    pub snapshot_truncated: bool,
    pub created_at: String,
    pub updated_at: String,
}

impl RunSnapshot {
    pub fn is_terminal(&self) -> bool {
        self.status.state().is_terminal()
    }

    pub fn has_degrade(&self, kind: DegradeKind) -> bool {
        self.degrade_kinds.contains(&kind)
    }
}

/// 终态迁移补丁。只有非终态记录会接受它。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunPatch {
    pub state: RunState,
    pub end_reason: EndReason,
    pub verdict_source: VerdictSource,
    pub observed_at_ms: u64,
    pub completed_at: String,
    pub output_snapshot: Option<OutputSnapshot>,
    pub degrade_kinds: Vec<DegradeKind>,
    pub interaction_kind: Option<InteractionKind>,
}

/// 观察器对非终态记录的推进补丁。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ObservationPatch {
    pub sub_state: Option<RunSubState>,
    pub observed_at_ms: u64,
    pub last_effective_at: Option<String>,
    pub first_evidence_at: Option<String>,
    pub produced_at: Option<String>,
    pub degrade_kinds: Vec<DegradeKind>,
}

/// 放行审计条目。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuditEntry {
    pub id: String,
    pub run_id: String,
    pub session_id: String,
    pub interaction_kind: InteractionKind,
    pub tool_name: Option<String>,
    pub request_digest: Option<String>,
    pub decision: String,
    pub policy: String,
    pub observed_at: String,
}

/// 单次查询上限，防止无界读取。
pub const MAX_LIST_LIMIT: usize = 1000;

/// 执行记录存储端口。wasm 实现走插件私有库，native 实现用于测试。
pub trait RunStore {
    fn create(&self, run: &NewRun) -> Result<(), String>;
    fn load(&self, run_id: &str) -> Result<Option<RunSnapshot>, String>;
    fn advance_state(
        &self,
        run_id: &str,
        to: RunState,
        sub: Option<RunSubState>,
        updated_at: &str,
    ) -> Result<bool, String>;
    fn transition(&self, run_id: &str, patch: &RunPatch) -> Result<bool, String>;
    fn update_observation(&self, run_id: &str, patch: &ObservationPatch) -> Result<bool, String>;
    fn list_unfinished(&self, limit: usize) -> Result<Vec<RunSnapshot>, String>;
    fn list_terminal_unprojected(&self, limit: usize) -> Result<Vec<RunSnapshot>, String>;
    fn mark_projected(&self, run_id: &str) -> Result<(), String>;
    fn append_audit(&self, entry: &AuditEntry) -> Result<(), String>;
    fn list_audit(&self, run_id: &str, limit: usize) -> Result<Vec<AuditEntry>, String>;
}

/// 内存实现，供 native 用例注入可控状态。
#[derive(Debug, Default)]
pub struct MemoryRunStore {
    runs: RefCell<BTreeMap<String, RunSnapshot>>,
    projected: RefCell<HashSet<String>>,
    audits: RefCell<Vec<AuditEntry>>,
}

impl MemoryRunStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn len(&self) -> usize {
        self.runs.borrow().len()
    }

    pub fn is_empty(&self) -> bool {
        self.runs.borrow().is_empty()
    }

    /// 测试辅助：跳过派生直接标记为已投影。
    pub fn force_project(&self, run_id: &str) {
        self.projected.borrow_mut().insert(run_id.to_string());
    }
}

fn clamp_limit(limit: usize) -> usize {
    limit.clamp(1, MAX_LIST_LIMIT)
}

fn merge_degrade(current: &[DegradeKind], incoming: &[DegradeKind]) -> Vec<DegradeKind> {
    let mut merged: Vec<DegradeKind> = current.to_vec();
    for kind in incoming {
        if !merged.contains(kind) {
            merged.push(*kind);
        }
    }
    merged.truncate(DegradeKind::MAX_KINDS);
    merged
}

impl RunStore for MemoryRunStore {
    fn create(&self, run: &NewRun) -> Result<(), String> {
        let status = run
            .status()
            .map_err(|error| format!("invalid run status: {error}"))?;
        if run.state == RunState::Running && run.sub_state.is_none() {
            return Err("running run requires a sub state".to_string());
        }
        let snapshot = RunSnapshot {
            id: run.id.clone(),
            session_id: run.session_id.clone(),
            queue_item_id: run.queue_item_id.clone(),
            scheduled_job_id: run.scheduled_job_id.clone(),
            run_index: run.run_index,
            source: run.source,
            agent: run.agent.clone(),
            agent_authority: run.agent_authority,
            status,
            end_reason: None,
            verdict_source: run.verdict_source,
            degrade_kinds: run.degrade_kinds.clone(),
            interaction_kind: None,
            dispatch_seq: run.dispatch_seq,
            observed_watermark_ms: 0,
            last_effective_at: None,
            first_evidence_at: None,
            produced_at: None,
            started_at: run.started_at.clone(),
            completed_at: None,
            output_snapshot: None,
            snapshot_truncated: false,
            created_at: run.created_at.clone(),
            updated_at: run.created_at.clone(),
        };
        self.runs.borrow_mut().insert(run.id.clone(), snapshot);
        Ok(())
    }

    fn load(&self, run_id: &str) -> Result<Option<RunSnapshot>, String> {
        Ok(self.runs.borrow().get(run_id).cloned())
    }

    fn advance_state(
        &self,
        run_id: &str,
        to: RunState,
        sub: Option<RunSubState>,
        updated_at: &str,
    ) -> Result<bool, String> {
        if to.is_terminal() {
            return Ok(false);
        }
        let mut runs = self.runs.borrow_mut();
        let Some(run) = runs.get_mut(run_id) else {
            return Ok(false);
        };
        let current = run.status.state();
        if current.is_terminal() {
            return Ok(false);
        }
        let allowed = matches!(
            (current, to),
            (RunState::Pending, RunState::Dispatching)
                | (RunState::Pending, RunState::Running)
                | (RunState::Dispatching, RunState::Running)
                | (RunState::Running, RunState::Running)
        );
        if !allowed {
            return Ok(false);
        }
        run.status = if to == RunState::Running {
            RunStatus::running(sub.ok_or_else(|| "running state requires a sub state".to_string())?)
        } else {
            RunStatus::terminal(to).map_err(|error| error.to_string())?
        };
        run.updated_at = updated_at.to_string();
        Ok(true)
    }

    fn transition(&self, run_id: &str, patch: &RunPatch) -> Result<bool, String> {
        if !patch.state.is_terminal() {
            return Ok(false);
        }
        let mut runs = self.runs.borrow_mut();
        let Some(run) = runs.get_mut(run_id) else {
            return Ok(false);
        };
        if run.status.state().is_terminal() {
            return Ok(false);
        }
        let status = RunStatus::terminal(patch.state)
            .map_err(|error| format!("invalid terminal: {error}"))?;
        run.status = status;
        run.end_reason = Some(patch.end_reason);
        run.verdict_source = Some(patch.verdict_source);
        run.observed_watermark_ms = run.observed_watermark_ms.max(patch.observed_at_ms);
        run.completed_at = Some(patch.completed_at.clone());
        run.updated_at = patch.completed_at.clone();
        if let Some(snapshot) = &patch.output_snapshot {
            let bounded = snapshot.bound();
            run.output_snapshot = Some(bounded.text);
            run.snapshot_truncated = bounded.truncated;
        }
        run.degrade_kinds = merge_degrade(&run.degrade_kinds, &patch.degrade_kinds);
        if patch.interaction_kind.is_some() {
            run.interaction_kind = patch.interaction_kind;
        }
        drop(runs);
        self.projected.borrow_mut().remove(run_id);
        Ok(true)
    }

    fn update_observation(&self, run_id: &str, patch: &ObservationPatch) -> Result<bool, String> {
        let mut runs = self.runs.borrow_mut();
        let Some(run) = runs.get_mut(run_id) else {
            return Ok(false);
        };
        if run.status.state().is_terminal() {
            return Ok(false);
        }
        let mut changed = false;
        if let Some(sub) = patch.sub_state {
            run.status = RunStatus::running(sub);
            changed = true;
        }
        if patch.observed_at_ms > run.observed_watermark_ms {
            run.observed_watermark_ms = patch.observed_at_ms;
            changed = true;
        }
        if run.first_evidence_at.is_none() {
            if let Some(at) = &patch.first_evidence_at {
                run.first_evidence_at = Some(at.clone());
                changed = true;
            }
        }
        if let Some(at) = &patch.last_effective_at {
            if run.last_effective_at.as_deref() != Some(at.as_str()) {
                run.last_effective_at = Some(at.clone());
                changed = true;
            }
        }
        if let Some(at) = &patch.produced_at {
            if run.produced_at.as_deref() != Some(at.as_str()) {
                run.produced_at = Some(at.clone());
                changed = true;
            }
        }
        let merged = merge_degrade(&run.degrade_kinds, &patch.degrade_kinds);
        if merged != run.degrade_kinds {
            run.degrade_kinds = merged;
            changed = true;
        }
        if changed {
            run.updated_at = patch
                .last_effective_at
                .clone()
                .or_else(|| run.last_effective_at.clone())
                .unwrap_or_else(|| run.updated_at.clone());
        }
        Ok(changed)
    }

    fn list_unfinished(&self, limit: usize) -> Result<Vec<RunSnapshot>, String> {
        let mut rows: Vec<RunSnapshot> = self
            .runs
            .borrow()
            .values()
            .filter(|run| !run.is_terminal())
            .cloned()
            .collect();
        rows.sort_by(|left, right| {
            left.created_at
                .cmp(&right.created_at)
                .then_with(|| left.id.cmp(&right.id))
        });
        rows.truncate(clamp_limit(limit));
        Ok(rows)
    }

    fn list_terminal_unprojected(&self, limit: usize) -> Result<Vec<RunSnapshot>, String> {
        let projected = self.projected.borrow();
        let mut rows: Vec<RunSnapshot> = self
            .runs
            .borrow()
            .values()
            .filter(|run| run.is_terminal() && !projected.contains(&run.id))
            .cloned()
            .collect();
        rows.sort_by(|left, right| {
            left.completed_at
                .cmp(&right.completed_at)
                .then_with(|| left.id.cmp(&right.id))
        });
        rows.truncate(clamp_limit(limit));
        Ok(rows)
    }

    fn mark_projected(&self, run_id: &str) -> Result<(), String> {
        self.projected.borrow_mut().insert(run_id.to_string());
        Ok(())
    }

    fn append_audit(&self, entry: &AuditEntry) -> Result<(), String> {
        let mut audits = self.audits.borrow_mut();
        if audits.iter().any(|existing| existing.id == entry.id) {
            return Ok(());
        }
        audits.push(entry.clone());
        Ok(())
    }

    fn list_audit(&self, run_id: &str, limit: usize) -> Result<Vec<AuditEntry>, String> {
        let mut rows: Vec<AuditEntry> = self
            .audits
            .borrow()
            .iter()
            .filter(|entry| entry.run_id == run_id)
            .cloned()
            .collect();
        rows.sort_by(|left, right| left.observed_at.cmp(&right.observed_at));
        rows.truncate(clamp_limit(limit));
        Ok(rows)
    }
}

/// 把快照按行数与字节数上限截断；两者先到者生效。
pub fn bound_snapshot(text: &str, already_truncated: bool) -> OutputSnapshot {
    let mut lines: Vec<&str> = text.lines().collect();
    let mut truncated = already_truncated;
    if lines.len() > SNAPSHOT_MAX_LINES {
        lines.truncate(SNAPSHOT_MAX_LINES);
        truncated = true;
    }
    let mut joined = lines.join("\n");
    if joined.len() > SNAPSHOT_MAX_BYTES {
        let mut cut = SNAPSHOT_MAX_BYTES;
        while cut > 0 && !joined.is_char_boundary(cut) {
            cut -= 1;
        }
        joined.truncate(cut);
        truncated = true;
    }
    OutputSnapshot {
        text: joined,
        truncated,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_run() -> NewRun {
        NewRun {
            id: "run-0000000000000001".to_string(),
            session_id: "session-1".to_string(),
            queue_item_id: Some("queue-1".to_string()),
            scheduled_job_id: None,
            run_index: 3,
            source: RunSource::Queue,
            agent: Some("claude".to_string()),
            agent_authority: HookAuthority::Authoritative,
            state: RunState::Running,
            sub_state: Some(RunSubState::Working),
            dispatch_seq: 7,
            started_at: Some("2026-11-23T00:00:00.000Z".to_string()),
            created_at: "2026-11-23T00:00:00.000Z".to_string(),
            verdict_source: None,
            degrade_kinds: Vec::new(),
        }
    }

    #[test]
    fn create_and_load_round_trip_keeps_dispatch_fields() {
        let store = MemoryRunStore::new();
        store.create(&sample_run()).expect("create");
        let loaded = store
            .load("run-0000000000000001")
            .expect("load")
            .expect("row");
        assert_eq!(loaded.run_index, 3);
        assert_eq!(loaded.dispatch_seq, 7);
        assert_eq!(loaded.status.state(), RunState::Running);
        assert_eq!(loaded.status.sub(), Some(RunSubState::Working));
    }

    #[test]
    fn transition_rejects_terminal_rows_and_returns_false() {
        let store = MemoryRunStore::new();
        store.create(&sample_run()).expect("create");
        let patch = RunPatch {
            state: RunState::Completed,
            end_reason: EndReason::CompletedNormally,
            verdict_source: VerdictSource::Signal,
            observed_at_ms: 10,
            completed_at: "2026-11-23T00:01:00.000Z".to_string(),
            output_snapshot: None,
            degrade_kinds: Vec::new(),
            interaction_kind: None,
        };
        assert!(store
            .transition("run-0000000000000001", &patch)
            .expect("first"));
        assert!(!store
            .transition("run-0000000000000001", &patch)
            .expect("second"));
        assert!(!store
            .transition("run-0000000000000001", &patch)
            .expect("third"));
    }

    #[test]
    fn unfinished_and_unprojected_lists_respect_bounds() {
        let store = MemoryRunStore::new();
        store.create(&sample_run()).expect("create");
        assert_eq!(store.list_unfinished(10).expect("list").len(), 1);
        assert_eq!(store.list_terminal_unprojected(10).expect("list").len(), 0);
        assert_eq!(store.list_unfinished(0).expect("list").len(), 1);
    }

    #[test]
    fn snapshot_bound_truncates_by_lines_and_bytes() {
        let many_lines = (0..(SNAPSHOT_MAX_LINES + 5))
            .map(|index| format!("line {index}"))
            .collect::<Vec<_>>()
            .join("\n");
        let bounded = bound_snapshot(&many_lines, false);
        assert!(bounded.truncated);
        assert!(bounded.text.lines().count() <= SNAPSHOT_MAX_LINES);

        let huge = "x".repeat(SNAPSHOT_MAX_BYTES + 100);
        let bounded = bound_snapshot(&huge, false);
        assert!(bounded.truncated);
        assert!(bounded.text.len() <= SNAPSHOT_MAX_BYTES);
    }

    #[test]
    fn audit_is_idempotent_by_id_and_filtered_by_run() {
        let store = MemoryRunStore::new();
        let entry = AuditEntry {
            id: "aud-0000000000000001".to_string(),
            run_id: "run-1".to_string(),
            session_id: "session-1".to_string(),
            interaction_kind: InteractionKind::Permission,
            tool_name: Some("Bash".to_string()),
            request_digest: Some("Bash(keys=command;len=12)".to_string()),
            decision: "allow".to_string(),
            policy: "session_auto_approve".to_string(),
            observed_at: "2026-11-23T00:00:00.000Z".to_string(),
        };
        store.append_audit(&entry).expect("append");
        store.append_audit(&entry).expect("append twice");
        assert_eq!(store.list_audit("run-1", 10).expect("list").len(), 1);
        assert_eq!(store.list_audit("run-2", 10).expect("list").len(), 0);
    }
}
// ==================== wasm 实现（插件私有库） ====================

/// 插件私有库实现。每次查询都带 `WHERE`，终态写入只走条件更新。
#[cfg(feature = "wasm")]
#[derive(Debug, Clone, Copy)]
pub struct HostRunStore {
    host: wasmnest_plugin_api::wasm_host::WasmHost,
}

#[cfg(feature = "wasm")]
impl HostRunStore {
    pub fn new(host: wasmnest_plugin_api::wasm_host::WasmHost) -> Self {
        Self { host }
    }
}

#[cfg(feature = "wasm")]
const RUN_COLUMNS: &str = "id, session_id, queue_item_id, scheduled_job_id, run_index, source, \
     agent, agent_authority, state, sub_state, end_reason, verdict_source, degrade_kinds, \
     interaction_kind, dispatch_seq, observed_watermark_ms, last_effective_at, first_evidence_at, \
     produced_at, started_at, completed_at, output_snapshot, snapshot_truncated, created_at, updated_at";

#[cfg(feature = "wasm")]
fn text_field(row: &serde_json::Value, key: &str) -> Option<String> {
    row.get(key)
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

#[cfg(feature = "wasm")]
fn int_field(row: &serde_json::Value, key: &str) -> i64 {
    row.get(key).and_then(|value| value.as_i64()).unwrap_or(0)
}

#[cfg(feature = "wasm")]
fn parse_run_row(row: &serde_json::Value) -> Result<RunSnapshot, String> {
    let state = text_field(row, "state").ok_or_else(|| "task_run row missing state".to_string())?;
    let sub_state = text_field(row, "sub_state");
    let status = RunStatus::from_columns(&state, sub_state.as_deref())
        .map_err(|error| format!("invalid task_run status: {error}"))?;
    let source = text_field(row, "source")
        .ok_or_else(|| "task_run row missing source".to_string())
        .and_then(|value| RunSource::from_wire(&value).map_err(|error| error.to_string()))?;
    let agent_authority = text_field(row, "agent_authority")
        .map(|value| HookAuthority::from_wire(&value).map_err(|error| error.to_string()))
        .transpose()?
        .unwrap_or(HookAuthority::IdentityOnly);
    let end_reason = text_field(row, "end_reason")
        .map(|value| EndReason::from_wire(&value).map_err(|error| error.to_string()))
        .transpose()?;
    let verdict_source = text_field(row, "verdict_source")
        .map(|value| VerdictSource::from_wire(&value).map_err(|error| error.to_string()))
        .transpose()?;
    let degrade_kinds = decode_degrade_kinds(text_field(row, "degrade_kinds").as_deref())
        .map_err(|error| error.to_string())?;
    let interaction_kind = text_field(row, "interaction_kind")
        .map(|value| InteractionKind::from_wire(&value).map_err(|error| error.to_string()))
        .transpose()?;
    Ok(RunSnapshot {
        id: text_field(row, "id").ok_or_else(|| "task_run row missing id".to_string())?,
        session_id: text_field(row, "session_id")
            .ok_or_else(|| "task_run row missing session_id".to_string())?,
        queue_item_id: text_field(row, "queue_item_id"),
        scheduled_job_id: text_field(row, "scheduled_job_id"),
        run_index: int_field(row, "run_index"),
        source,
        agent: text_field(row, "agent"),
        agent_authority,
        status,
        end_reason,
        verdict_source,
        degrade_kinds,
        interaction_kind,
        dispatch_seq: int_field(row, "dispatch_seq"),
        observed_watermark_ms: int_field(row, "observed_watermark_ms").max(0) as u64,
        last_effective_at: text_field(row, "last_effective_at"),
        first_evidence_at: text_field(row, "first_evidence_at"),
        produced_at: text_field(row, "produced_at"),
        started_at: text_field(row, "started_at"),
        completed_at: text_field(row, "completed_at"),
        output_snapshot: text_field(row, "output_snapshot"),
        snapshot_truncated: int_field(row, "snapshot_truncated") != 0,
        created_at: text_field(row, "created_at").unwrap_or_default(),
        updated_at: text_field(row, "updated_at").unwrap_or_default(),
    })
}

#[cfg(feature = "wasm")]
fn query_one(
    host: &wasmnest_plugin_api::wasm_host::WasmHost,
    sql: &str,
    params: &[serde_json::Value],
) -> Result<Option<serde_json::Value>, String> {
    use wasmnest_plugin_api::host::HostPluginDatabase;
    host.plugin_db_query_params(sql, params)
        .map_err(|error| error.message)
        .map(|rows| rows.and_then(|value| value.as_array().and_then(|rows| rows.first().cloned())))
}

#[cfg(feature = "wasm")]
fn query_many(
    host: &wasmnest_plugin_api::wasm_host::WasmHost,
    sql: &str,
    params: &[serde_json::Value],
) -> Result<Vec<serde_json::Value>, String> {
    use wasmnest_plugin_api::host::HostPluginDatabase;
    host.plugin_db_query_params(sql, params)
        .map_err(|error| error.message)
        .map(|rows| {
            rows.and_then(|value| value.as_array().cloned())
                .unwrap_or_default()
        })
}

#[cfg(feature = "wasm")]
impl RunStore for HostRunStore {
    fn create(&self, run: &NewRun) -> Result<(), String> {
        use wasmnest_plugin_api::host::HostPluginDatabase;
        use wasmnest_plugin_api::sql_params;
        let status = run
            .status()
            .map_err(|error| format!("invalid run status: {error}"))?;
        let state = status.state().as_wire();
        let sub_state = status.sub().map(|sub| sub.as_wire());
        self.host
            .plugin_db_execute_params(
                "INSERT INTO task_run (id, session_id, queue_item_id, scheduled_job_id, run_index, \
                 source, agent, agent_authority, state, sub_state, dispatch_seq, started_at, \
                 created_at, updated_at, observed_watermark_ms, snapshot_truncated, \
                 verdict_source, degrade_kinds) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, 0, 0, ?14, ?15)",
                &sql_params![
                    run.id,
                    run.session_id,
                    run.queue_item_id,
                    run.scheduled_job_id,
                    run.run_index,
                    run.source.as_wire(),
                    run.agent,
                    run.agent_authority.as_wire(),
                    state,
                    sub_state,
                    run.dispatch_seq,
                    run.started_at,
                    run.created_at,
                    run.verdict_source.map(|source| source.as_wire()),
                    encode_degrade_kinds(&run.degrade_kinds)
                ],
            )
            .map_err(|error| error.message)?;
        Ok(())
    }

    fn load(&self, run_id: &str) -> Result<Option<RunSnapshot>, String> {
        use wasmnest_plugin_api::sql_params;
        let sql = format!("SELECT {RUN_COLUMNS} FROM task_run WHERE id = ?1");
        query_one(&self.host, &sql, &sql_params![run_id])?
            .map(|row| parse_run_row(&row))
            .transpose()
    }

    fn advance_state(
        &self,
        run_id: &str,
        to: RunState,
        sub: Option<RunSubState>,
        updated_at: &str,
    ) -> Result<bool, String> {
        use wasmnest_plugin_api::host::HostPluginDatabase;
        use wasmnest_plugin_api::sql_params;
        if to.is_terminal() {
            return Ok(false);
        }
        let Some(current) = self.load(run_id)? else {
            return Ok(false);
        };
        let from = current.status.state();
        if from.is_terminal() {
            return Ok(false);
        }
        let allowed = matches!(
            (from, to),
            (RunState::Pending, RunState::Dispatching)
                | (RunState::Pending, RunState::Running)
                | (RunState::Dispatching, RunState::Running)
                | (RunState::Running, RunState::Running)
        );
        if !allowed {
            return Ok(false);
        }
        let status = if to == RunState::Running {
            RunStatus::running(sub.ok_or_else(|| "running state requires a sub state".to_string())?)
        } else {
            RunStatus::terminal(to).map_err(|error| error.to_string())?
        };
        let affected = self
            .host
            .plugin_db_execute_params(
                "UPDATE task_run SET state = ?1, sub_state = ?2, updated_at = ?3 \
                 WHERE id = ?4 AND state IN ('pending', 'dispatching', 'running')",
                &sql_params![
                    status.state().as_wire(),
                    status.sub().map(|value| value.as_wire()),
                    updated_at,
                    run_id
                ],
            )
            .map_err(|error| error.message)?;
        Ok(affected > 0)
    }

    fn transition(&self, run_id: &str, patch: &RunPatch) -> Result<bool, String> {
        use wasmnest_plugin_api::host::HostPluginDatabase;
        use wasmnest_plugin_api::sql_params;
        if !patch.state.is_terminal() {
            return Ok(false);
        }
        let Some(current) = self.load(run_id)? else {
            return Ok(false);
        };
        if current.is_terminal() {
            return Ok(false);
        }
        let status = RunStatus::terminal(patch.state)
            .map_err(|error| format!("invalid terminal state: {error}"))?;
        let degrade =
            encode_degrade_kinds(&merge_degrade(&current.degrade_kinds, &patch.degrade_kinds));
        let (snapshot_text, snapshot_truncated) = match &patch.output_snapshot {
            Some(snapshot) => {
                let bounded = snapshot.bound();
                (Some(bounded.text), bounded.truncated)
            }
            None => (None, false),
        };
        let affected = self
            .host
            .plugin_db_execute_params(
                "UPDATE task_run SET state = ?1, sub_state = NULL, end_reason = ?2, \
                 verdict_source = ?3, observed_watermark_ms = MAX(observed_watermark_ms, ?4), \
                 completed_at = ?5, updated_at = ?5, output_snapshot = ?6, \
                 snapshot_truncated = ?7, degrade_kinds = ?8, interaction_kind = COALESCE(?9, interaction_kind) \
                 WHERE id = ?10 AND state IN ('pending', 'dispatching', 'running')",
                &sql_params![
                    status.state().as_wire(),
                    patch.end_reason.as_wire(),
                    patch.verdict_source.as_wire(),
                    patch.observed_at_ms as i64,
                    patch.completed_at,
                    snapshot_text,
                    snapshot_truncated as i64,
                    degrade,
                    patch.interaction_kind.map(|kind| kind.as_wire()),
                    run_id
                ],
            )
            .map_err(|error| error.message)?;
        Ok(affected > 0)
    }

    fn update_observation(&self, run_id: &str, patch: &ObservationPatch) -> Result<bool, String> {
        use wasmnest_plugin_api::host::HostPluginDatabase;
        use wasmnest_plugin_api::sql_params;
        let Some(current) = self.load(run_id)? else {
            return Ok(false);
        };
        if current.is_terminal() {
            return Ok(false);
        }
        let sub_state = match (current.status.state(), patch.sub_state) {
            (RunState::Running, Some(sub)) => Some(sub.as_wire()),
            _ => current.status.sub().map(|sub| sub.as_wire()),
        };
        let degrade =
            encode_degrade_kinds(&merge_degrade(&current.degrade_kinds, &patch.degrade_kinds));
        let first_evidence = current
            .first_evidence_at
            .as_deref()
            .or(patch.first_evidence_at.as_deref());
        let last_effective = patch
            .last_effective_at
            .as_deref()
            .or(current.last_effective_at.as_deref());
        let waterline = current.observed_watermark_ms.max(patch.observed_at_ms);
        let affected = self
            .host
            .plugin_db_execute_params(
                "UPDATE task_run SET sub_state = ?1, observed_watermark_ms = ?2, \
                 first_evidence_at = COALESCE(first_evidence_at, ?3), \
                 last_effective_at = COALESCE(?4, last_effective_at), \
                 produced_at = COALESCE(?5, produced_at), \
                 degrade_kinds = ?6, updated_at = COALESCE(?4, updated_at) \
                 WHERE id = ?7 AND state IN ('pending', 'dispatching', 'running')",
                &sql_params![
                    sub_state,
                    waterline as i64,
                    first_evidence,
                    last_effective,
                    patch.produced_at,
                    degrade,
                    run_id
                ],
            )
            .map_err(|error| error.message)?;
        Ok(affected > 0)
    }

    fn list_unfinished(&self, limit: usize) -> Result<Vec<RunSnapshot>, String> {
        use wasmnest_plugin_api::sql_params;
        let sql = format!(
            "SELECT {RUN_COLUMNS} FROM task_run \
             WHERE state IN ('pending', 'dispatching', 'running') \
             ORDER BY created_at ASC, id ASC LIMIT ?1"
        );
        query_many(&self.host, &sql, &sql_params![clamp_limit(limit) as i64])?
            .iter()
            .map(parse_run_row)
            .collect()
    }

    fn list_terminal_unprojected(&self, limit: usize) -> Result<Vec<RunSnapshot>, String> {
        use wasmnest_plugin_api::sql_params;
        let sql = format!(
            "SELECT {RUN_COLUMNS} FROM task_run \
             WHERE state IN ('completed', 'failed', 'interrupted', 'skipped', 'cancelled') \
               AND updated_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour') \
             ORDER BY updated_at ASC, id ASC LIMIT ?1"
        );
        query_many(&self.host, &sql, &sql_params![clamp_limit(limit) as i64])?
            .iter()
            .map(parse_run_row)
            .collect()
    }

    fn mark_projected(&self, _run_id: &str) -> Result<(), String> {
        Ok(())
    }

    fn append_audit(&self, entry: &AuditEntry) -> Result<(), String> {
        use wasmnest_plugin_api::host::HostPluginDatabase;
        use wasmnest_plugin_api::sql_params;
        self.host
            .plugin_db_execute_params(
                "INSERT OR IGNORE INTO task_interaction_audit \
                 (id, run_id, session_id, interaction_kind, tool_name, request_digest, decision, policy, observed_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                &sql_params![
                    entry.id,
                    entry.run_id,
                    entry.session_id,
                    entry.interaction_kind.as_wire(),
                    entry.tool_name,
                    entry.request_digest,
                    entry.decision,
                    entry.policy,
                    entry.observed_at
                ],
            )
            .map_err(|error| error.message)?;
        Ok(())
    }

    fn list_audit(&self, run_id: &str, limit: usize) -> Result<Vec<AuditEntry>, String> {
        use wasmnest_plugin_api::sql_params;
        let rows = query_many(
            &self.host,
            "SELECT id, run_id, session_id, interaction_kind, tool_name, request_digest, decision, policy, observed_at \
             FROM task_interaction_audit WHERE run_id = ?1 ORDER BY observed_at ASC LIMIT ?2",
            &sql_params![run_id, clamp_limit(limit) as i64],
        )?;
        rows.iter()
            .map(|row| {
                let interaction_kind = text_field(row, "interaction_kind")
                    .ok_or_else(|| "audit row missing interaction_kind".to_string())?;
                Ok(AuditEntry {
                    id: text_field(row, "id").ok_or_else(|| "audit row missing id".to_string())?,
                    run_id: text_field(row, "run_id")
                        .ok_or_else(|| "audit row missing run_id".to_string())?,
                    session_id: text_field(row, "session_id")
                        .ok_or_else(|| "audit row missing session_id".to_string())?,
                    interaction_kind: InteractionKind::from_wire(&interaction_kind)
                        .map_err(|error| error.to_string())?,
                    tool_name: text_field(row, "tool_name"),
                    request_digest: text_field(row, "request_digest"),
                    decision: text_field(row, "decision").unwrap_or_default(),
                    policy: text_field(row, "policy").unwrap_or_default(),
                    observed_at: text_field(row, "observed_at").unwrap_or_default(),
                })
            })
            .collect()
    }
}
