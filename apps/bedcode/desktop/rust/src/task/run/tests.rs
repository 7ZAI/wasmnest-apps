//! 执行监控子域的契约与结构用例

use super::finalize::{MAX_DIGEST_BYTES, SNAPSHOT_MAX_BYTES, SNAPSHOT_MAX_LINES};
use super::model::{
    decode_degrade_kinds, encode_degrade_kinds, EndReason, ReasonBucket, RunState, RunStatus,
    RunSubState, VerdictSource, WireParseError,
};
use super::store::{MemoryRunStore, RunPatch, RunStore, RUN_DOMAIN_COLUMNS, TASK_RUN_SCHEMA};

/// R-60 的 13 类业务分类（不含三个扩展变体）。
const R60_THIRTEEN: [EndReason; 13] = [
    EndReason::CompletedNormally,
    EndReason::AgentReportedFailure,
    EndReason::ExitCodeNonZero,
    EndReason::Signalled,
    EndReason::UserTerminated,
    EndReason::SessionRemoved,
    EndReason::SessionGone,
    EndReason::AgentNeverStarted,
    EndReason::AdapterBlocked,
    EndReason::TerminalUnobservable,
    EndReason::WatchTimeout,
    EndReason::DispatchFailed,
    EndReason::PrecheckSkipped,
];

#[test]
fn end_reason_mapping_table_is_complete_and_closed() {
    struct Row {
        reason: EndReason,
        wire: &'static str,
        state: RunState,
        bucket: ReasonBucket,
        key: &'static str,
    }
    let rows = [
        (
            EndReason::CompletedNormally,
            "completed_normally",
            RunState::Completed,
            ReasonBucket::Completed,
            "task.endReason.completedNormally",
        ),
        (
            EndReason::AgentReportedFailure,
            "agent_reported_failure",
            RunState::Failed,
            ReasonBucket::Failed,
            "task.endReason.agentReportedFailure",
        ),
        (
            EndReason::ExitCodeNonZero,
            "exit_code_non_zero",
            RunState::Failed,
            ReasonBucket::Failed,
            "task.endReason.exitCodeNonZero",
        ),
        (
            EndReason::Signalled,
            "signalled",
            RunState::Interrupted,
            ReasonBucket::Interrupted,
            "task.endReason.signalled",
        ),
        (
            EndReason::UserTerminated,
            "user_terminated",
            RunState::Interrupted,
            ReasonBucket::Interrupted,
            "task.endReason.userTerminated",
        ),
        (
            EndReason::SessionRemoved,
            "session_removed",
            RunState::Interrupted,
            ReasonBucket::Interrupted,
            "task.endReason.sessionRemoved",
        ),
        (
            EndReason::SessionGone,
            "session_gone",
            RunState::Interrupted,
            ReasonBucket::Interrupted,
            "task.endReason.sessionGone",
        ),
        (
            EndReason::AgentNeverStarted,
            "agent_never_started",
            RunState::Failed,
            ReasonBucket::Failed,
            "task.endReason.agentNeverStarted",
        ),
        (
            EndReason::AdapterBlocked,
            "adapter_blocked",
            RunState::Skipped,
            ReasonBucket::Skipped,
            "task.endReason.adapterBlocked",
        ),
        (
            EndReason::TerminalUnobservable,
            "terminal_unobservable",
            RunState::Interrupted,
            ReasonBucket::Interrupted,
            "task.endReason.terminalUnobservable",
        ),
        (
            EndReason::WatchTimeout,
            "watch_timeout",
            RunState::Interrupted,
            ReasonBucket::Interrupted,
            "task.endReason.watchTimeout",
        ),
        (
            EndReason::DispatchFailed,
            "dispatch_failed",
            RunState::Failed,
            ReasonBucket::Failed,
            "task.endReason.dispatchFailed",
        ),
        (
            EndReason::PrecheckSkipped,
            "precheck_skipped",
            RunState::Skipped,
            ReasonBucket::Skipped,
            "task.endReason.precheckSkipped",
        ),
        (
            EndReason::AgentBlocked,
            "agent_blocked",
            RunState::Failed,
            ReasonBucket::Failed,
            "task.endReason.agentBlocked",
        ),
        (
            EndReason::UserCancelled,
            "user_cancelled",
            RunState::Cancelled,
            ReasonBucket::Cancelled,
            "task.endReason.userCancelled",
        ),
        (
            EndReason::LegacyUnknown,
            "legacy_unknown",
            RunState::Interrupted,
            ReasonBucket::Interrupted,
            "task.endReason.legacyUnknown",
        ),
    ];
    let rows: Vec<Row> = rows
        .into_iter()
        .map(|(reason, wire, state, bucket, key)| Row {
            reason,
            wire,
            state,
            bucket,
            key,
        })
        .collect();
    assert_eq!(rows.len(), 16, "全部结束原因都要在映射表里");
    for row in &rows {
        assert_eq!(
            row.reason.as_wire(),
            row.wire,
            "wire 漂移: {:?}",
            row.reason
        );
        assert_eq!(
            row.reason.bucket_for_state(row.state),
            row.bucket,
            "统计桶漂移: {:?}",
            row.reason
        );
        assert_eq!(
            row.reason.message_key(),
            row.key,
            "文案键漂移: {:?}",
            row.reason
        );
        assert!(
            row.reason.is_compatible_with(row.state),
            "原因与终态不兼容: {:?}/{:?}",
            row.reason,
            row.state
        );
    }
    assert_eq!(rows.len(), EndReason::ALL.len(), "ALL 与映射表条数一致");
}

