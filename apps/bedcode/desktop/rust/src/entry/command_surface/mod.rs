//! 命令面单一真源。
//!
//! 全部命令 id 只在这里定义一次：域内分派、一致性锁与前端生成物都从这里读取，
//! 调用点不得手写命令字符串。
//!
//! 一级前缀即业务域：`session` / `task` / `agent` / `project` / `run` /
//! `orchestration`。域内分派、一致性锁与前端生成物都从本表读取。

// 本模块是纯数据真源：运行时分派与前端生成物尚未接上时没有任何引用。等分派
// 与生成器落地、全部条目都有消费方后，这条 expectation 会失效并提醒删除。
#![expect(
    dead_code,
    reason = "命令面真源在分派与前端生成物落地前尚未被运行时引用"
)]

pub(crate) mod agent;
pub(crate) mod code;
pub(crate) mod orchestration;
pub(crate) mod project;
pub(crate) mod run;
pub(crate) mod session;
pub(crate) mod task;

/// 命令所属业务域。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Domain {
    Session,
    Task,
    Agent,
    Project,
    Code,
    Run,
    Orchestration,
}

/// 命令是否进入对外声明面。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Visibility {
    /// 进入 `plugin.json` 的 `contributes.commands`，允许前端调用。
    Declared,
    /// 仅供宿主回调、内部协议或测试直调，不进声明面。
    Internal {
        /// 不进入声明面的原因。
        reason: &'static str,
        /// 唯一调用来源。
        caller: &'static str,
    },
}

/// 命令面单条登记。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CommandSpec {
    pub(crate) id: &'static str,
    pub(crate) domain: Domain,
    pub(crate) visibility: Visibility,
}

/// 改名兼容条目：旧 id 转发到新实现，退役线到期后必须删除。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct LegacyAlias {
    pub(crate) old: &'static str,
    pub(crate) new: &'static str,
    pub(crate) retire_after: &'static str,
}

const fn declared(id: &'static str, domain: Domain) -> CommandSpec {
    CommandSpec {
        id,
        domain,
        visibility: Visibility::Declared,
    }
}

const fn internal(
    id: &'static str,
    domain: Domain,
    reason: &'static str,
    caller: &'static str,
) -> CommandSpec {
    CommandSpec {
        id,
        domain,
        visibility: Visibility::Internal { reason, caller },
    }
}

