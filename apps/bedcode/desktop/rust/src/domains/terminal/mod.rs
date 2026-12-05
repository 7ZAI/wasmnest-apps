//! 终端域：会话、启动编排、终端输出与 WebSocket 终端协议。

pub(crate) mod actions;
pub(crate) mod launch;
pub(crate) mod output;
pub mod session;

pub(crate) mod ws_control;
pub mod ws_events;
pub(crate) mod ws_terminal;
