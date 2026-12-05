//! 任务域命令 id。
//!
//! 一级前缀固定为 `task`，动作段保持历史命名；常量名与前端引用不随 id 变化。

pub(crate) const TASK_SCHEDULER_TICK: &str = "task.scheduler-tick";
pub(crate) const TASK_CLEANUP_PROJECT_HOOKS: &str = "task.cleanup-project-hooks";
pub(crate) const TASK_GET_STATUS: &str = "task.get-status";
pub(crate) const TASK_HISTORY_LIST: &str = "task.history-list";
pub(crate) const TASK_HISTORY_STATS: &str = "task.history-stats";
pub(crate) const TASK_LOG_SESSION: &str = "task.log-session";
pub(crate) const TASK_RUNNING_SESSIONS: &str = "task.running-sessions";
pub(crate) const TASK_SET_PLATFORM: &str = "task.set-platform";
pub(crate) const TASK_SET_AUTO_MODE: &str = "task.set-auto-mode";
pub(crate) const TASK_SESSION_SETTINGS: &str = "task.session-settings";
pub(crate) const TASK_SUPPORTED_AGENTS: &str = "task.supported-agents";
pub(crate) const TASK_SESSION_CONFIGS: &str = "task.session-configs";
pub(crate) const TASK_CONFIG_QUEUES_LIST: &str = "task.config-queues-list";
pub(crate) const TASK_CONFIG_QUEUE_START: &str = "task.config-queue-start";
pub(crate) const TASK_CONFIG_QUEUE_SET_AUTO: &str = "task.config-queue-set-auto";
pub(crate) const TASK_TARGETS: &str = "task.targets";
pub(crate) const TASK_PRESET_LIST: &str = "task.preset-list";
pub(crate) const TASK_PRESET_CREATE: &str = "task.preset-create";
pub(crate) const TASK_PRESET_DELETE: &str = "task.preset-delete";
pub(crate) const TASK_PRESET_UPDATE: &str = "task.preset-update";
pub(crate) const TASK_PRESET_ENQUEUE: &str = "task.preset-enqueue";
pub(crate) const TASK_PRESET_ENQUEUE_QUEUE: &str = "task.preset-enqueue-queue";
pub(crate) const TASK_QUEUE_LIST: &str = "task.queue-list";
pub(crate) const TASK_QUEUE_ADD: &str = "task.queue-add";
pub(crate) const TASK_CREATE_AND_ENQUEUE: &str = "task.create-and-enqueue";
pub(crate) const TASK_QUEUE_CANCEL: &str = "task.queue-cancel";
pub(crate) const TASK_QUEUE_REMOVE: &str = "task.queue-remove";
pub(crate) const TASK_QUEUE_CLEAR: &str = "task.queue-clear";
pub(crate) const TASK_QUEUE_UPDATE: &str = "task.queue-update";
pub(crate) const TASK_QUEUE_REORDER: &str = "task.queue-reorder";
pub(crate) const TASK_SCHEDULED_LIST: &str = "task.scheduled-list";
pub(crate) const TASK_SCHEDULED_CREATE: &str = "task.scheduled-create";
pub(crate) const TASK_SCHEDULED_DELETE: &str = "task.scheduled-delete";
pub(crate) const TASK_SCHEDULED_RESET: &str = "task.scheduled-reset";