/// 全部命令：199 条声明面 + 4 条内部命令。
pub(crate) const COMMANDS: &[CommandSpec] = &[
    // session
    declared(session::SESSION_STATUS, Domain::Session),
    declared(session::SESSION_TRUST_LIST, Domain::Session),
    declared(session::SESSION_TRUST_REVOKE, Domain::Session),
    declared(session::SESSION_CONSENT_DECIDE, Domain::Session),
    declared(session::SESSION_CONFIG_LIST, Domain::Session),
    declared(session::SESSION_CONFIG_UPSERT, Domain::Session),
    declared(session::SESSION_CONFIG_DELETE, Domain::Session),
    declared(session::SESSION_CREATE, Domain::Session),
    declared(session::SESSION_CLOSE, Domain::Session),
    declared(session::SESSION_LIST, Domain::Session),
    declared(session::SESSION_GET, Domain::Session),
    declared(session::SESSION_INPUT, Domain::Session),
    declared(session::SESSION_ENVIRONMENT_WSL_DISTROS, Domain::Session),
    declared(session::SESSION_ACTION_RESTART, Domain::Session),
    declared(session::SESSION_ACTION_REMOVE, Domain::Session),
    declared(session::SESSION_ACTION_RENAME, Domain::Session),
    declared(session::SESSION_ACTION_RESIZE, Domain::Session),
    declared(session::SESSION_OUTPUT_PULL, Domain::Session),
    declared(session::SESSION_OUTPUT_ACK, Domain::Session),
    declared(session::SESSION_OUTPUT_WATERMARKS, Domain::Session),
    declared(session::SESSION_ANNOTATE, Domain::Session),
    declared(session::SESSION_VOICE_PROBE, Domain::Session),
    declared(session::SESSION_VOICE_START, Domain::Session),
    declared(session::SESSION_VOICE_STOP, Domain::Session),
    declared(session::SESSION_VOICE_CANCEL, Domain::Session),
    declared(session::SESSION_VOICE_STATUS, Domain::Session),
    declared(session::SESSION_VOICE_PREVIEW, Domain::Session),
    declared(session::SESSION_VOICE_RETRY, Domain::Session),
    declared(session::SESSION_DEVICES_CONNECT_LIST, Domain::Session),
    declared(session::SESSION_DEVICES_PAIRED_LIST, Domain::Session),
    declared(session::SESSION_DEVICES_REVOKE, Domain::Session),
    declared(session::SESSION_DEVICES_HISTORY_LIST, Domain::Session),
    declared(session::SESSION_DEVICES_HISTORY_CLEAR, Domain::Session),
    declared(session::SESSION_PAIRING_GENERATE, Domain::Session),
    declared(session::SESSION_PAIRING_STATUS, Domain::Session),
    declared(session::SESSION_PAIRING_CLEAR, Domain::Session),
    declared(session::SESSION_QR_GENERATE, Domain::Session),
    declared(session::SESSION_QR_INFO, Domain::Session),
    declared(session::SESSION_QR_CLEAR, Domain::Session),
    declared(session::SESSION_TUNNEL_PREPARE, Domain::Session),
    declared(session::SESSION_TUNNEL_STATUS, Domain::Session),
    declared(session::SESSION_TUNNEL_UNEXPOSE, Domain::Session),
    declared(session::SESSION_NETWORK_INFO, Domain::Session),
    declared(session::SESSION_SETTINGS_TTL_GET, Domain::Session),
    declared(session::SESSION_SETTINGS_TTL_SET, Domain::Session),
    declared(session::SESSION_AUTH_ROTATE_KEY, Domain::Session),
    declared(session::SESSION_AUTH_CENTER_STATUS, Domain::Session),
    declared(session::SESSION_RELAY_CONFIG, Domain::Session),
    declared(session::SESSION_RELAY_MIGRATION, Domain::Session),
    internal(
        session::SESSION_WS_CONTROL,
        Domain::Session,
        "WS 会话控制帧的内部转发入口，不面向用户与前端命令面",
        "宿主 /ws/event 控制帧与互调 api session-ws-control",
    ),
    // task
    internal(
        task::TASK_SCHEDULER_TICK,
        Domain::Task,
        "定时任务触发的调试直调入口，已由统一定时回调取代",
        "测试直调 / 调试",
    ),
    declared(task::TASK_CLEANUP_PROJECT_HOOKS, Domain::Task),
    declared(task::TASK_GET_STATUS, Domain::Task),
    declared(task::TASK_HISTORY_LIST, Domain::Task),
    declared(task::TASK_HISTORY_STATS, Domain::Task),
    declared(task::TASK_LOG_SESSION, Domain::Task),
    declared(task::TASK_RUNNING_SESSIONS, Domain::Task),
    declared(task::TASK_SET_PLATFORM, Domain::Task),
    declared(task::TASK_SET_AUTO_MODE, Domain::Task),
    declared(task::TASK_SESSION_SETTINGS, Domain::Task),
    declared(task::TASK_SUPPORTED_AGENTS, Domain::Task),
    declared(task::TASK_SESSION_CONFIGS, Domain::Task),
    declared(task::TASK_CONFIG_QUEUES_LIST, Domain::Task),
    declared(task::TASK_CONFIG_QUEUE_START, Domain::Task),
    declared(task::TASK_CONFIG_QUEUE_SET_AUTO, Domain::Task),
    declared(task::TASK_TARGETS, Domain::Task),
    declared(task::TASK_PRESET_LIST, Domain::Task),
    declared(task::TASK_PRESET_CREATE, Domain::Task),
    declared(task::TASK_PRESET_DELETE, Domain::Task),
    declared(task::TASK_PRESET_UPDATE, Domain::Task),
    declared(task::TASK_PRESET_ENQUEUE, Domain::Task),
    declared(task::TASK_PRESET_ENQUEUE_QUEUE, Domain::Task),
    declared(task::TASK_QUEUE_LIST, Domain::Task),
    declared(task::TASK_QUEUE_ADD, Domain::Task),
    declared(task::TASK_CREATE_AND_ENQUEUE, Domain::Task),
    declared(task::TASK_QUEUE_CANCEL, Domain::Task),
    declared(task::TASK_QUEUE_REMOVE, Domain::Task),
    declared(task::TASK_QUEUE_CLEAR, Domain::Task),
    declared(task::TASK_QUEUE_UPDATE, Domain::Task),
    declared(task::TASK_QUEUE_REORDER, Domain::Task),
    declared(task::TASK_SCHEDULED_LIST, Domain::Task),
    declared(task::TASK_SCHEDULED_CREATE, Domain::Task),
    declared(task::TASK_SCHEDULED_DELETE, Domain::Task),
    declared(task::TASK_SCHEDULED_RESET, Domain::Task),
    // project
    declared(project::PROJECT_CREATE, Domain::Project),
    declared(project::PROJECT_FILE_CONTENT, Domain::Project),
    declared(project::PROJECT_FILE_DIFF, Domain::Project),
    declared(project::PROJECT_FILE_STAT, Domain::Project),
    declared(project::PROJECT_FILE_TREE, Domain::Project),
    declared(project::PROJECT_GET, Domain::Project),
    declared(project::PROJECT_GIT_LOG, Domain::Project),
    declared(project::PROJECT_GIT_STATUS, Domain::Project),
    declared(project::PROJECT_LIST, Domain::Project),
    declared(project::PROJECT_OPEN, Domain::Project),
    declared(project::PROJECT_PICK_DIR, Domain::Project),
    declared(project::PROJECT_REMOVE, Domain::Project),
    declared(project::PROJECT_RENAME, Domain::Project),
    // code
    declared(code::CODE_OUTLINE, Domain::Code),
    declared(code::CODE_DEFINITION, Domain::Code),
    // run
    declared(run::RUN_AGENT_OPTIONS, Domain::Run),
    declared(run::RUN_AGENT_SET, Domain::Run),
    declared(run::RUN_EVENTS, Domain::Run),
    declared(run::RUN_DIAGNOSTICS, Domain::Run),
    declared(run::RUN_LIST, Domain::Run),
    declared(run::RUN_SEND, Domain::Run),
    declared(run::RUN_START, Domain::Run),
    // agent
    declared(agent::AGENT_ACP_STATE, Domain::Agent),
    declared(agent::AGENT_ACP_INSTALL, Domain::Agent),
    declared(agent::AGENT_ACP_SET_ENABLED, Domain::Agent),
    declared(agent::AGENT_ADD_CUSTOM_SOURCE, Domain::Agent),
    declared(agent::AGENT_ADD_USAGE_SOURCE, Domain::Agent),
    declared(agent::AGENT_ADD_USAGE_SOURCE_PATH, Domain::Agent),
    declared(agent::AGENT_APPLY_MIRROR, Domain::Agent),
    declared(agent::AGENT_APPLY_PROVIDER, Domain::Agent),
    declared(agent::AGENT_BOOTSTRAP_ENV, Domain::Agent),
    declared(agent::AGENT_CANCEL_BOOTSTRAP, Domain::Agent),
    declared(agent::AGENT_CANCEL_RUN, Domain::Agent),
    declared(agent::AGENT_CHECK_UPDATES, Domain::Agent),
    declared(agent::AGENT_CLEAR_USAGE_DATA, Domain::Agent),
    declared(agent::AGENT_DELETE_PRESET, Domain::Agent),
    declared(agent::AGENT_DELETE_SKILL, Domain::Agent),
    declared(agent::AGENT_DESCRIBE_INSTALL, Domain::Agent),
    declared(agent::AGENT_DETECT, Domain::Agent),
    declared(agent::AGENT_DISTRIBUTE_SKILL, Domain::Agent),
    declared(agent::AGENT_FETCH_MODELS, Domain::Agent),
    declared(agent::AGENT_GET_BACKUP_PLAN, Domain::Agent),
    declared(agent::AGENT_GET_BOOTSTRAP_STATE, Domain::Agent),
    declared(agent::AGENT_GET_INSTALL_STATE, Domain::Agent),
    declared(agent::AGENT_GET_PROVIDERS_STATE, Domain::Agent),
    declared(agent::AGENT_GET_RESUME_COMMAND, Domain::Agent),
    declared(agent::AGENT_GET_RESTORE_PLAN, Domain::Agent),
    declared(agent::AGENT_GET_RUN_OUTPUT, Domain::Agent),
    declared(agent::AGENT_GET_SKILLS_STATE, Domain::Agent),
    declared(agent::AGENT_GET_STATE, Domain::Agent),
    declared(agent::AGENT_GET_USAGE_STATE, Domain::Agent),
    declared(agent::AGENT_GET_USAGE_STATS, Domain::Agent),
    declared(agent::AGENT_IMPORT_PRESETS, Domain::Agent),
    declared(agent::AGENT_IMPORT_PROVIDERS, Domain::Agent),
    declared(agent::AGENT_IMPORT_SKILL, Domain::Agent),
    declared(agent::AGENT_INSTALL, Domain::Agent),
    declared(agent::AGENT_INSTALL_GITHUB_SKILL, Domain::Agent),
    declared(agent::AGENT_LIST_AGENTS, Domain::Agent),
    declared(agent::AGENT_LIST_USAGE_SESSIONS, Domain::Agent),
    declared(agent::AGENT_LIST_USAGE_SOURCES, Domain::Agent),
    declared(agent::AGENT_PICK_BACKUP_DIR, Domain::Agent),
    declared(agent::AGENT_PICK_RESTORE_FILE, Domain::Agent),
    declared(agent::AGENT_PICK_SOURCE_DIR, Domain::Agent),
    declared(agent::AGENT_READ_SKILL, Domain::Agent),
    declared(agent::AGENT_READ_USAGE_SESSION, Domain::Agent),
    declared(agent::AGENT_REMOVE_CUSTOM_SOURCE, Domain::Agent),
    declared(agent::AGENT_REMOVE_ENV, Domain::Agent),
    declared(agent::AGENT_REMOVE_USAGE_SOURCE, Domain::Agent),
    declared(agent::AGENT_REMOVE_USAGE_SOURCE_PATH, Domain::Agent),
    declared(agent::AGENT_REQUEST_AUTH, Domain::Agent),
    declared(agent::AGENT_RESTORE_NPMRC, Domain::Agent),
    declared(agent::AGENT_RUN_BACKUP, Domain::Agent),
    declared(agent::AGENT_RUN_RESTORE, Domain::Agent),
    declared(agent::AGENT_SAVE_PRESET, Domain::Agent),
    declared(agent::AGENT_SAVE_SKILL, Domain::Agent),
    declared(agent::AGENT_SCAN_SKILLS, Domain::Agent),
    declared(agent::AGENT_SCAN_USAGE, Domain::Agent),
    declared(agent::AGENT_SEARCH_SKILLS, Domain::Agent),
    declared(agent::AGENT_SPEED_TEST, Domain::Agent),
    declared(agent::AGENT_UNINSTALL, Domain::Agent),
    declared(agent::AGENT_PROFILE_LIST, Domain::Agent),
    declared(agent::AGENT_PROFILE_CREATE, Domain::Agent),
    declared(agent::AGENT_PROFILE_UPDATE, Domain::Agent),
    declared(agent::AGENT_PROFILE_DELETE, Domain::Agent),
    declared(agent::AGENT_PROFILE_USAGE, Domain::Agent),
    declared(agent::AGENT_PROFILE_OPTIONS, Domain::Agent),
    // orchestration
    declared(orchestration::ORCHESTRATION_META, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_LIST, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_GET, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_CREATE, Domain::Orchestration),
    declared(
        orchestration::ORCHESTRATION_CREATE_TASK,
        Domain::Orchestration,
    ),
    declared(orchestration::ORCHESTRATION_PLAN, Domain::Orchestration),
    declared(
        orchestration::ORCHESTRATION_UPDATE_PLAN,
        Domain::Orchestration,
    ),
    declared(orchestration::ORCHESTRATION_APPROVE, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_START, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_PAUSE, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_RESUME, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_CANCEL, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_DELETE, Domain::Orchestration),
    declared(
        orchestration::ORCHESTRATION_RETRY_NODE,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_SKIP_NODE,
        Domain::Orchestration,
    ),
    declared(orchestration::ORCHESTRATION_EVENTS, Domain::Orchestration),
    declared(
        orchestration::ORCHESTRATION_COMMAND_STATUS,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_WORKTREE_LIST,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_WORKTREE_DIFF,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_WORKTREE_CLEAN,
        Domain::Orchestration,
    ),
    declared(orchestration::ORCHESTRATION_INBOX, Domain::Orchestration),
    declared(
        orchestration::ORCHESTRATION_GATE_ANSWER,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_SET_GATE_POLICY,
        Domain::Orchestration,
    ),
    declared(orchestration::ORCHESTRATION_ROLLUP, Domain::Orchestration),
    declared(orchestration::ORCHESTRATION_EXPLAIN, Domain::Orchestration),
    declared(
        orchestration::ORCHESTRATION_SET_LIMITS,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_SET_SCHEDULING,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_CHECKPOINT_LIST,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_CHECKPOINT_DIFF,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_CHECKPOINT_ROLLBACK,
        Domain::Orchestration,
    ),
    declared(
        orchestration::ORCHESTRATION_WORKTREE_MERGE,
        Domain::Orchestration,
    ),
    internal(
        orchestration::ORCHESTRATION_TICK,
        Domain::Orchestration,
        "编排定时推进的调试直调入口，已由统一定时回调取代",
        "测试直调 / 调试",
    ),
    internal(
        orchestration::BEDCODE_TICK,
        Domain::Task,
        "宿主定时器回调的统一入口，同时驱动任务、编排与终端 drain 三路",
        "宿主定时器注册（tick::TICK_COMMAND）",
    ),
];