#[test]
fn extension_variants_are_outside_the_thirteen_business_classes() {
    let extensions = [
        EndReason::AgentBlocked,
        EndReason::UserCancelled,
        EndReason::LegacyUnknown,
    ];
    for reason in extensions {
        assert!(
            !R60_THIRTEEN.contains(&reason),
            "{reason:?} 不得并入 13 类业务分类"
        );
    }
    assert_eq!(R60_THIRTEEN.len() + extensions.len(), EndReason::ALL.len());
}

#[test]
fn buckets_close_on_five_classes_and_timeout_is_separate() {
    let sample = [
        (EndReason::CompletedNormally, RunState::Completed),
        (EndReason::AgentReportedFailure, RunState::Failed),
        (EndReason::WatchTimeout, RunState::Interrupted),
        (EndReason::PrecheckSkipped, RunState::Skipped),
        (EndReason::UserCancelled, RunState::Cancelled),
    ];
    let total = sample
        .iter()
        .map(|(reason, state)| reason.bucket_for_state(*state))
        .filter(|bucket| ReasonBucket::SUMMED.contains(bucket))
        .count();
    assert_eq!(total, sample.len(), "五类之和必须等于样本总数");
    assert_eq!(
        EndReason::WatchTimeout.bucket(),
        ReasonBucket::Interrupted,
        "超时主桶仍是 interrupted"
    );
    assert!(EndReason::WatchTimeout.is_timeout());
    assert!(
        !ReasonBucket::SUMMED.contains(&ReasonBucket::Timeout),
        "timeout 不参与任何求和"
    );
}

#[test]
fn adapter_blocked_bucket_depends_on_outcome() {
    assert_eq!(
        EndReason::AdapterBlocked.bucket_for_state(RunState::Skipped),
        ReasonBucket::Skipped
    );
    assert_eq!(
        EndReason::AdapterBlocked.bucket_for_state(RunState::Failed),
        ReasonBucket::Failed
    );
    assert!(EndReason::AdapterBlocked.is_compatible_with(RunState::Skipped));
    assert!(EndReason::AdapterBlocked.is_compatible_with(RunState::Failed));
}

