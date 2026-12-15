//! `ws_terminal` 的搬运策略层。
//!
//! 字节搬运（读环 + 发帧）由宿主执行；本层只保留策略：订阅时给出起点与窗口参数、
//! 把客户端 ack 换算成环绝对偏移、环淘汰时按自己的协议重锚。
//!
//! 子模块只经 `super`（mod.rs 汇总面）取同目录实现，不直接引用兄弟文件。

#[cfg(target_arch = "wasm32")]
use super::{ring_resync_payload, send_binary, send_text, REPLAY_CLEAR_SEQUENCE};
use super::{Watermark, PARK_MAX_CYCLES};
use crate::output::{HIGH_WATER_BYTES, LOW_WATER_BYTES};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostLog, HostPtyStream};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 单次搬运窗口（与宿主单次拉取上限同值：更大也会被宿主钳位）
pub(crate) const STREAM_CHUNK_BYTES: u32 = 16 * 1024;

/// 无新字节时的宿主轮询间隔（毫秒）
pub(crate) const STREAM_POLL_MS: u64 = 10;

/// `attach` 的参数（camelCase JSON；未设置字段省略，宿主取默认）
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AttachConfig {
    pub(crate) from_offset: u64,
    pub(crate) chunk_bytes: u32,
    pub(crate) high_water_bytes: u64,
    pub(crate) low_water_bytes: u64,
    pub(crate) park_max_cycles: u32,
    pub(crate) poll_ms: u64,
}

impl AttachConfig {
    pub(crate) fn new(from_offset: u64) -> Self {
        Self {
            from_offset,
            chunk_bytes: STREAM_CHUNK_BYTES,
            high_water_bytes: HIGH_WATER_BYTES,
            low_water_bytes: LOW_WATER_BYTES,
            park_max_cycles: PARK_MAX_CYCLES,
            poll_ms: STREAM_POLL_MS,
        }
    }

    /// 序列化为 `attach` 的 config-json（键名与宿主反序列化逐字一致）
    pub(crate) fn to_json(&self) -> String {
        serde_json::json!({
            "fromOffset": self.from_offset,
            "chunkBytes": self.chunk_bytes,
            "highWaterBytes": self.high_water_bytes,
            "lowWaterBytes": self.low_water_bytes,
            "parkMaxCycles": self.park_max_cycles,
            "pollMs": self.poll_ms,
        })
        .to_string()
    }
}

/// 搬运状态快照（宿主 `status` 返回的 JSON）
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PumpStatus {
    pub(crate) stream_id: String,
    pub(crate) cursor: u64,
    pub(crate) pushed: u64,
    pub(crate) acked: u64,
    #[serde(default)]
    pub(crate) parked: bool,
    #[serde(default)]
    pub(crate) park_count: u64,
    #[serde(default)]
    pub(crate) unpark_count: u64,
    #[serde(default)]
    pub(crate) throttled_cycles: u64,
    #[serde(default)]
    pub(crate) forced_drains: u64,
    #[serde(default)]
    pub(crate) truncated: bool,
    #[serde(default)]
    pub(crate) gap_from: Option<u64>,
    #[serde(default)]
    pub(crate) block_start: Option<u64>,
    #[serde(default)]
    pub(crate) sent_bytes: u64,
    #[serde(default)]
    pub(crate) chunks: u64,
    #[serde(default)]
    pub(crate) send_failures: u32,
    #[serde(default)]
    pub(crate) dead: Option<String>,
}

/// 宿主搬运出口（wasm 走 [`HostStream`]；native 只做类型检查）
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) trait StreamPort {
    fn attach(
        &self,
        pty_id: &str,
        endpoint_id: &str,
        client_id: &str,
        config: &AttachConfig,
    ) -> Result<String, String>;
    fn ack(&self, stream_id: &str, acked_offset: u64) -> Result<(), String>;
    fn status(&self, stream_id: &str) -> Result<PumpStatus, String>;
    fn detach(&self, stream_id: &str) -> Result<(), String>;
}

