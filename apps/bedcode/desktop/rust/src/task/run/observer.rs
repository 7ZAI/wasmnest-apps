//! 观察器注册表与单节拍推进
//!
//! 观察器是进程内状态：每 tick 由既有 1s 定时域驱动，按游标轮转、受读取预算
//! 约束、单条失败隔离。注册表必须以 `run_id` 为键，tick 开头与权威行对账。

/// 单 tick 最多推进的执行记录数。
pub const MAX_OBSERVERS_PER_TICK: usize = 32;

/// tick 派生修复每轮最多处理的记录数。
pub const DERIVATION_REPAIR_LIMIT: usize = 16;