#[test]
fn wire_values_are_snake_case_and_unknown_values_are_errors() {
    for reason in EndReason::ALL {
        assert!(
            reason
                .as_wire()
                .chars()
                .all(|ch| ch.is_ascii_lowercase() || ch == '_'),
            "wire 必须小写下划线: {}",
            reason.as_wire()
        );
        assert!(EndReason::from_wire(reason.as_wire()).is_ok());
    }
    assert_eq!(
        EndReason::from_wire("ghost"),
        Err(WireParseError::new("ghost"))
    );
    assert_eq!(
        RunState::from_wire("ghost"),
        Err(WireParseError::new("ghost"))
    );
}

#[test]
fn legacy_history_values_map_without_reinterpreting_interrupted() {
    assert_eq!(
        RunState::from_wire("idle").expect("idle"),
        super::model::StateMapping::NoRun
    );
    let mapping = RunState::from_wire("in_progress").expect("in_progress");
    let super::model::StateMapping::Run { status } = mapping else {
        panic!("expected a run mapping");
    };
    assert_eq!(status.state(), RunState::Running);
    assert_eq!(status.sub(), Some(RunSubState::Working));

    let mapping = RunState::from_wire("asking").expect("asking");
    let super::model::StateMapping::Run { status } = mapping else {
        panic!("expected a run mapping");
    };
    assert_eq!(status.sub(), Some(RunSubState::WaitingInput));

    let mapping = RunState::from_wire("retrying").expect("retrying");
    let super::model::StateMapping::Run { status } = mapping else {
        panic!("expected a run mapping");
    };
    assert_eq!(status.sub(), Some(RunSubState::Retrying));

    let mapping = RunState::from_wire("interrupted").expect("interrupted");
    let super::model::StateMapping::Run { status } = mapping else {
        panic!("expected a run mapping");
    };
    assert_eq!(status.state(), RunState::Interrupted);
    assert_eq!(status.sub(), None);
}

#[test]
fn run_status_requires_sub_state_only_for_running() {
    assert!(RunStatus::terminal(RunState::Running).is_err());
    for state in [
        RunState::Completed,
        RunState::Failed,
        RunState::Interrupted,
        RunState::Skipped,
        RunState::Cancelled,
    ] {
        let status = RunStatus::terminal(state).expect("terminal");
        assert_eq!(status.as_wire(), state.as_wire());
        assert!(status.sub().is_none());
    }
    for (sub, legacy) in [
        (RunSubState::Working, "in_progress"),
        (RunSubState::WaitingInput, "asking"),
        (RunSubState::Retrying, "retrying"),
    ] {
        let status = RunStatus::running(sub);
        assert_eq!(status.as_wire(), legacy);
    }
}

#[test]
fn degrade_kinds_are_bounded_and_round_trip() {
    let all = super::model::DegradeKind::PRIORITY.to_vec();
    let encoded = encode_degrade_kinds(&all).expect("encoded");
    let decoded = decode_degrade_kinds(Some(&encoded)).expect("decoded");
    assert_eq!(decoded, all);
    assert_eq!(decode_degrade_kinds(None).expect("empty"), Vec::new());
    assert_eq!(
        decode_degrade_kinds(Some("[]")).expect("empty array"),
        Vec::new()
    );
    assert!(decode_degrade_kinds(Some("[8]")).is_err());
    assert!(decode_degrade_kinds(Some("\"nope\"")).is_err());
}

#[test]
fn task_run_schema_matches_design_and_stays_single_statement() {
    let ddl = TASK_RUN_SCHEMA.join("\n");
    for column in [
        "id",
        "session_id",
        "queue_item_id",
        "scheduled_job_id",
        "run_index",
        "source",
        "agent",
        "agent_authority",
        "state",
        "sub_state",
        "end_reason",
        "verdict_source",
        "degrade_kinds",
        "interaction_kind",
        "dispatch_seq",
        "observed_watermark_ms",
        "last_effective_at",
        "first_evidence_at",
        "produced_at",
        "started_at",
        "completed_at",
        "output_snapshot",
        "snapshot_truncated",
        "created_at",
        "updated_at",
    ] {
        assert!(ddl.contains(column), "task_run 缺列 {column}");
    }
    for index in [
        "idx_task_run_state",
        "idx_task_run_session",
        "idx_task_run_queue_item",
        "idx_task_run_scheduled",
        "idx_task_run_created",
    ] {
        assert!(ddl.contains(index), "task_run 缺索引 {index}");
    }
    for statement in TASK_RUN_SCHEMA {
        assert!(!statement.contains(';'), "DDL 不得含分号拼接: {statement}");
        assert!(
            !statement.to_ascii_uppercase().contains("DELETE")
                && !statement.to_ascii_uppercase().contains("DROP"),
            "迁移不得删除数据: {statement}"
        );
    }
    assert_eq!(TASK_RUN_SCHEMA.len(), 6, "主表 + 五个索引");
}

