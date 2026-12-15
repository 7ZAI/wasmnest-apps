use super::{
    Budget, CommandReceipt, DecisionLogRecord, DueRecord, EventDraft, EvidenceKind, EvidenceRecord,
    GateAuditRecord, GateRecord, LeaseRecord, LimitsAuditRecord, MemoryStore, NodeRecord,
    OrchStore, OrchestrationRecord,
};
use crate::orchestration::model::{
    Acceptance, ContextMode, EventKind, GatePolicy, GateStatus, NodeStatus, OrchestrationStatus,
    Plan, PlanMode, Role,
};

fn orchestration(id: &str) -> OrchestrationRecord {
    OrchestrationRecord {
        id: id.to_string(),
        project_id: "p1".to_string(),
        title: "编排".to_string(),
        goal: "目标".to_string(),
        mode: PlanMode::Manual,
        template_id: None,
        require_approval: true,
        orchestrator_agent_id: None,
        status: OrchestrationStatus::AwaitingApproval,
        plan: Some(plan()),
        plan_rev: 1,
        plan_error: None,
        planner_output: None,
        max_parallel: 2,
        budget: Budget {
            max_wall_seconds: 7200,
            max_dispatches: 3,
        },
        planner_run_id: None,
        planner_agent_id: None,
        planner_agent: None,
        planner_command_id: None,
        planner_control_command_id: None,
        planner_dispatched_at: None,
        planner_task_row_created: false,
        approved_at: None,
        approved_plan_rev: None,
        failure_reason: None,
        created_at: "2026-11-05T00:00:00Z".to_string(),
        updated_at: "2026-11-05T00:00:00Z".to_string(),
        started_at: None,
        ended_at: None,
        base_commit: None,
        worktree_max_count: 20,
        worktree_max_bytes: 2 * 1024 * 1024 * 1024,
        gate_policy: GatePolicy::Off,
        gate_policy_confirmed_at: None,
        limits: None,
        context_mode: ContextMode::Fresh,
        fork_sessions_limit: 1,
        fork_sessions_used: 0,
        priority: 0,
        weight: 1,
        dispatches_used: 0,
        realtime_degraded: true,
    }
}

fn plan() -> Plan {
    serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/fixtures/orchestration-plan.v2.json"
    )))
    .expect("golden fixture parses")
}

fn node(orchestration_id: &str, key: &str) -> NodeRecord {
    NodeRecord {
        id: format!("{orchestration_id}:{key}"),
        orchestration_id: orchestration_id.to_string(),
        key: key.to_string(),
        title: key.to_string(),
        role: Role::Coder,
        agent_id: "pi".to_string(),
        agent_ref: "ap-frontend".to_string(),
        agent_snapshot: None,
        match_reason: "test".to_string(),
        prompt: "do it".to_string(),
        depends_on: vec![],
        write_scope: vec!["src".to_string()],
        acceptance: Acceptance::None,
        status: NodeStatus::Pending,
        attempt: 0,
        max_attempts: 2,
        run_id: None,
        command_id: None,
        control_command_id: None,
        lease: None,
        pre_snapshot: None,
        task_row_created: false,
        retryable: true,
        failure_reason: None,
        dispatched_at: None,
        verifying_started_at: None,
        cancel_requested_at: None,
        started_at: None,
        ended_at: None,
        worktree_path: None,
        worktree_branch: None,
        worktree_state: None,
        worktree_base: None,
        next_due_at: None,
        wait_reason: None,
        retry_class: None,
        session_ref: None,
        context_mode: None,
        fork_of: None,
        checkpoint_ref: None,
        lease_heartbeat_at: None,
        attempt_overrun: 0,
        last_event_seq: None,
    }
}

