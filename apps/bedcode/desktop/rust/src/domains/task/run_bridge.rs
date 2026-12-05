//! 执行监控子域与队列 / 定时 / 状态模块之间的适配层
//!
//! 纯映射（退出码 → 终态）可 native 测试；宿主交互只在 wasm 构建编译。
//! 本模块位于调度侧，允许依赖 `run` 子域与既有调度模块。

use crate::task::run::model::{EndReason, RunState, VerdictSource};

/// 进程退出与会话终止的收敛裁决（纯函数）。
///
/// - 退出码 0 → 正常完成；非 0 → 执行失败并保留退出码原因；
/// - 无退出事实的进程退出 → 会话消失；
/// - 用户移除 → 会话被移除；用户重启 → 用户终止。
pub fn exit_verdict(
    exit_code: Option<i32>,
    trigger: crate::task::state::SessionEndTrigger,
) -> (RunState, EndReason, VerdictSource) {
    use crate::task::state::SessionEndTrigger;
    match (trigger, exit_code) {
        (SessionEndTrigger::PtyExit, Some(0)) => (
            RunState::Completed,
            EndReason::CompletedNormally,
            VerdictSource::Exit,
        ),
        (SessionEndTrigger::PtyExit, Some(_)) => (
            RunState::Failed,
            EndReason::ExitCodeNonZero,
            VerdictSource::Exit,
        ),
        (SessionEndTrigger::PtyExit, None) => (
            RunState::Interrupted,
            EndReason::SessionGone,
            VerdictSource::Reconcile,
        ),
        (SessionEndTrigger::Removed, _) => (
            RunState::Interrupted,
            EndReason::SessionRemoved,
            VerdictSource::User,
        ),
        (SessionEndTrigger::Restarted, _) => (
            RunState::Interrupted,
            EndReason::UserTerminated,
            VerdictSource::User,
        ),
    }
}

/// agent 的缺省适配档。完整声明表在适配注册表任务中补齐。
pub fn authority_for(agent: &str) -> crate::task::run::model::HookAuthority {
    use crate::task::run::model::HookAuthority;
    match agent {
        "claude" => HookAuthority::Authoritative,
        "codex" | "pi" | "opencode" => HookAuthority::TurnEnd,
        _ => HookAuthority::IdentityOnly,
    }
}

#[cfg(feature = "wasm")]
pub use host_side::*;

#[cfg(feature = "wasm")]
mod host_side {
    use super::authority_for;
    use super::exit_verdict;
    use crate::task::run::finalize::{
        finalize, FinalizeError, FinalizeHooks, FinalizeOutcome, FinalizeRequest, ObservationRef,
        OutputSnapshot,
    };
    use crate::task::run::model::{
        DegradeKind, EndReason, HookAuthority, InteractionKind, RunSource, RunState, RunSubState,
        VerdictSource,
    };
    use crate::task::run::store::{HostRunStore, NewRun, RunSnapshot, RunStore, MAX_LIST_LIMIT};
    use crate::task::state::{now_rfc3339, SessionEndTrigger};
    use wasmnest_plugin_api::host::{ConfigKey, HostConfig, HostLog, HostPluginDatabase};
    use wasmnest_plugin_api::sql_params;
    use wasmnest_plugin_api::wasm_host::WasmHost;

    /// 收敛派生动作的宿主实现。
    pub struct TaskFinalizeHooks {
        host: WasmHost,
    }

    impl FinalizeHooks for TaskFinalizeHooks {
        fn archive_attached_item(&self, run: &RunSnapshot) -> Result<(), String> {
            match run.queue_item_id.as_deref() {
                Some(item_id) => crate::task::queue::archive_run_item(&self.host, item_id, run),
                None => Ok(()),
            }
        }

        fn record_scheduled_outcome(&self, run: &RunSnapshot) -> Result<(), String> {
            match run.scheduled_job_id.as_deref() {
                Some(job_id) => crate::task::scheduled::record_run_outcome(
                    &self.host,
                    job_id,
                    run.status.state().as_wire(),
                ),
                None => Ok(()),
            }
        }