#[test]
fn run_domain_columns_cover_every_derived_projection() {
    let expected = [
        ("task_queue", "run_id"),
        ("task_queue", "rotation_needed"),
        ("task_scheduled", "run_id"),
        ("task_scheduled", "outcome"),
        ("task_history", "run_id"),
        ("task_history", "verdict_source"),
        ("task_history", "degrade_kinds"),
        ("task_history", "end_reason"),
        ("task_history", "observed_at"),
        ("task_history", "output_snapshot"),
        ("task_history", "snapshot_truncated"),
    ];
    for (table, column) in expected {
        assert!(
            RUN_DOMAIN_COLUMNS
                .iter()
                .any(|(t, c, _)| *t == table && *c == column),
            "补列清单缺 {table}.{column}"
        );
    }
    for (_, _, ddl) in RUN_DOMAIN_COLUMNS {
        assert!(!ddl.contains(';'), "补列语句不得拼接多条: {ddl}");
        assert!(
            ddl.starts_with("ALTER TABLE "),
            "补列必须是单条 ALTER: {ddl}"
        );
    }
}

#[test]
fn data_constraints_are_declared_in_one_place() {
    assert_eq!(MAX_DIGEST_BYTES, 256);
    assert_eq!(SNAPSHOT_MAX_LINES, 2000);
    assert_eq!(SNAPSHOT_MAX_BYTES, 64 * 1024);
    assert_eq!(super::model::DegradeKind::MAX_KINDS, 7);
    assert_eq!(super::model::DegradeKind::PRIORITY.len(), 7);
    assert_eq!(super::observer::MAX_OBSERVERS_PER_TICK, 32);
    assert_eq!(super::observer::DERIVATION_REPAIR_LIMIT, 16);
    assert_eq!(super::screen::SCREEN_FETCH_MAX_BYTES, 16 * 1024);
    assert_eq!(super::screen::SCREEN_BUDGET_BYTES_PER_TICK, 128 * 1024);
}

#[test]
fn task_run_state_is_written_only_through_the_transition_port() {
    let store = MemoryRunStore::new();
    store
        .create(&super::store::NewRun {
            id: "run-1".to_string(),
            session_id: "session-1".to_string(),
            queue_item_id: None,
            scheduled_job_id: None,
            run_index: 1,
            source: super::model::RunSource::Manual,
            agent: None,
            agent_authority: super::model::HookAuthority::IdentityOnly,
            state: RunState::Running,
            sub_state: Some(RunSubState::Working),
            dispatch_seq: 1,
            started_at: None,
            created_at: "2026-11-23T00:00:00.000Z".to_string(),
            verdict_source: None,
            degrade_kinds: Vec::new(),
        })
        .expect("create");
    let patch = RunPatch {
        state: RunState::Cancelled,
        end_reason: EndReason::UserCancelled,
        verdict_source: VerdictSource::User,
        observed_at_ms: 1,
        completed_at: "2026-11-23T00:00:01.000Z".to_string(),
        output_snapshot: None,
        degrade_kinds: Vec::new(),
        interaction_kind: None,
    };
    assert!(store.transition("run-1", &patch).expect("cancel"));
    assert!(!store.transition("run-1", &patch).expect("idempotent"));
    assert_eq!(
        store
            .load("run-1")
            .expect("load")
            .expect("row")
            .status
            .state(),
        RunState::Cancelled
    );
}
