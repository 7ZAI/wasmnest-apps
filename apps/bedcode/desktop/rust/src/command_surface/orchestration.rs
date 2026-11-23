//! 编排域命令 id。
//!
//! `ORCHESTRATION_TICK` 当前仍以历史形态 `session.orchestration.tick` 登记；常量名
//! 已按最终域固定，改名时只改常量值。

pub(crate) const ORCHESTRATION_META: &str = "orchestration.meta";
pub(crate) const ORCHESTRATION_LIST: &str = "orchestration.list";
pub(crate) const ORCHESTRATION_GET: &str = "orchestration.get";
pub(crate) const ORCHESTRATION_CREATE: &str = "orchestration.create";
pub(crate) const ORCHESTRATION_PLAN: &str = "orchestration.plan";
pub(crate) const ORCHESTRATION_UPDATE_PLAN: &str = "orchestration.update-plan";
pub(crate) const ORCHESTRATION_APPROVE: &str = "orchestration.approve";
pub(crate) const ORCHESTRATION_START: &str = "orchestration.start";
pub(crate) const ORCHESTRATION_PAUSE: &str = "orchestration.pause";
pub(crate) const ORCHESTRATION_RESUME: &str = "orchestration.resume";
pub(crate) const ORCHESTRATION_CANCEL: &str = "orchestration.cancel";
pub(crate) const ORCHESTRATION_RETRY_NODE: &str = "orchestration.retry-node";
pub(crate) const ORCHESTRATION_SKIP_NODE: &str = "orchestration.skip-node";
pub(crate) const ORCHESTRATION_EVENTS: &str = "orchestration.events";
pub(crate) const ORCHESTRATION_TICK: &str = "session.orchestration.tick";

/// 宿主统一定时回调的内部命令。
pub(crate) const BEDCODE_TICK: &str = "bedcode.tick";
