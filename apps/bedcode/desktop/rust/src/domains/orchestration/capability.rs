//! Agent 能力矩阵与状态仲裁：未确认能力一律 fail-closed，声明表是唯一真源。

use serde::ser::SerializeSeq;
use serde::{Serialize, Serializer};

use super::model::TaskStatus;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Capability {
    Bridge,
    Questions,
    SessionResume,
    Usage,
    Worktree,
    Fork,
}

impl Capability {
    pub(crate) const ALL: [Capability; 6] = [
        Capability::Bridge,
        Capability::Questions,
        Capability::SessionResume,
        Capability::Usage,
        Capability::Worktree,
        Capability::Fork,
    ];

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Capability::Bridge => "bridge",
            Capability::Questions => "questions",
            Capability::SessionResume => "session-resume",
            Capability::Usage => "usage",
            Capability::Worktree => "worktree",
            Capability::Fork => "fork",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct CapabilitySet(u16);

impl CapabilitySet {
    pub(crate) const fn empty() -> Self {
        Self(0)
    }

    pub(crate) fn of(capabilities: &[Capability]) -> Self {
        capabilities
            .iter()
            .fold(Self::empty(), |set, capability| set.with(*capability))
    }

    pub(crate) const fn with(self, capability: Capability) -> Self {
        Self(self.0 | (1 << capability as u16))
    }

    pub(crate) const fn contains(self, capability: Capability) -> bool {
        self.0 & (1 << capability as u16) != 0
    }

    pub(crate) const fn is_empty(self) -> bool {
        self.0 == 0
    }

    pub(crate) fn union(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    pub(crate) fn names(self) -> Vec<&'static str> {
        Capability::ALL
            .iter()
            .filter(|capability| self.contains(**capability))
            .map(|capability| capability.as_str())
            .collect()
    }

    pub(crate) fn missing(self, required: &[Capability]) -> Vec<&'static str> {
        required
            .iter()
            .filter(|capability| !self.contains(**capability))
            .map(|capability| capability.as_str())
            .collect()
    }
}

impl Serialize for CapabilitySet {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let names = self.names();
        let mut sequence = serializer.serialize_seq(Some(names.len()))?;
        for name in names {
            sequence.serialize_element(name)?;
        }
        sequence.end()
    }
}

/// CLI 能力声明表：未接入或未确认的能力保持 false，不做乐观假设。
///
/// pi / opencode 的 Bridge 来自既有进程内扩展；codex / claude 的 Bridge 只在
/// ACP adapter 已安装、版本匹配且开关开启时成立（`run::acp` 负责探测）。
/// 不在能力表里写死 codex/claude 的 Bridge——adapter 缺失时计划校验必须拒绝，
/// 而不是等派发阶段才失败。
pub(crate) fn capabilities_for(cli: &str) -> CapabilitySet {
    match cli {
        "pi" => CapabilitySet::empty()
            .with(Capability::Bridge)
            .with(Capability::Worktree),
        "opencode" => CapabilitySet::empty()
            .with(Capability::Bridge)
            .with(Capability::Questions)
            .with(Capability::Worktree),
        "codex" | "claude" => {
            let mut set = CapabilitySet::empty();
            if crate::run::acp::orchestratable(cli) {
                set = set.with(Capability::Bridge);
            }
            set
        }
        _ => CapabilitySet::empty(),
    }
}

/// 可编排的唯一必要条件是有命令下行 / 事件上行桥接。
pub(crate) fn orchestratable(set: CapabilitySet) -> bool {
    set.contains(Capability::Bridge)
}

/// 计划校验所需的完整能力描述；`missingCapabilities` 直接下发，文案由前端组装。
pub(crate) fn require(
    cli: &str,
    required: &[Capability],
) -> Result<CapabilitySet, Vec<&'static str>> {
    let set = capabilities_for(cli);
    let missing = set.missing(required);
    if missing.is_empty() {
        Ok(set)
    } else {
        Err(missing)
    }
}

/// 状态事实来源：hook 权威，其余来源只用于显式降级与告警。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StatusSource {
    Hook,
    BridgeEvent,
    ScreenFallback,
    SilentFallback,
}

impl StatusSource {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            StatusSource::Hook => "hook",
            StatusSource::BridgeEvent => "bridge",
            StatusSource::ScreenFallback => "fallback",
            StatusSource::SilentFallback => "silent",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct StatusFact {
    pub source: StatusSource,
    pub status: TaskStatus,
    pub at_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Arbitration {
    /// Hook 事实权威；其余来源不得覆盖。
    Authoritative {
        source: StatusSource,
        status: TaskStatus,
    },
    /// 无 hook 且静默超过阈值：允许显式降级告警，但不推进状态。
    FallbackAvailable { silence_ms: i64 },
    /// 没有任何可用事实。
    None,
}

/// 冲突裁决：最近一条 hook 事实永远优先；新 hook 到达即夺回权威。
pub(crate) fn arbitrate(facts: &[StatusFact], hook_silence_ms: i64, now_ms: i64) -> Arbitration {
    let latest_hook = facts
        .iter()
        .filter(|fact| fact.source == StatusSource::Hook)
        .max_by_key(|fact| fact.at_ms);
    if let Some(fact) = latest_hook {
        return Arbitration::Authoritative {
            source: fact.source,
            status: fact.status,
        };
    }
    let latest = facts.iter().max_by_key(|fact| fact.at_ms);
    match latest {
        Some(fact) if now_ms.saturating_sub(fact.at_ms) > hook_silence_ms => {
            Arbitration::FallbackAvailable {
                silence_ms: now_ms.saturating_sub(fact.at_ms),
            }
        }
        Some(_) => Arbitration::None,
        None => Arbitration::None,
    }
}

#[cfg(test)]
mod tests;