#[test]
fn orchestration_and_nodes_roundtrip_through_the_store() {
    let store = MemoryStore::default();
    store.ensure_schema().unwrap();
    store.put(&orchestration("o1")).unwrap();
    store.put(&orchestration("o2")).unwrap();
    store.put_node(&node("o1", "n1")).unwrap();
    store.put_node(&node("o1", "n2")).unwrap();

    let loaded = store.get("o1").unwrap().expect("orchestration exists");
    assert_eq!(loaded.plan.as_ref().unwrap().nodes.len(), 2);
    assert_eq!(loaded.budget.max_dispatches, 3);
    assert!(!loaded.approved(), "未批准时 approved() 必须为 false");

    let mut approved = loaded.clone();
    approved.approved_plan_rev = Some(approved.plan_rev);
    store.put(&approved).unwrap();
    assert!(store.get("o1").unwrap().unwrap().approved());

    let nodes = store.nodes("o1").unwrap();
    assert_eq!(
        nodes
            .iter()
            .map(|node| node.key.as_str())
            .collect::<Vec<_>>(),
        vec!["n1", "n2"]
    );

    assert_eq!(store.list(None).unwrap().len(), 2);
    assert_eq!(store.list(Some("p1")).unwrap().len(), 2);
    assert!(store.list(Some("other")).unwrap().is_empty());
}

#[test]
fn active_agent_usage_covers_all_reference_paths_and_skips_terminal_orchestrations() {
    let store = MemoryStore::default();

    let mut orchestrator = orchestration("o-orchestrator");
    orchestrator.orchestrator_agent_id = Some("ap-frontend".to_string());
    orchestrator.status = OrchestrationStatus::Running;
    orchestrator.updated_at = "2026-11-05T00:00:03Z".to_string();
    store.put(&orchestrator).unwrap();

    let mut planned = orchestration("o-planned");
    planned.status = OrchestrationStatus::Draft;
    planned.updated_at = "2026-11-05T00:00:02Z".to_string();
    planned.plan.as_mut().unwrap().nodes[0].agent_ref = "ap-frontend".to_string();
    store.put(&planned).unwrap();

    let mut assigned = orchestration("o-assigned");
    assigned.status = OrchestrationStatus::Paused;
    assigned.updated_at = "2026-11-05T00:00:01Z".to_string();
    store.put(&assigned).unwrap();
    store.put_node(&node("o-assigned", "n1")).unwrap();

    let mut terminal = orchestration("o-terminal");
    terminal.orchestrator_agent_id = Some("ap-frontend".to_string());
    terminal.status = OrchestrationStatus::Completed;
    store.put(&terminal).unwrap();

    let usages =
        crate::orchestration::service::active_orchestrations_for_agent(&store, "ap-frontend")
            .unwrap();
    assert_eq!(
        usages
            .iter()
            .map(|usage| usage.id.as_str())
            .collect::<Vec<_>>(),
        vec!["o-orchestrator", "o-planned", "o-assigned"]
    );
    assert!(
        crate::orchestration::service::active_orchestrations_for_agent(&store, "ap-other")
            .unwrap()
            .is_empty()
    );
}

#[test]
fn approval_is_invalidated_by_a_new_plan_revision() {
    let store = MemoryStore::default();
    let mut record = orchestration("o1");
    record.approved_plan_rev = Some(record.plan_rev);
    store.put(&record).unwrap();
    assert!(store.get("o1").unwrap().unwrap().approved());

    record.plan_rev += 1;
    record.approved_at = None;
    store.put(&record).unwrap();
    assert!(!store.get("o1").unwrap().unwrap().approved());
}

#[test]
fn dispatch_claim_is_unique_per_attempt_and_counts_independently() {
    let store = MemoryStore::default();
    store.put(&orchestration("o1")).unwrap();
    let first = store
        .claim_dispatch(
            "o1",
            "n1",
            1,
            serde_json::json!({"runId": "r1"}),
            "2026-11-05T00:00:01Z",
        )
        .unwrap()
        .expect("first claim succeeds");
    assert_eq!(first.seq, 1);
    assert_eq!(first.dispatches_used, 1);

    let replay = store
        .claim_dispatch(
            "o1",
            "n1",
            1,
            serde_json::json!({"runId": "r1"}),
            "2026-11-05T00:00:02Z",
        )
        .unwrap();
    assert_eq!(replay, None, "重复 tick 不得重复占位");

    let retry = store
        .claim_dispatch(
            "o1",
            "n1",
            2,
            serde_json::json!({"runId": "r2"}),
            "2026-11-05T00:00:03Z",
        )
        .unwrap()
        .expect("new attempt claims again");
    assert_eq!(retry.seq, 2, "新 attempt 必须可以重新占位");
    assert_eq!(
        retry.dispatches_used, 2,
        "派发计数按 claim 次数递增，与 attempt 总和无关"
    );
    assert_eq!(
        store.get("o1").unwrap().unwrap().dispatches_used,
        2,
        "计数落在编排行上"
    );

    let events = store.events("o1", 0, 100).unwrap();
    assert_eq!(
        events
            .iter()
            .filter(|event| event.kind == EventKind::Dispatched)
            .count(),
        2
    );
}