        fn project_history(&self, run: &RunSnapshot) -> Result<(), String> {
            crate::task::state::project_run_history(&self.host, run)
        }

        fn broadcast(&self, run: &RunSnapshot) -> Result<(), String> {
            crate::task::state::broadcast_run_status(
                &self.host,
                &run.session_id,
                run.status.as_wire(),
                run.end_reason.map(|reason| reason.as_wire()),
                Some(run),
            );
            Ok(())
        }

        fn log(&self, prefix: &str, line: &str) {
            self.host.log_info(&format!("{prefix} {line}"));
        }
    }

    /// 当前时刻（毫秒）。宿主时钟不可用时退化为 0，仅影响展示与迟到比较。
    pub fn now_ms(host: &WasmHost) -> u64 {
        host.config_get(ConfigKey::CurrentTimeMs)
            .ok()
            .flatten()
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0)
    }

    /// 收敛一条执行记录（唯一入口）。
    pub fn finalize_run(
        host: &WasmHost,
        request: &FinalizeRequest,
    ) -> Result<FinalizeOutcome, FinalizeError> {
        let store = HostRunStore::new(*host);
        let hooks = TaskFinalizeHooks { host: *host };
        finalize(&store, request, &hooks)
    }

    /// 同会话下一个执行序号与派发序号。
    fn next_indices(host: &WasmHost, session_id: &str) -> Result<(i64, i64), String> {
        let row = host
            .plugin_db_query_params(
                "SELECT COALESCE(MAX(run_index), 0) + 1 AS next_index, \
                 COALESCE(MAX(dispatch_seq), 0) + 1 AS next_seq \
                 FROM task_run WHERE session_id = ?1",
                &sql_params![session_id],
            )
            .map_err(|error| format!("read run indices failed: {}", error.message))?
            .and_then(|value| value.as_array().and_then(|rows| rows.first().cloned()));
        let next_index = row
            .as_ref()
            .and_then(|row| row.get("next_index"))
            .and_then(|value| value.as_i64())
            .unwrap_or(1);
        let next_seq = row
            .as_ref()
            .and_then(|row| row.get("next_seq"))
            .and_then(|value| value.as_i64())
            .unwrap_or(1);
        Ok((next_index, next_seq))
    }

    /// 为该会话的定时任务关联 job id（已派发档案）。
    fn scheduled_job_for_session(host: &WasmHost, session_id: &str) -> Option<String> {
        host.plugin_db_query_params(
            "SELECT id FROM task_scheduled WHERE session_id = ?1 AND status = 'executed' \
             ORDER BY executed_at DESC LIMIT 1",
            &sql_params![session_id],
        )
        .ok()
        .flatten()
        .and_then(|value| value.as_array().and_then(|rows| rows.first().cloned()))
        .and_then(|row| {
            row.get("id")
                .and_then(|value| value.as_str())
                .map(str::to_string)
        })
    }

    /// 派发前建执行记录：`pending` → `dispatching`，返回记录 ID。
    pub fn create_dispatch_run(
        host: &WasmHost,
        session_id: &str,
        queue_item_id: Option<&str>,
        source: RunSource,
        agent: &str,
        agent_authority: HookAuthority,
    ) -> Result<String, String> {
        let store = HostRunStore::new(*host);
        let (run_index, dispatch_seq) = next_indices(host, session_id)?;
        let run_id = crate::task::run::new_run_id()?;
        let created_at = now_rfc3339(host);
        let scheduled_job_id = scheduled_job_for_session(host, session_id);
        store.create(&NewRun {
            id: run_id.clone(),
            session_id: session_id.to_string(),
            queue_item_id: queue_item_id.map(str::to_string),
            scheduled_job_id,
            run_index,
            source,
            agent: Some(agent.to_string()),
            agent_authority,
            state: RunState::Pending,
            sub_state: None,
            dispatch_seq,
            started_at: None,
            created_at: created_at.clone(),
            verdict_source: None,
            degrade_kinds: Vec::new(),
        })?;
        if !store.advance_state(&run_id, RunState::Dispatching, None, &created_at)? {
            return Err(format!("advance run {run_id} to dispatching failed"));
        }
        Ok(run_id)
    }

    /// 把执行记录推进到运行态（派发成功、提示词已写入后）。
    pub fn mark_run_running(host: &WasmHost, run_id: &str) -> Result<(), String> {
        let store = HostRunStore::new(*host);
        if !store.advance_state(
            run_id,
            RunState::Running,
            Some(RunSubState::Working),
            &now_rfc3339(host),
        )? {
            return Err(format!("advance run {run_id} to running failed"));
        }
        Ok(())
    }

    /// 为无执行记录的旧非终态历史行补建记录并回写 `run_id`。
    pub fn ensure_legacy_runs(host: &WasmHost, session_id: Option<&str>) -> Result<usize, String> {
        let rows = match session_id {
            Some(session_id) => host.plugin_db_query_params(
                "SELECT id, session_id, status, source, agent FROM task_history \
                 WHERE run_id IS NULL AND session_id = ?1 \
                   AND status IN ('pending', 'in_progress', 'asking', 'retrying')",
                &sql_params![session_id],
            ),
            None => host.plugin_db_query(
                "SELECT id, session_id, status, source, agent FROM task_history \
                 WHERE run_id IS NULL \
                   AND status IN ('pending', 'in_progress', 'asking', 'retrying')",
            ),
        }
        .map_err(|error| format!("read legacy task rows failed: {}", error.message))?
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default();

        let store = HostRunStore::new(*host);
        let mut created = 0usize;
        for row in rows {
            let Some(task_id) = row.get("id").and_then(|value| value.as_str()) else {
                continue;
            };
            let Some(target_session) = row.get("session_id").and_then(|value| value.as_str())
            else {
                continue;
            };
            if target_session.is_empty() {
                continue;
            }
            let status = row
                .get("status")
                .and_then(|value| value.as_str())
                .unwrap_or("in_progress");
            // 旧行统一视为遗留运行态：待派发 / 等待输入 / 重试的分层由启动对账
            // 读取投影行原状态后给出，建记录阶段不伪造「已完成」或「已跳过」。
            let (state, sub) = match status {
                "asking" => (RunState::Running, Some(RunSubState::WaitingInput)),
                "retrying" => (RunState::Running, Some(RunSubState::Retrying)),
                _ => (RunState::Running, Some(RunSubState::Working)),
            };
            let source = row
                .get("source")
                .and_then(|value| value.as_str())
                .and_then(|value| RunSource::from_wire(value).ok())
                .unwrap_or(RunSource::Manual);
            let agent = row
                .get("agent")
                .and_then(|value| value.as_str())
                .map(str::to_string);
            let (run_index, dispatch_seq) = next_indices(host, target_session)?;
            let run_id = crate::task::run::new_run_id()?;
            let created_at = now_rfc3339(host);
            store.create(&NewRun {
                id: run_id.clone(),
                session_id: target_session.to_string(),
                queue_item_id: None,
                scheduled_job_id: scheduled_job_for_session(host, target_session),
                run_index,
                source,
                agent,
                agent_authority: HookAuthority::IdentityOnly,
                state,
                sub_state: sub,
                dispatch_seq,
                started_at: None,
                created_at,
                verdict_source: Some(VerdictSource::Reconcile),
                degrade_kinds: vec![DegradeKind::LegacyUpgrade],
            })?;
            host.plugin_db_execute_params(
                "UPDATE task_history SET run_id = ?1 WHERE id = ?2 AND run_id IS NULL",
                &sql_params![run_id, task_id],
            )
            .map_err(|error| format!("bind legacy run to task row failed: {}", error.message))?;
            created += 1;
        }
        Ok(created)
    }

    /// 会话终止时收敛该会话全部未终结执行记录。
    pub fn finalize_session_runs(
        host: &WasmHost,
        session_id: &str,
        exit_code: Option<i32>,
        trigger: SessionEndTrigger,
    ) -> Result<usize, String> {
        ensure_legacy_runs(host, Some(session_id))?;
        let store = HostRunStore::new(*host);
        let unfinished = store
            .list_unfinished(MAX_LIST_LIMIT)?
            .into_iter()
            .filter(|run| run.session_id == session_id)
            .collect::<Vec<_>>();
        if unfinished.is_empty() {
            return Ok(0);
        }
        let (outcome, reason, verdict) = exit_verdict(exit_code, trigger);
        let observed_at_ms = now_ms(host);
        let digest = match (trigger, exit_code) {
            (SessionEndTrigger::PtyExit, Some(code)) => format!("pty exit code {code}"),
            (SessionEndTrigger::PtyExit, None) => "pty exit without code".to_string(),
            (SessionEndTrigger::Removed, _) => "session removed".to_string(),
            (SessionEndTrigger::Restarted, _) => "session restarted".to_string(),
        };
        let mut handled = 0usize;
        let mut first_error: Option<String> = None;
        for run in &unfinished {
            let request = FinalizeRequest {
                run_id: run.id.clone(),
                outcome,
                reason,
                verdict,
                evidence: ObservationRef {
                    observed_at_ms,
                    source: verdict,
                    digest: digest.clone(),
                },
                snapshot: None,
                interaction_kind: None,
            };
            match finalize_run(host, &request) {
                Ok(FinalizeOutcome::Applied { .. })
                | Ok(FinalizeOutcome::AlreadyTerminal { .. })
                | Ok(FinalizeOutcome::RejectedStale { .. }) => handled += 1,
                Ok(FinalizeOutcome::NotFound { .. }) => {}
                Err(error) => {
                    host.log_error(&format!(
                        "session end finalize failed: run_id={} trigger={:?} err={}",
                        run.id, trigger, error
                    ));
                    if first_error.is_none() {
                        first_error = Some(error.to_string());
                    }
                }
            }
        }
        if handled == 0 {
            if let Some(error) = first_error {
                return Err(error);
            }
        }
        Ok(handled)
    }

    /// 终态快照的最小化入口（去 ANSI 与敏感值掩码在日志与隐私任务里统一实现）。
    pub fn terminal_snapshot(text: &str, truncated: bool) -> OutputSnapshot {
        OutputSnapshot {
            text: text.to_string(),
            truncated,
        }
    }

    /// 派发前预检失败：记录 `Skipped` 并把队列项归档，不产生执行中假象。
    pub fn skip_queue_item(
        host: &WasmHost,
        session_id: &str,
        task_id: &str,
        agent: &str,
        reason: EndReason,
        digest: &str,
    ) -> Result<(), String> {
        let run_id = create_dispatch_run(
            host,
            session_id,
            Some(task_id),
            RunSource::Queue,
            agent,
            authority_for(agent),
        )?;
        let outcome = finalize_run(
            host,
            &FinalizeRequest {
                run_id,
                outcome: RunState::Skipped,
                reason,
                verdict: VerdictSource::Reconcile,
                evidence: ObservationRef {
                    observed_at_ms: now_ms(host),
                    source: VerdictSource::Reconcile,
                    digest: digest.to_string(),
                },
                snapshot: None,
                interaction_kind: None,
            },
        )
        .map_err(|error| error.to_string());
        host.plugin_db_execute_params(
            "UPDATE task_queue SET status = 'done', updated_at = datetime('now') \
             WHERE id = ?1 AND status = 'pending'",
            &sql_params![task_id],
        )
        .map_err(|error| format!("archive skipped queue item failed: {}", error.message))?;
        outcome.map(|_| ())
    }

    /// 派发失败时收敛执行记录。
    pub fn fail_run(
        host: &WasmHost,
        run_id: &str,
        reason: EndReason,
        digest: &str,
    ) -> Result<FinalizeOutcome, FinalizeError> {
        finalize_run(
            host,
            &FinalizeRequest {
                run_id: run_id.to_string(),
                outcome: RunState::Failed,
                reason,
                verdict: VerdictSource::None,
                evidence: ObservationRef {
                    observed_at_ms: now_ms(host),
                    source: VerdictSource::None,
                    digest: digest.to_string(),
                },
                snapshot: None,
                interaction_kind: None,
            },
        )
    }

    /// 交互询问子态在记录上的落点。
    pub fn mark_interaction(
        host: &WasmHost,
        run_id: &str,
        kind: InteractionKind,
    ) -> Result<(), String> {
        let store = HostRunStore::new(*host);
        if !store.update_observation(
            run_id,
            &crate::task::run::store::ObservationPatch {
                sub_state: Some(RunSubState::WaitingInput),
                observed_at_ms: now_ms(host),
                last_effective_at: Some(now_rfc3339(host)),
                first_evidence_at: None,
                produced_at: None,
                degrade_kinds: Vec::new(),
            },
        )? {
            return Err(format!("run {run_id} rejects interaction state"));
        }
        host.plugin_db_execute_params(
            "UPDATE task_run SET interaction_kind = ?1 WHERE id = ?2 \
             AND state IN ('pending', 'dispatching', 'running')",
            &sql_params![kind.as_wire(), run_id],
        )
        .map_err(|error| format!("write interaction kind failed: {}", error.message))?;
        Ok(())
    }

    /// 当前非终态执行记录的 ID（按会话过滤）。
    pub fn unfinished_runs_for_session(
        host: &WasmHost,
        session_id: &str,
    ) -> Result<Vec<RunSnapshot>, String> {
        let store = HostRunStore::new(*host);
        Ok(store
            .list_unfinished(MAX_LIST_LIMIT)?
            .into_iter()
            .filter(|run| run.session_id == session_id)
            .collect())
    }

    /// 某会话最近一条非终态执行记录。
    pub fn latest_unfinished_run(
        host: &WasmHost,
        session_id: &str,
    ) -> Result<Option<RunSnapshot>, String> {
        Ok(unfinished_runs_for_session(host, session_id)?
            .into_iter()
            .max_by_key(|run| (run.run_index, run.dispatch_seq)))
    }

    /// 取消执行记录（用户取消已建记录的唯一入口）。
    pub fn cancel_run(host: &WasmHost, run_id: &str) -> Result<FinalizeOutcome, FinalizeError> {
        finalize_run(
            host,
            &FinalizeRequest {
                run_id: run_id.to_string(),
                outcome: RunState::Cancelled,
                reason: EndReason::UserCancelled,
                verdict: VerdictSource::User,
                evidence: ObservationRef {
                    observed_at_ms: now_ms(host),
                    source: VerdictSource::User,
                    digest: "user cancel".to_string(),
                },
                snapshot: None,
                interaction_kind: None,
            },
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::task::state::SessionEndTrigger;

    #[test]
    fn exit_code_maps_to_single_terminal_verdict() {
        assert_eq!(
            exit_verdict(Some(0), SessionEndTrigger::PtyExit),
            (
                RunState::Completed,
                EndReason::CompletedNormally,
                VerdictSource::Exit
            )
        );
        assert_eq!(
            exit_verdict(Some(2), SessionEndTrigger::PtyExit),
            (
                RunState::Failed,
                EndReason::ExitCodeNonZero,
                VerdictSource::Exit
            )
        );
        assert_eq!(
            exit_verdict(None, SessionEndTrigger::PtyExit),
            (
                RunState::Interrupted,
                EndReason::SessionGone,
                VerdictSource::Reconcile
            )
        );
        assert_eq!(
            exit_verdict(None, SessionEndTrigger::Removed),
            (
                RunState::Interrupted,
                EndReason::SessionRemoved,
                VerdictSource::User
            )
        );
        assert_eq!(
            exit_verdict(Some(1), SessionEndTrigger::Restarted),
            (
                RunState::Interrupted,
                EndReason::UserTerminated,
                VerdictSource::User
            )
        );
    }

    #[test]
    fn every_verdict_keeps_reason_compatible() {
        for (code, trigger) in [
            (Some(0), SessionEndTrigger::PtyExit),
            (Some(3), SessionEndTrigger::PtyExit),
            (None, SessionEndTrigger::PtyExit),
            (None, SessionEndTrigger::Removed),
            (None, SessionEndTrigger::Restarted),
        ] {
            let (state, reason, _) = exit_verdict(code, trigger);
            assert!(
                reason.is_compatible_with(state),
                "incompatible: {code:?} {trigger:?} -> {state:?} {reason:?}"
            );
        }
    }
}
