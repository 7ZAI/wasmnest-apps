use super::{
    arbitrate, capabilities_for, orchestratable, require, Arbitration, Capability, CapabilitySet,
    StatusFact, StatusSource,
};
use crate::orchestration::model::TaskStatus;

#[test]
fn declaration_table_is_fail_closed_for_unknown_clis() {
    let pi = capabilities_for("pi");
    assert!(pi.contains(Capability::Bridge));
    assert!(pi.contains(Capability::Worktree));
    assert!(!pi.contains(Capability::Fork));
    assert!(!pi.contains(Capability::SessionResume));

    let opencode = capabilities_for("opencode");
    assert!(opencode.contains(Capability::Questions));
    assert!(!opencode.contains(Capability::Fork));

    let unknown = capabilities_for("claude");
    assert!(unknown.is_empty());
    assert!(!orchestratable(unknown));
}

#[test]
fn capability_set_serializes_as_names() {
    let set = CapabilitySet::of(&[Capability::Bridge, Capability::Questions]);
    let value = serde_json::to_value(set).expect("capabilities serialize");
    assert_eq!(value, serde_json::json!(["bridge", "questions"]));
}

#[test]
fn missing_capabilities_are_named() {
    let missing = require("claude", &[Capability::Bridge]).expect_err("claude has no bridge");
    assert_eq!(missing, vec!["bridge"]);
    let set = require("pi", &[Capability::Bridge]).expect("pi has bridge");
    assert!(orchestratable(set));
}

#[test]
fn hook_fact_wins_over_other_sources() {
    let facts = [
        StatusFact {
            source: StatusSource::ScreenFallback,
            status: TaskStatus::Completed,
            at_ms: 200,
        },
        StatusFact {
            source: StatusSource::Hook,
            status: TaskStatus::Asking,
            at_ms: 100,
        },
    ];
    assert_eq!(
        arbitrate(&facts, 15_000, 20_000),
        Arbitration::Authoritative {
            source: StatusSource::Hook,
            status: TaskStatus::Asking,
        }
    );
}

#[test]
fn new_hook_fact_reclaims_authority() {
    let facts = [
        StatusFact {
            source: StatusSource::ScreenFallback,
            status: TaskStatus::InProgress,
            at_ms: 10,
        },
        StatusFact {
            source: StatusSource::Hook,
            status: TaskStatus::Completed,
            at_ms: 500,
        },
    ];
    assert_eq!(
        arbitrate(&facts, 15_000, 16_000),
        Arbitration::Authoritative {
            source: StatusSource::Hook,
            status: TaskStatus::Completed,
        }
    );
}

#[test]
fn silence_beyond_threshold_only_offers_fallback_warning() {
    let facts = [StatusFact {
        source: StatusSource::BridgeEvent,
        status: TaskStatus::InProgress,
        at_ms: 1_000,
    }];
    assert_eq!(
        arbitrate(&facts, 15_000, 20_000),
        Arbitration::FallbackAvailable { silence_ms: 19_000 }
    );
    assert_eq!(arbitrate(&[], 15_000, 20_000), Arbitration::None);
}