#[test]
fn events_are_sequential_and_cursor_filtered() {
    let store = MemoryStore::default();
    let seq = store
        .append_event(
            "o1",
            EventDraft {
                kind: EventKind::Created,
                node_key: None,
                attempt: None,
                payload: serde_json::json!({}),
                at: "2026-11-05T00:00:00Z".to_string(),
            },
        )
        .unwrap();
    assert_eq!(seq, 1);
    let seq = store
        .append_event(
            "o1",
            EventDraft {
                kind: EventKind::PlanSaved,
                node_key: None,
                attempt: None,
                payload: serde_json::json!({"planRev": 1}),
                at: "2026-11-05T00:00:01Z".to_string(),
            },
        )
        .unwrap();
    assert_eq!(seq, 2);

    assert_eq!(store.events("o1", 0, 100).unwrap().len(), 2);
    let tail = store.events("o1", 1, 100).unwrap();
    assert_eq!(tail.len(), 1);
    assert_eq!(tail[0].seq, 2);
    assert_eq!(tail[0].kind, EventKind::PlanSaved);
}

#[test]
fn replace_nodes_swaps_the_plan_projection() {
    let store = MemoryStore::default();
    store.put_node(&node("o1", "old")).unwrap();
    let mut replacement = node("o1", "new");
    replacement.status = NodeStatus::Ready;
    store.replace_nodes("o1", &[replacement]).unwrap();

    let nodes = store.nodes("o1").unwrap();
    assert_eq!(nodes.len(), 1);
    assert_eq!(nodes[0].key, "new");
    assert_eq!(nodes[0].status, NodeStatus::Ready);
}

#[test]
fn evidence_roundtrips_per_attempt() {
    let store = MemoryStore::default();
    store
        .append_evidence(&EvidenceRecord {
            id: "e1".to_string(),
            orchestration_id: "o1".to_string(),
            node_key: "n1".to_string(),
            attempt: 1,
            kind: EvidenceKind::Command,
            payload: serde_json::json!({"exitCode": 0, "timedOut": false, "outputTail": "ok"}),
            at: "2026-11-05T00:00:00Z".to_string(),
        })
        .unwrap();

    let evidence = store.evidence("o1").unwrap();
    assert_eq!(evidence.len(), 1);
    assert_eq!(evidence[0].kind, EvidenceKind::Command);
    assert_eq!(evidence[0].attempt, 1);
}

#[test]
fn append_evidence_replaces_the_same_id() {
    let store = MemoryStore::default();
    let mut row = EvidenceRecord {
        id: "o1:n1:1:acceptance".to_string(),
        orchestration_id: "o1".to_string(),
        node_key: "n1".to_string(),
        attempt: 1,
        kind: EvidenceKind::Command,
        payload: serde_json::json!({"exitCode": 1}),
        at: "2026-11-05T00:00:00Z".to_string(),
    };
    store.append_evidence(&row).unwrap();
    row.payload = serde_json::json!({"exitCode": 0});
    row.at = "2026-11-05T00:00:01Z".to_string();
    store.append_evidence(&row).unwrap();

    let evidence = store.evidence("o1").unwrap();
    assert_eq!(evidence.len(), 1, "重采覆盖同 id 旧行，不产生重复证据");
    assert_eq!(evidence[0].payload["exitCode"], 0);
}