/// 改名兼容表的统一退役线；到线后条目必须删除。
pub(crate) const RETIRE_AFTER: &str = "apps-v0.1.0";

const fn alias(old: &'static str, new: &'static str) -> LegacyAlias {
    LegacyAlias {
        old,
        new,
        retire_after: RETIRE_AFTER,
    }
}

/// 改名兼容表：旧 id 转发到新实现，退役线到后清空。
pub(crate) const LEGACY_ALIASES: &[LegacyAlias] = &[
    alias("session.task.scheduler-tick", "task.scheduler-tick"),
    alias(
        "session.task.cleanup-project-hooks",
        "task.cleanup-project-hooks",
    ),
    alias("session.task.get-status", "task.get-status"),
    alias("session.task.history-list", "task.history-list"),
    alias("session.task.history-stats", "task.history-stats"),
    alias("session.task.log-session", "task.log-session"),
    alias("session.task.running-sessions", "task.running-sessions"),
    alias("session.task.set-platform", "task.set-platform"),
    alias("session.task.set-auto-mode", "task.set-auto-mode"),
    alias("session.task.session-settings", "task.session-settings"),
    alias("session.task.supported-agents", "task.supported-agents"),
    alias("session.task.session-configs", "task.session-configs"),
    alias("session.task.config-queues-list", "task.config-queues-list"),
    alias("session.task.config-queue-start", "task.config-queue-start"),
    alias(
        "session.task.config-queue-set-auto",
        "task.config-queue-set-auto",
    ),
    alias("session.task.targets", "task.targets"),
    alias("session.task.preset-list", "task.preset-list"),
    alias("session.task.preset-create", "task.preset-create"),
    alias("session.task.preset-delete", "task.preset-delete"),
    alias("session.task.preset-update", "task.preset-update"),
    alias("session.task.preset-enqueue", "task.preset-enqueue"),
    alias(
        "session.task.preset-enqueue-queue",
        "task.preset-enqueue-queue",
    ),
    alias("session.task.queue-list", "task.queue-list"),
    alias("session.task.queue-add", "task.queue-add"),
    alias("session.task.create-and-enqueue", "task.create-and-enqueue"),
    alias("session.task.queue-cancel", "task.queue-cancel"),
    alias("session.task.queue-remove", "task.queue-remove"),
    alias("session.task.queue-clear", "task.queue-clear"),
    alias("session.task.queue-update", "task.queue-update"),
    alias("session.task.queue-reorder", "task.queue-reorder"),
    alias("session.task.scheduled-list", "task.scheduled-list"),
    alias("session.task.scheduled-create", "task.scheduled-create"),
    alias("session.task.scheduled-delete", "task.scheduled-delete"),
    alias("session.task.scheduled-reset", "task.scheduled-reset"),
    alias("session.orchestration.tick", "orchestration.tick"),
];

