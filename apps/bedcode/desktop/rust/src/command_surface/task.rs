//! 任务域命令 id。
//!
//! 命令当前仍以历史形态 `session.task.*` 暴露；常量名已按最终域固定为 `TASK_*`，
//! 改名时只改常量值，调用点引用保持稳定。

pub(crate) const TASK_SCHEDULER_TICK: &str = "session.task.scheduler-tick";
pub(crate) const TASK_CLEANUP_PROJECT_HOOKS: &str = "session.task.cleanup-project-hooks";
pub(crate) const TASK_GET_STATUS: &str = "session.task.get-status";
pub(crate) const TASK_HISTORY_LIST: &str = "session.task.history-list";
pub(crate) const TASK_HISTORY_STATS: &str = "session.task.history-stats";
pub(crate) const TASK_LOG_SESSION: &str = "session.task.log-session";
pub(crate) const TASK_RUNNING_SESSIONS: &str = "session.task.running-sessions";
pub(crate) const TASK_SET_PLATFORM: &str = "session.task.set-platform";
pub(crate) const TASK_SET_AUTO_MODE: &str = "session.task.set-auto-mode";
pub(crate) const TASK_SESSION_SETTINGS: &str = "session.task.session-settings";
pub(crate) const TASK_SUPPORTED_AGENTS: &str = "session.task.supported-agents";
pub(crate) const TASK_SESSION_CONFIGS: &str = "session.task.session-configs";
pub(crate) const TASK_CONFIG_QUEUES_LIST: &str = "session.task.config-queues-list";
pub(crate) const TASK_CONFIG_QUEUE_START: &str = "session.task.config-queue-start";
pub(crate) const TASK_CONFIG_QUEUE_SET_AUTO: &str = "session.task.config-queue-set-auto";
pub(crate) const TASK_TARGETS: &str = "session.task.targets";
pub(crate) const TASK_PRESET_LIST: &str = "session.task.preset-list";
pub(crate) const TASK_PRESET_CREATE: &str = "session.task.preset-create";
pub(crate) const TASK_PRESET_DELETE: &str = "session.task.preset-delete";
pub(crate) const TASK_PRESET_UPDATE: &str = "session.task.preset-update";
pub(crate) const TASK_PRESET_ENQUEUE: &str = "session.task.preset-enqueue";
pub(crate) const TASK_PRESET_ENQUEUE_QUEUE: &str = "session.task.preset-enqueue-queue";
pub(crate) const TASK_QUEUE_LIST: &str = "session.task.queue-list";
pub(crate) const TASK_QUEUE_ADD: &str = "session.task.queue-add";
pub(crate) const TASK_CREATE_AND_ENQUEUE: &str = "session.task.create-and-enqueue";
pub(crate) const TASK_QUEUE_CANCEL: &str = "session.task.queue-cancel";
pub(crate) const TASK_QUEUE_REMOVE: &str = "session.task.queue-remove";
pub(crate) const TASK_QUEUE_CLEAR: &str = "session.task.queue-clear";
pub(crate) const TASK_QUEUE_UPDATE: &str = "session.task.queue-update";
pub(crate) const TASK_QUEUE_REORDER: &str = "session.task.queue-reorder";
pub(crate) const TASK_SCHEDULED_LIST: &str = "session.task.scheduled-list";
pub(crate) const TASK_SCHEDULED_CREATE: &str = "session.task.scheduled-create";
pub(crate) const TASK_SCHEDULED_DELETE: &str = "session.task.scheduled-delete";
pub(crate) const TASK_SCHEDULED_RESET: &str = "session.task.scheduled-reset";