/// 客户端本地计数 → 环绝对偏移（基准 = 客户端最近一次归零时的环游标）
pub(crate) fn acked_offset(base: u64, acked_local: u64) -> u64 {
    base.saturating_add(acked_local)
}

/// 环淘汰后的重锚动作（缺口范围来自宿主状态）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Recovery {
    /// 无需重锚
    None,
    /// 先发 `ring_resync` + 清屏，再从 `block_start` 重新 attach
    Resync { gap_from: u64, block_start: u64 },
}

/// 读状态决定是否需要重锚
pub(crate) fn decide_recovery(status: &PumpStatus) -> Recovery {
    if !status.truncated {
        return Recovery::None;
    }
    Recovery::Resync {
        gap_from: status.gap_from.unwrap_or(status.cursor),
        block_start: status.block_start.unwrap_or(status.cursor),
    }
}

/// 把宿主搬运流状态合并进插件策略态
///
/// cursor 推进到宿主已推送位置：退出尾帧与流异常重建都从这里续拉，不能停在
/// 订阅时的对齐起点（否则会把整段历史重发给客户端）。水位取 max，保证乱序 /
/// 宿主重启后不倒退。
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) fn merge_status(cursor: &mut u64, watermark: &mut Watermark, status: &PumpStatus) {
    *cursor = (*cursor).max(status.cursor);
    watermark.pushed = watermark.pushed.max(status.pushed);
    watermark.acked = watermark.acked.max(status.acked);
    watermark.parked = status.parked;
    watermark.park_count = status.park_count;
    watermark.unpark_count = status.unpark_count;
    watermark.throttled_cycles = status.throttled_cycles;
    watermark.forced_drains = status.forced_drains;
}

// ==================== wasm：宿主搬运出口 ====================

/// `StreamPort` 的 wasm 生产实现
#[cfg(target_arch = "wasm32")]
pub(crate) struct HostStream;

#[cfg(target_arch = "wasm32")]
impl StreamPort for HostStream {
    fn attach(
        &self,
        pty_id: &str,
        endpoint_id: &str,
        client_id: &str,
        config: &AttachConfig,
    ) -> Result<String, String> {
        WasmHost
            .pty_stream_attach(pty_id, endpoint_id, client_id, &config.to_json())
            .map_err(|e| format!("pty stream attach failed: {}", e.message))
    }

    fn ack(&self, stream_id: &str, acked_offset: u64) -> Result<(), String> {
        WasmHost
            .pty_stream_ack(stream_id, acked_offset)
            .map_err(|e| format!("pty stream ack failed: {}", e.message))
    }

    fn status(&self, stream_id: &str) -> Result<PumpStatus, String> {
        let raw = WasmHost
            .pty_stream_status(stream_id)
            .map_err(|e| format!("pty stream status failed: {}", e.message))?;
        serde_json::from_str(&raw).map_err(|e| format!("pty stream status 非法: {e}"))
    }

    fn detach(&self, stream_id: &str) -> Result<(), String> {
        WasmHost
            .pty_stream_detach(stream_id)
            .map_err(|e| format!("pty stream detach failed: {}", e.message))?;
        Ok(())
    }
}

// ==================== 连接级编排（live 模式） ====================

/// 一条 live 连接的策略推进结果
#[cfg(target_arch = "wasm32")]
pub(crate) struct LiveSync {
    pub(crate) stream_id: Option<String>,
    pub(crate) cursor: u64,
    pub(crate) watermark: Watermark,
    pub(crate) clear_pending: bool,
}