/// 一级前缀 → 业务域。
pub(crate) fn domain_of(name: &str) -> Option<Domain> {
    let (prefix, _) = name.split_once('.')?;
    match prefix {
        "session" => Some(Domain::Session),
        "task" => Some(Domain::Task),
        "agent" => Some(Domain::Agent),
        "project" => Some(Domain::Project),
        "code" => Some(Domain::Code),
        "run" => Some(Domain::Run),
        "orchestration" => Some(Domain::Orchestration),
        _ => None,
    }
}

/// 旧 id 对应的兼容条目；未命中返回 `None`。
pub(crate) fn legacy_alias(name: &str) -> Option<&'static LegacyAlias> {
    LEGACY_ALIASES.iter().find(|alias| alias.old == name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn command_ids_are_unique() {
        let mut seen = HashSet::new();
        for spec in COMMANDS {
            assert!(seen.insert(spec.id), "duplicate command id: {}", spec.id);
        }
    }

    #[test]
    fn domain_of_routes_every_domain_and_transition_bridge() {
        assert_eq!(domain_of("session.status"), Some(Domain::Session));
        assert_eq!(domain_of("task.queue-add"), Some(Domain::Task));
        assert_eq!(domain_of("agent.detect"), Some(Domain::Agent));
        assert_eq!(domain_of("project.list"), Some(Domain::Project));
        assert_eq!(domain_of("code.outline"), Some(Domain::Code));
        assert_eq!(domain_of("run.start"), Some(Domain::Run));
        assert_eq!(domain_of("orchestration.plan"), Some(Domain::Orchestration));

        assert_eq!(
            domain_of(orchestration::ORCHESTRATION_TICK),
            Some(Domain::Orchestration)
        );
        assert_eq!(domain_of("foo.bar"), None);
        assert_eq!(domain_of("bedcode.tick"), None);
        assert_eq!(domain_of("session"), None);
    }
}
