use serde_json::json;

use super::{
    answer_digest, can_transition, parse_questions, policy_decision, GateTransition, QuestionKind,
    READONLY_ALLOW_VERSION,
};
use crate::orchestration::model::{GatePolicy, GateStatus};

fn permission(tool: &str, command: Option<&str>) -> serde_json::Value {
    json!({
        "kind": "permission",
        "tool": tool,
        "command": command,
        "prompt": "允许执行？",
        "options": [
            {"value": "allow-once", "label": "Allow once"},
            {"value": "allow-always", "label": "Allow always"},
            {"value": "deny", "label": "Deny"}
        ],
        "defaultOption": "deny"
    })
}

#[test]
fn parses_permission_questions_and_builds_stable_digest() {
    let raw = json!([permission("Read", None)]);
    let questions = parse_questions(Some(&raw));
    assert!(!questions.missing);
    assert_eq!(questions.kind(), QuestionKind::Permission);
    assert_eq!(questions.items.len(), 1);
    assert_eq!(questions.items[0].tool.as_deref(), Some("Read"));
    assert_eq!(
        questions.digest,
        parse_questions(Some(&raw)).digest,
        "digest must be stable"
    );
}

#[test]
fn malformed_questions_stay_visible_and_never_look_empty() {
    let raw = json!({"not": "an array"});
    let questions = parse_questions(Some(&raw));
    assert!(questions.missing);
    assert!(questions.parse_error.is_some());
    assert_eq!(questions.kind(), QuestionKind::Unknown);
    assert_eq!(questions.summary(), "questions-missing");

    let empty = parse_questions(Some(&json!([])));
    assert!(empty.missing);
    assert!(empty.parse_error.is_none());
}

#[test]
fn off_policy_never_auto_answers() {
    let questions = parse_questions(Some(&json!([permission("Read", None)])));
    assert!(policy_decision(GatePolicy::Off, &questions).is_none());
}

#[test]
fn readonly_policy_allows_only_readonly_tools_and_commands() {
    let questions = parse_questions(Some(&json!([permission("Read", None)])));
    let answer = policy_decision(GatePolicy::Readonly, &questions).expect("read is allowlisted");
    assert_eq!(answer.option, "allow-once");
    assert_eq!(answer.policy, "readonly");

    let bash_ok = parse_questions(Some(&json!([permission("Bash", Some("git status"))])));
    assert!(policy_decision(GatePolicy::Readonly, &bash_ok).is_some());

    for command in [
        "git status > out.txt",
        "rm -rf /",
        "git status && ls",
        "cat -i x",
    ] {
        let blocked = parse_questions(Some(&json!([permission("Bash", Some(command))])));
        assert!(
            policy_decision(GatePolicy::Readonly, &blocked).is_none(),
            "must not auto-allow `{command}`"
        );
    }

    let write_tool = parse_questions(Some(&json!([permission("Write", None)])));
    assert!(policy_decision(GatePolicy::Readonly, &write_tool).is_none());
}

#[test]
fn all_policy_uses_default_option_and_refuses_to_guess() {
    let questions = parse_questions(Some(&json!([permission("Write", None)])));
    let answer = policy_decision(GatePolicy::All, &questions).expect("default option exists");
    assert_eq!(answer.option, "deny");
    assert_eq!(answer.policy, "all");

    let no_default = parse_questions(Some(&json!([{
        "kind": "question",
        "prompt": "选一个",
        "options": [{"value": "a", "label": "A"}, {"value": "b", "label": "B"}]
    }])));
    assert!(
        policy_decision(GatePolicy::All, &no_default).is_none(),
        "missing default must not guess an allow"
    );
}

#[test]
fn answer_digest_is_idempotent() {
    assert_eq!(answer_digest("allow", "yes"), answer_digest("allow", "yes"));
    assert_ne!(answer_digest("allow", "yes"), answer_digest("deny", "yes"));
    assert_eq!(READONLY_ALLOW_VERSION, 1);
}

#[test]
fn gate_state_machine_is_one_way() {
    assert!(can_transition(GateStatus::Open, GateTransition::Answer));
    assert!(can_transition(GateStatus::Open, GateTransition::Expire));
    assert!(can_transition(GateStatus::Expired, GateTransition::Answer));
    assert!(can_transition(GateStatus::Expired, GateTransition::Cancel));
    assert!(!can_transition(
        GateStatus::Answered,
        GateTransition::Answer
    ));
    assert!(!can_transition(
        GateStatus::Cancelled,
        GateTransition::Expire
    ));
    assert!(!can_transition(
        GateStatus::Answered,
        GateTransition::Cancel
    ));
}