#[test]
fn reset_execution_plane_clears_evidence_and_dispatch_markers_only() {
    let store = MemoryStore::default();
    store.put(&orchestration("o1")).unwrap();
    store.put(&orchestration("o2")).unwrap();
    store
        .append_event(
            "o1",
            EventDraft {
                kind: EventKind::Created,
                node_key: None,
                attempt: None,
                payload: serde_json::json!({}),
                at: "2026-11-05T00:00:00Z".to_string(),
            },
        )
        .unwrap();
    store.put(&orchestration("o1")).unwrap();
    store
        .claim_dispatch("o1", "n1", 1, serde_json::json!({}), "2026-11-05T00:00:01Z")
        .unwrap();
    for id in ["o1", "o2"] {
        store
            .append_evidence(&EvidenceRecord {
                id: format!("{id}:n1:1:diff"),
                orchestration_id: id.to_string(),
                node_key: "n1".to_string(),
                attempt: 1,
                kind: EvidenceKind::Diff,
                payload: serde_json::json!({"files": []}),
                at: "2026-11-05T00:00:02Z".to_string(),
            })
            .unwrap();
    }

    store.reset_execution_plane("o1").unwrap();

    assert!(store.evidence("o1").unwrap().is_empty());
    assert_eq!(store.evidence("o2").unwrap().len(), 1, "别的编排不受影响");
    assert_eq!(
        store.get("o1").unwrap().unwrap().dispatches_used,
        0,
        "重规划后派发计数按新计划重算"
    );
    let events = store.events("o1", 0, 100).unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].kind, EventKind::Created, "审计事件保留");
    assert!(
        store
            .claim_dispatch("o1", "n1", 1, serde_json::json!({}), "2026-11-05T00:00:03Z")
            .unwrap()
            .is_some(),
        "派发占位已清除，新计划可重新认领"
    );
}
#[test]
fn due_queue_roundtrips_and_orders_by_wake_time() {
    let store = MemoryStore::default();
    store
        .upsert_due(&DueRecord::new("o1", 2_000, vec!["wall".to_string()], "t1"))
        .unwrap();
    store
        .upsert_due(&DueRecord::new(
            "o2",
            1_000,
            vec!["timeout".to_string()],
            "t2",
        ))
        .unwrap();

    let due = store.list_due(1_500, 8).unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].orchestration_id, "o2");

    store
        .upsert_due(&DueRecord::new(
            "o2",
            3_000,
            vec!["gate-deadline".to_string()],
            "t3",
        ))
        .unwrap();
    let all = store.list_due(10_000, 8).unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[1].orchestration_id, "o2", "按 next_wake_at 升序");
    assert_eq!(
        store.get_due("o2").unwrap().unwrap().next_wake_at,
        3_000,
        "upsert 覆盖同一编排的到期行"
    );

    store.delete_due("o2").unwrap();
    assert!(store.get_due("o2").unwrap().is_none());
}

