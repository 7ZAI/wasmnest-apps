//! 证据模型与仲裁
//!
//! 四类证据（信号 / 屏幕 / 退出 / 存活）在这里统一盖章与收敛。观测时刻由插件
//! 侧单调水位决定，不采信 agent 自报的时钟序；仲裁顺序固定为
//! 「可证实退出 > 更晚证据 > authoritative > 屏幕 > 静默兜底」。

pub use super::model::{RunState, VerdictSource};

/// 观测时刻的最小推进量（毫秒）。同一毫秒内的多次观测也严格递增。
pub const WATERMARK_TICK_MS: u64 = 1;
