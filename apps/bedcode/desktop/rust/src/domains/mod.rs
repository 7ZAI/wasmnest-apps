//! 业务域：按产品功能划分的领域模块。
//!
//! 每个子模块是一个独立业务域，只通过公开入口向 `entry` 层暴露能力。

pub(crate) mod agent;
pub mod code;
pub mod config;
pub(crate) mod device;
pub mod identity;
pub mod network;
pub(crate) mod orchestration;
pub mod run;
pub mod task;
pub mod terminal;
pub mod workspace;