#[test]
fn delete_removes_every_derived_row_and_leaves_other_orchestrations_alone() {
    let store = MemoryStore::default();
    for id in ["o1", "o2"] {
        store.put(&orchestration(id)).unwrap();
        store.put_node(&node(id, "n1")).unwrap();
        store
            .append_event(
                id,
                EventDraft {
                    kind: EventKind::Created,
                    node_key: None,
                    attempt: None,
                    payload: serde_json::json!({}),
                    at: "2026-11-05T00:00:00Z".to_string(),
                },
            )
            .unwrap();
        store
            .append_evidence(&EvidenceRecord {
                id: format!("{id}:n1:1:diff"),
                orchestration_id: id.to_string(),
                node_key: "n1".to_string(),
                attempt: 1,
                kind: EvidenceKind::Diff,
                payload: serde_json::json!({"files": []}),
                at: "2026-11-05T00:00:02Z".to_string(),
            })
            .unwrap();
        store
            .upsert_due(&DueRecord::new(id, 1_000, vec!["wall".to_string()], "t1"))
            .unwrap();
        store
            .insert_receipt(&CommandReceipt {
                command_id: format!("c-{id}"),
                orchestration_id: id.to_string(),
                kind: "start".to_string(),
                request_digest: "d".to_string(),
                status: "accepted".to_string(),
                result: None,
                error_code: None,
                at: "t1".to_string(),
                finished_at: None,
            })
            .unwrap();
        assert!(store
            .open_gate(&gate(&format!("g-{id}"), id, "n1", 1, 100))
            .unwrap());
        store
            .insert_gate_audit(&GateAuditRecord {
                id: format!("a-{id}"),
                gate_id: format!("g-{id}"),
                orchestration_id: id.to_string(),
                node_key: "n1".to_string(),
                attempt: 1,
                kind: "permission".to_string(),
                tool_name: None,
                request_digest: None,
                decision: "allow".to_string(),
                policy: "off".to_string(),
                at: "t1".to_string(),
            })
            .unwrap();
        store
            .append_decision(&DecisionLogRecord {
                id: 0,
                orchestration_id: id.to_string(),
                at: "t1".to_string(),
                trigger: "tick".to_string(),
                input_digest: "d".to_string(),
                action: "dispatch:n1".to_string(),
                reason: "ok".to_string(),
                node_key: None,
            })
            .unwrap();
        store
            .append_limits_audit(&LimitsAuditRecord {
                id: 0,
                orchestration_id: id.to_string(),
                at: "t1".to_string(),
                dimension: "wall".to_string(),
                scope: "orchestration".to_string(),
                node_key: None,
                old_value: None,
                new_value: "3600".to_string(),
                source: "user".to_string(),
            })
            .unwrap();
        store
            .upsert_lease(&LeaseRecord {
                id: format!("{id}:n1"),
                orchestration_id: id.to_string(),
                node_key: "n1".to_string(),
                scopes: vec!["src".to_string()],
                holder_run_id: "r1".to_string(),
                acquired_at: 1,
                heartbeat_at: 1,
                stale_at: 2,
            })
            .unwrap();
    }

    store.delete("o1").unwrap();

    assert!(store.get("o1").unwrap().is_none());
    assert!(store.nodes("o1").unwrap().is_empty());
    assert!(store.events("o1", 0, 10).unwrap().is_empty());
    assert!(store.evidence("o1").unwrap().is_empty());
    assert!(store.get_due("o1").unwrap().is_none());
    assert!(store.get_receipt("c-o1").unwrap().is_none());
    assert!(store.open_gates("o1").unwrap().is_empty());
    assert!(store.gate_audit("o1").unwrap().is_empty());
    assert!(store.decision_log("o1", 10).unwrap().is_empty());
    assert!(store.limits_audit("o1").unwrap().is_empty());
    assert!(store.get_lease("o1:n1").unwrap().is_none());

    assert!(store.get("o2").unwrap().is_some(), "别的编排不受影响");
    assert_eq!(store.nodes("o2").unwrap().len(), 1);
    assert_eq!(store.events("o2", 0, 10).unwrap().len(), 1);
    assert_eq!(store.evidence("o2").unwrap().len(), 1);
    assert!(store.get_due("o2").unwrap().is_some());
    assert!(store.get_receipt("c-o2").unwrap().is_some());
    assert_eq!(store.open_gates("o2").unwrap().len(), 1);
    assert_eq!(store.gate_audit("o2").unwrap().len(), 1);
    assert_eq!(store.decision_log("o2", 10).unwrap().len(), 1);
    assert_eq!(store.limits_audit("o2").unwrap().len(), 1);
    assert!(store.get_lease("o2:n1").unwrap().is_some());
}