/// live 模式一轮：无流则建流；有流则读状态并在环淘汰时重锚
///
/// 宿主搬运流是数据面的唯一发送者；本函数只在**首轮**与**缺口**两种时刻调用宿主
/// 原语（建流 / 重锚），稳态轮次只有一次 `status` 查询。
#[cfg(target_arch = "wasm32")]
pub(crate) fn sync_live<S: StreamPort>(
    port: &S,
    endpoint_id: &str,
    client_id: &str,
    pty_id: &str,
    mut state: LiveSync,
) -> Result<LiveSync, (String, LiveSync)> {
    let Some(stream_id) = state.stream_id.clone() else {
        return attach_live(port, endpoint_id, client_id, pty_id, state);
    };

    let status = match port.status(&stream_id) {
        Ok(status) => status,
        Err(_) => {
            // 流句柄已不在（宿主侧回收 / 插件重启后的残留状态）：重建一条
            let _ = port.detach(&stream_id);
            state.stream_id = None;
            return attach_live(port, endpoint_id, client_id, pty_id, state);
        }
    };
    if let Some(dead) = &status.dead {
        let _ = port.detach(&stream_id);
        state.stream_id = None;
        return Err((format!("pty stream stopped: {dead}"), state));
    }

    match decide_recovery(&status) {
        Recovery::None => {
            merge_status(&mut state.cursor, &mut state.watermark, &status);
            Ok(state)
        }
        Recovery::Resync {
            gap_from,
            block_start,
        } => {
            // 旧流已因截断停住；先摘下句柄，后续任一发送失败都不会留下
            // 无人回收的宿主任务。客户端一旦收到 resync，插件基准必须同步
            // 前移，否则下一轮 ack 换算与客户端基准不一致。
            let _ = port.detach(&stream_id);
            state.stream_id = None;
            state.cursor = block_start;
            state.watermark.reanchor(block_start);
            if let Err(error) = send_text(
                endpoint_id,
                client_id,
                &ring_resync_payload(gap_from, block_start).to_string(),
            ) {
                return Err((error, state));
            }
            if let Err(error) = send_binary(endpoint_id, client_id, REPLAY_CLEAR_SEQUENCE) {
                return Err((error, state));
            }
            attach_live(port, endpoint_id, client_id, pty_id, state)
        }
    }
}

/// 建流：带内清屏必须先于首块数据，故先发清屏再 attach
#[cfg(target_arch = "wasm32")]
fn attach_live<S: StreamPort>(
    port: &S,
    endpoint_id: &str,
    client_id: &str,
    pty_id: &str,
    mut state: LiveSync,
) -> Result<LiveSync, (String, LiveSync)> {
    if state.clear_pending {
        if let Err(error) = send_binary(endpoint_id, client_id, REPLAY_CLEAR_SEQUENCE) {
            return Err((error, state));
        }
        state.clear_pending = false;
    }
    match port.attach(
        pty_id,
        endpoint_id,
        client_id,
        &AttachConfig::new(state.cursor),
    ) {
        Ok(stream_id) => {
            state.stream_id = Some(stream_id);
            Ok(state)
        }
        Err(error) => {
            state.stream_id = None;
            Err((error, state))
        }
    }
}
// ==================== 锁外副作用入口（frame 调用） ====================

/// 转发客户端确认（失败只留痕：宿主下轮 `status` 仍能看到真实水位）
#[cfg(target_arch = "wasm32")]
pub(crate) fn ack_stream(stream_id: &str, acked_offset: u64) {
    if let Err(e) = HostStream.ack(stream_id, acked_offset) {
        WasmHost.log_debug(&format!("ws terminal: {e}"));
    }
}

/// 停止一条搬运流（退订 / 重锚 / 断连）
#[cfg(target_arch = "wasm32")]
pub(crate) fn detach_stream(stream_id: &str) {
    if let Err(e) = HostStream.detach(stream_id) {
        WasmHost.log_warn(&format!("ws terminal: {e}"));
    }
}

/// 读一条流的状态（诊断面；失败返回 `None`，由调用方回退到本地水位）
#[cfg(target_arch = "wasm32")]
pub(crate) fn query_status(stream_id: &str) -> Option<PumpStatus> {
    HostStream.status(stream_id).ok()
}
