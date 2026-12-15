//! WS 终端流端点（websocket 业务下沉）。
//!
//! 客户端经 `/ws/plugin/com.wasmnest.bedcode/terminal` 直连；帧协议、回放游标、
//! ACK / 截断重同步 / 停止帧全部由本插件定义。
//!
//! 字节搬运分两层：**live 模式**的读环与二进制帧发送由宿主 `host-pty-stream`
//! 完成（插件只给起点 / 窗口参数，并处理 ack 换算与环淘汰重锚）；**poll 模式**
//! 仍由插件按客户端节奏拉取。文本控制帧两条路径都由插件发送。
//!
//! 实现按职责拆在 `watermark` / `connection` / `frame` / `drain` / `pump`，
//! 子模块之间只经本文件汇总导出，不互相引用。

mod connection;
mod drain;
mod frame;
mod pump;
mod watermark;

#[cfg(test)]
pub(crate) use crate::output::{HIGH_WATER_BYTES, LOW_WATER_BYTES};

#[cfg(target_arch = "wasm32")]
pub(crate) use connection::{with_conn, CONNECTIONS};
#[cfg(any(target_arch = "wasm32", test))]
#[allow(unused_imports)] // 跨 wasm / test 目标使用，clippy 单目标分析会误报
pub(crate) use connection::{TerminalConnection, TerminalMode};
#[cfg(target_arch = "wasm32")]
pub(crate) use drain::{drain_for, HostDrain};
#[cfg(test)]
pub(crate) use drain::{drain_round, DrainPort, DrainState};
#[cfg(test)]
pub(crate) use frame::{error_frame_json, TerminalError, TerminalFrame};
#[cfg(target_arch = "wasm32")]
pub(crate) use frame::{send_binary, send_text};
#[cfg(test)]
pub(crate) use frame::{ERR_CODE_OTHER, ERR_CODE_SESSION_MISSING};
#[cfg(target_arch = "wasm32")]
pub(crate) use watermark::{prepare_replay, probe_producer};
#[cfg(test)]
pub(crate) use watermark::{replay_align_skip, replay_tail_start, REPLAY_TAIL_BYTES};
pub(crate) use watermark::{ring_resync_payload, Gate, Watermark};
pub(crate) use watermark::{
    MAX_FETCHES_PER_CYCLE, MAX_FETCH_BYTES, PARK_MAX_CYCLES, REPLAY_CLEAR_SEQUENCE,
};

#[cfg(target_arch = "wasm32")]
pub use connection::{on_client_connect, on_client_disconnect, purge_all};
#[cfg(target_arch = "wasm32")]
pub use drain::{drain_all_on_tick, on_session_terminated, watermark_rows};
#[cfg(target_arch = "wasm32")]
pub use frame::on_client_message;
pub use watermark::WsWatermarkRow;

#[cfg(test)]
pub(crate) use pump::{
    acked_offset, decide_recovery, merge_status, STREAM_CHUNK_BYTES, STREAM_POLL_MS,
};
#[cfg(any(target_arch = "wasm32", test))]
pub(crate) use pump::{AttachConfig, PumpStatus, Recovery};

/// 端点路径（manifest `contributes.wsEndpoints` 声明，宿主注入命名空间段）
pub const ENDPOINT_PATH: &str = "terminal";

// ==================== native：wasm 专属路径为空实现 ====================

#[cfg(not(target_arch = "wasm32"))]
pub fn on_client_message(
    _endpoint_id: &str,
    _client_id: &str,
    _kind: &str,
    _payload: &[u8],
) -> anyhow::Result<()> {
    anyhow::bail!("ws terminal unavailable outside wasm runtime")
}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[cfg(not(target_arch = "wasm32"))]
pub fn on_client_connect(_client_id: &str, _endpoint_id: &str) {}

#[cfg(not(target_arch = "wasm32"))]
pub fn on_client_disconnect(_client_id: &str) {}

#[cfg(not(target_arch = "wasm32"))]
pub fn purge_all() {}

#[cfg(not(target_arch = "wasm32"))]
pub fn drain_all_on_tick() {}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[cfg(not(target_arch = "wasm32"))]
pub fn watermark_rows() -> Vec<WsWatermarkRow> {
    Vec::new()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn on_session_terminated(_session_id: &str, _reason: &str, _exit_code: Option<i32>) {}

#[cfg(test)]
mod tests;