#[test]
fn command_receipts_are_idempotent_by_command_id() {
    let store = MemoryStore::default();
    let receipt = CommandReceipt {
        command_id: "c1".to_string(),
        orchestration_id: "o1".to_string(),
        kind: "start".to_string(),
        request_digest: "digest".to_string(),
        status: "accepted".to_string(),
        result: None,
        error_code: None,
        at: "t1".to_string(),
        finished_at: None,
    };
    assert!(store.insert_receipt(&receipt).unwrap(), "首次写入");
    assert!(
        !store.insert_receipt(&receipt).unwrap(),
        "同一 commandId 重放不得重复写入"
    );

    store
        .finish_receipt(
            "c1",
            "applied",
            Some(&serde_json::json!({"ok": true})),
            None,
            "t2",
        )
        .unwrap();
    let loaded = store.get_receipt("c1").unwrap().expect("回执存在");
    assert_eq!(loaded.status, "applied");
    assert_eq!(loaded.result, Some(serde_json::json!({"ok": true})));
    assert_eq!(loaded.finished_at.as_deref(), Some("t2"));
}

#[test]
fn new_columns_keep_safe_defaults() {
    let record = orchestration("o1");
    assert_eq!(record.gate_policy, GatePolicy::Off);
    assert_eq!(record.context_mode, ContextMode::Fresh);
    assert_eq!(record.fork_sessions_limit, 1);
    assert_eq!(record.dispatches_used, 0);
    assert!(record.realtime_degraded);

    let store = MemoryStore::default();
    store.put(&record).unwrap();
    let loaded = store.get("o1").unwrap().unwrap();
    assert_eq!(loaded.gate_policy, GatePolicy::Off);
    assert!(loaded.realtime_degraded);
    assert_eq!(loaded.weight, 1);
}
fn gate(
    id: &str,
    orchestration_id: &str,
    node_key: &str,
    attempt: u8,
    deadline_at: i64,
) -> GateRecord {
    GateRecord {
        id: id.to_string(),
        orchestration_id: orchestration_id.to_string(),
        node_key: node_key.to_string(),
        attempt,
        kind: "permission".to_string(),
        questions: serde_json::json!([{"id": "q1", "text": "allow?"}]),
        status: GateStatus::Open,
        deadline_at,
        decision: None,
        decided_by: None,
        created_at: "2026-11-05T00:00:00Z".to_string(),
        decided_at: None,
        reply_command_id: None,
        reply_state: None,
        reply_error: None,
        answer_digest: None,
    }
}

#[test]
fn gate_open_and_answer_are_idempotent() {
    let store = MemoryStore::default();
    assert!(store.open_gate(&gate("g1", "o1", "n1", 1, 100)).unwrap());
    assert!(
        !store.open_gate(&gate("g2", "o1", "n1", 1, 200)).unwrap(),
        "同一节点同一 attempt 只能存在一个 open gate"
    );

    assert!(store
        .answer_gate(
            "g1",
            &serde_json::json!({"option": "allow"}),
            "user",
            "digest",
            "t1",
        )
        .unwrap());
    assert!(
        !store
            .answer_gate(
                "g1",
                &serde_json::json!({"option": "allow"}),
                "user",
                "digest",
                "t2",
            )
            .unwrap(),
        "重复答复不得二次生效"
    );

    let loaded = store.get_gate("g1").unwrap().expect("gate exists");
    assert_eq!(loaded.status, GateStatus::Answered);
    assert_eq!(loaded.answer_digest.as_deref(), Some("digest"));
    assert!(store.open_gates("o1").unwrap().is_empty());
    assert!(
        !store.open_gate(&gate("g3", "o1", "n1", 1, 300)).unwrap(),
        "同一 attempt 同一问题摘要不得重复建 gate"
    );
    let mut different = gate("g4", "o1", "n1", 1, 400);
    different.questions = serde_json::json!([{"id": "q2", "text": "write?"}]);
    assert!(store.open_gate(&different).unwrap(), "不同问题摘要可新建");
}

#[test]
fn gate_inbox_orders_by_deadline_and_cancel_clears_open() {
    let store = MemoryStore::default();
    store
        .open_gate(&gate("g-late", "o1", "n1", 1, 900))
        .unwrap();
    store
        .open_gate(&gate("g-early", "o1", "n2", 1, 100))
        .unwrap();

    let inbox = store.inbox_gates(10).unwrap();
    assert_eq!(
        inbox
            .iter()
            .map(|gate| gate.id.as_str())
            .collect::<Vec<_>>(),
        vec!["g-early", "g-late"]
    );

    store.cancel_open_gates("o1", "t9").unwrap();
    assert!(store.open_gates("o1").unwrap().is_empty());
    assert!(store.inbox_gates(10).unwrap().is_empty());
}

