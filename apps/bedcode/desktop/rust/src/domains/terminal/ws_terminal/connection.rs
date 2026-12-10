//! `ws_terminal` 的 connection 职责。
//!
//! 子模块只经 `super`（mod.rs 汇总面）取同目录实现，不直接引用兄弟文件。

use super::Watermark;
#[cfg(target_arch = "wasm32")]
use super::{prepare_replay, REPLAY_CLEAR_SEQUENCE};
#[cfg(target_arch = "wasm32")]
use crate::lock::lock_or_recover;
#[cfg(target_arch = "wasm32")]
use std::sync::Mutex;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::HostLog;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 订阅模式：live = 每帧触发 drain + tick 兜底；poll = 仅在客户端 poll/ack 时拉
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) enum TerminalMode {
    Live,
    Poll,
}

/// 单条连接的终端订阅态（进程级；client_id 为注册表键 = 对端地址串）
#[derive(Debug, Clone)]
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) struct TerminalConnection {
    pub(crate) client_id: String,
    pub(crate) endpoint_id: String,
    /// 订阅的会话（None = 未订阅）
    pub(crate) session_id: Option<String>,
    /// 会话登记域解析出的 PTY 句柄（订阅时解析，会话重启后重订阅再解析）
    pub(crate) pty_id: Option<String>,
    /// 每连接独立输出游标（ring-fetch 的 from_offset 基准；也是搬运流的起点）
    pub(crate) cursor: u64,
    /// 宿主侧搬运流句柄（live 模式；`None` = 未建流 / poll 模式）
    pub(crate) stream_id: Option<String>,
    /// 交付水位（poll 模式由本插件记账；live 模式只保留 `base` 做 ack 换算，
    /// pushed / acked / 驻留计数以宿主搬运流状态为准）
    ///
    /// `Watermark` 是 Copy：drain 期间在局部副本上推进，轮末 / 早退时整体回写
    /// （**不跨宿主调用持锁**）。
    pub(crate) watermark: Watermark,
    /// 全新订阅的首拉待做「尾部裁剪 + 起点对齐」（issue #1 F3/F6）。
    /// 宿主 fetch 放在锁外的 [`prepare_replay`] 里做；无论成败都清标记，
    /// 只在订阅后的第一轮 drain 生效。
    pub(crate) replay_pending: bool,
    /// 本会话是 agent/TUI（差分全屏重绘）：重放**从环起点整段回放**，不裁尾巴。
    ///
    /// 差分 TUI 只在会话开始时发一次 `?1049h`（备用屏）/ `?7l`（关自动换行）/
    /// `2J`（清屏），之后是「基于上一帧的差分重绘」。从任意后缀切片重放会让
    /// 新 xterm 停在普通缓冲区、开启自动换行、缺半帧；之后 agent 的 diff 假设
    /// 客户端屏幕等于自己上一帧的屏幕，未被更新的错行永久保留、不自愈。
    /// 环上限 10 MiB 且 xterm scrollback 有限，整段回放的代价可接受。
    pub(crate) replay_from_start: bool,
    /// 首轮 drain 先下发 [`REPLAY_CLEAR_SEQUENCE`]（带内清屏）再送重放字节。
    /// 发送失败保持置位，下一轮重发（宁可多清一次，不可丢清屏）。
    pub(crate) replay_clear_pending: bool,
    pub(crate) mode: TerminalMode,
}

#[cfg(target_arch = "wasm32")]
pub(crate) static CONNECTIONS: Mutex<Vec<TerminalConnection>> = Mutex::new(Vec::new());

// ==================== 连接状态 ====================

/// 以锁内可变引用执行操作（不存在 → `None`；锁中毒 → 恢复内部值）。
///
/// wasm 单线程（同实例串行）：锁只作进程级静态表的互斥纪律，回调内不再嵌套
/// 取锁（发送等宿主调用不重入本表），闭包执行期间不会产生重入死锁。
///
/// 中毒（持锁期间 panic）按 [`crate::lock::lock_or_recover`] 的统一口径恢复，
/// **不**显性上抛：wasm 里 `expect` 是整插件 trap，比「连接表继续用」更糟。
#[cfg(target_arch = "wasm32")]
pub(crate) fn with_conn<R>(
    client_id: &str,
    f: impl FnOnce(&mut TerminalConnection) -> R,
) -> Option<R> {
    let mut table = lock_or_recover(&CONNECTIONS);
    let conn = table.iter_mut().find(|c| c.client_id == client_id)?;
    Some(f(conn))
}

/// 连接接入时登记空状态（client-connect 事件驱动；幂等）
#[cfg(target_arch = "wasm32")]
pub fn on_client_connect(client_id: &str, endpoint_id: &str) {
    let mut table = lock_or_recover(&CONNECTIONS);
    if !table.iter().any(|c| c.client_id == client_id) {
        table.push(TerminalConnection {
            client_id: client_id.to_string(),
            endpoint_id: endpoint_id.to_string(),
            session_id: None,
            pty_id: None,
            cursor: 0,
            stream_id: None,
            watermark: Watermark::default(),
            replay_pending: false,
            replay_from_start: false,
            replay_clear_pending: false,
            mode: TerminalMode::Live,
        });
    }
}

/// 连接断开：摘除该连接的订阅态（client-disconnect 事件驱动；幂等）
#[cfg(target_arch = "wasm32")]
pub fn on_client_disconnect(client_id: &str) {
    // 先摘连接、锁外停流：detach 是宿主调用（等待搬运任务退出），不能在锁内做
    let removed = {
        let mut table = lock_or_recover(&CONNECTIONS);
        table
            .iter()
            .position(|c| c.client_id == client_id)
            .map(|index| table.remove(index))
    };
    if let Some(conn) = removed {
        if let Some(stream_id) = &conn.stream_id {
            super::pump::detach_stream(stream_id);
        }
        tracing_dbg_disconnect(client_id);
    }
}

/// 插件停用：清空全部订阅态（不残留连接级任务/状态）
#[cfg(target_arch = "wasm32")]
pub fn purge_all() {
    // 只清连接表：搬运流的宿主侧回收由停用钩子完成（能力域在停用期把该插件
    // 全部流停掉），此处逐个 detach 会在关停路径上白等每条流的退出窗口。
    let count = {
        let mut table = lock_or_recover(&CONNECTIONS);
        let count = table.len();
        table.clear();
        count
    };
    if count > 0 {
        WasmHost.log_info(&format!("ws terminal: purged {count} connection(s)"));
    }
}

/// 调试留痕（断开清理）
#[cfg(target_arch = "wasm32")]
pub(crate) fn tracing_dbg_disconnect(client_id: &str) {
    WasmHost.log_debug(&format!(
        "ws terminal: connection state dropped (client_id={client_id})"
    ));
}

// ==================== 入站帧处理（events-ws 回调） ====================