#[test]
fn gate_audit_is_append_only_by_id() {
    let store = MemoryStore::default();
    let audit = GateAuditRecord {
        id: "a1".to_string(),
        gate_id: "g1".to_string(),
        orchestration_id: "o1".to_string(),
        node_key: "n1".to_string(),
        attempt: 1,
        kind: "permission".to_string(),
        tool_name: Some("bash".to_string()),
        request_digest: Some("d".to_string()),
        decision: "allow".to_string(),
        policy: "readonly".to_string(),
        at: "t1".to_string(),
    };
    store.insert_gate_audit(&audit).unwrap();
    store.insert_gate_audit(&audit).unwrap();
    assert_eq!(store.gate_audit("o1").unwrap().len(), 1, "同 id 不重复");
}
#[test]
fn lease_upsert_renews_and_stale_scan_filters() {
    let store = MemoryStore::default();
    let lease = LeaseRecord {
        id: "o1:n1".to_string(),
        orchestration_id: "o1".to_string(),
        node_key: "n1".to_string(),
        scopes: vec!["src".to_string()],
        holder_run_id: "r1".to_string(),
        acquired_at: 100,
        heartbeat_at: 100,
        stale_at: 200,
    };
    store.upsert_lease(&lease).unwrap();
    assert!(store.stale_leases(199, 10).unwrap().is_empty());
    assert_eq!(store.stale_leases(200, 10).unwrap().len(), 1);

    let mut renewed = lease.clone();
    renewed.heartbeat_at = 300;
    renewed.stale_at = 400;
    store.upsert_lease(&renewed).unwrap();
    assert!(
        store.stale_leases(200, 10).unwrap().is_empty(),
        "续租后不再过期"
    );
    assert_eq!(store.get_lease("o1:n1").unwrap().unwrap().heartbeat_at, 300);

    store.delete_lease("o1:n1").unwrap();
    assert!(store.get_lease("o1:n1").unwrap().is_none());
}

#[test]
fn decision_log_keeps_latest_and_limits_audit_appends() {
    let store = MemoryStore::default();
    for (index, action) in ["wait:quota", "dispatch:n1", "pause:budget"]
        .iter()
        .enumerate()
    {
        store
            .append_decision(&DecisionLogRecord {
                id: 0,
                orchestration_id: "o1".to_string(),
                at: format!("t{index}"),
                trigger: "tick".to_string(),
                input_digest: "digest".to_string(),
                action: action.to_string(),
                reason: "reason".to_string(),
                node_key: None,
            })
            .unwrap();
    }
    let latest = store.decision_log("o1", 2).unwrap();
    assert_eq!(latest.len(), 2);
    assert_eq!(latest[0].action, "pause:budget", "最新一条在前");
    assert_eq!(latest[1].action, "dispatch:n1");

    store
        .append_limits_audit(&LimitsAuditRecord {
            id: 0,
            orchestration_id: "o1".to_string(),
            at: "t1".to_string(),
            dimension: "wall".to_string(),
            scope: "orchestration".to_string(),
            node_key: None,
            old_value: Some("7200".to_string()),
            new_value: "3600".to_string(),
            source: "user".to_string(),
        })
        .unwrap();
    let audit = store.limits_audit("o1").unwrap();
    assert_eq!(audit.len(), 1);
    assert_eq!(audit[0].new_value, "3600");
}
#[test]
fn node_is_found_by_run_id_only_when_linked() {
    let store = MemoryStore::default();
    let mut row = node("o1", "n1");
    row.run_id = Some("run-1".to_string());
    store.put_node(&row).unwrap();

    assert_eq!(
        store.find_node_by_run("run-1").unwrap(),
        Some(("o1".to_string(), "n1".to_string(), 0))
    );
    assert!(
        store.find_node_by_run("run-other").unwrap().is_none(),
        "非编排 run 必须返回 None"
    );
}
