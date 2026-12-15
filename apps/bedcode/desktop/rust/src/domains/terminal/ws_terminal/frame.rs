//! `ws_terminal` 的 frame 职责。
//!
//! 子模块只经 `super`（mod.rs 汇总面）取同目录实现，不直接引用兄弟文件。

#[cfg(target_arch = "wasm32")]
use super::{
    drain_for, on_client_connect, prepare_replay, pump, with_conn, TerminalConnection,
    TerminalMode, Watermark,
};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostLog, HostPty, HostWebsocket};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 错误帧机器可读码：会话不存在（启动竞态 / 已停止）
///
/// **跨端只认这个字段**：移动端据此决定「计 strikes / 退避重试」。靠中文文案
/// 匹配时，桌面改一个字（英文 / i18n / 标点）就静默失效 → strikes 永远到不了
/// 上限 → 前端 3s 重试循环无限打，终端永久「重连中」。
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub const ERR_CODE_SESSION_MISSING: &str = "session_missing";

/// 错误帧机器可读码：其余一切（帧形状非法 / 未订阅 / 宿主调用失败）
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub const ERR_CODE_OTHER: &str = "other";

/// 入站帧处理错误：`code` 是跨端 wire 契约，`message` 仅供人读
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TerminalError {
    code: &'static str,
    message: String,
}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
impl TerminalError {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn other(message: impl Into<String>) -> Self {
        Self::new(ERR_CODE_OTHER, message)
    }
}

impl From<String> for TerminalError {
    fn from(message: String) -> Self {
        Self::other(message)
    }
}

/// 错误帧载荷（`code` 必须在：跨端行为不得绑在人类可读文案上）
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) fn error_frame_json(err: &TerminalError) -> String {
    serde_json::json!({ "type": "error", "code": err.code, "message": err.message }).to_string()
}

/// 一帧处理完后需要在**连接表锁外**执行的副作用
///
/// 搬运流是宿主侧任务：`ack` / `detach` 都是宿主调用，必须在锁外做（锁内只改连接
/// 状态），否则慢客户端的一次 detach 会把整张连接表卡住。
#[derive(Debug, Default, Clone, PartialEq, Eq)]
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) struct FrameActions {
    /// 需要推进一轮（订阅 / 重放 / 轮询；live 模式下由 `drain_for` 建流或查缺口）
    pub(crate) drain: bool,
    /// 转发给宿主搬运流的确认：`(stream_id, 环绝对偏移)`
    pub(crate) ack: Option<(String, u64)>,
    /// 需要在锁外停止的搬运流
    pub(crate) detach: Option<String>,
    /// 停流之后才发的文本回帧（`unsubscribed`）：先停流再确认，客户端不会在
    /// 「已退订」之后又收到一帧在途数据
    pub(crate) reply: Option<String>,
}

/// 帧 JSON 的词表（小写 `type` 字段；未知/畸形 → 显性 error 帧）
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) struct TerminalFrame {
    #[serde(rename = "type")]
    frame_type: String,
    #[serde(default)]
    session_id: Option<String>,
    #[serde(default)]
    pub(crate) mode: Option<String>,
    #[serde(default)]
    offset: Option<u64>,
    #[serde(default)]
    data: Option<String>,
}

/// 文本帧分派（订阅/退订/ack/resync/input/poll）——纯状态机，可 native 单测
///
/// 返回给调用方一个「是否需要 drain」标记（任何推进输出的帧之后都要 drain）。
#[cfg(target_arch = "wasm32")]
pub(crate) fn handle_text_frame(
    conn: &mut TerminalConnection,
    frame: &serde_json::Value,
) -> Result<FrameActions, TerminalError> {
    let parsed: TerminalFrame = serde_json::from_value(frame.clone())
        .map_err(|e| format!("invalid terminal frame: {e}"))?;
    match parsed.frame_type.as_str() {
        "subscribe" => {
            let session_id = parsed
                .session_id
                .filter(|s| !s.is_empty())
                .ok_or_else(|| TerminalError::other("subscribe: missing sessionId"))?;
            let record = crate::session::record_via_host(&session_id)?.ok_or_else(|| {
                TerminalError::new(
                    ERR_CODE_SESSION_MISSING,
                    format!("会话不存在：{session_id}"),
                )
            })?;
            let pty_id = record
                .pty_id
                .ok_or_else(|| TerminalError::other(format!("会话缺少 PTY 句柄：{session_id}")))?;
            let mode = match parsed.mode.as_deref() {
                Some("poll") => TerminalMode::Poll,
                _ => TerminalMode::Live,
            };
            // 回帧**先发后提交**：subscribed 发不出去（满邮箱）→ 连接留在未订阅态
            // （session_id 未设、水位未清）——客户端从未收到 subscribed，其本地
            // ack 基线未归零，若此时提交订阅态后续输出帧会对不上基线。
            // 发送成功才落状态（新订阅从头拉：历史 = 环驻留窗口内的字节；
            // 水位全归零：客户端收到 subscribed 时也把本地计数归零）
            let reply = serde_json::json!({ "type": "subscribed", "sessionId": session_id, "mode": if mode == TerminalMode::Live { "live" } else { "poll" } });
            send_text(&conn.endpoint_id, &conn.client_id, &reply.to_string())?;
            conn.session_id = Some(session_id);
            conn.pty_id = Some(pty_id);
            conn.cursor = 0;
            conn.watermark.reset();
            // 首轮 drain 前做「尾部窗口裁剪 + 起点对齐」（F3/F6）；宿主调用在
            // 锁外的 prepare_replay 里执行
            conn.replay_pending = true;
            // agent/TUI 会话整段回放（P0-2）：差分全屏重绘没有自洽的后缀切片
            conn.replay_from_start = record.agent_id.is_some();
            // 带内清屏（P0-3）：与重放字节同序，前端不再依赖带外事件清屏
            conn.replay_clear_pending = true;
            conn.mode = mode;
            conn.stream_id = None;
            Ok(FrameActions {
                drain: true,
                ..FrameActions::default()
            })
        }
        "unsubscribe" => {
            // 回帧改为**停流之后**再发（见 FrameActions::reply）：带外先停流，
            // 保证「已退订」之后不会再有一帧在途数据落到客户端
            let stream_id = conn.stream_id.take();
            conn.session_id = None;
            conn.pty_id = None;
            conn.cursor = 0;
            conn.replay_pending = false;
            conn.replay_from_start = false;
            conn.replay_clear_pending = false;
            Ok(FrameActions {
                detach: stream_id,
                reply: Some(serde_json::json!({ "type": "unsubscribed" }).to_string()),
                ..FrameActions::default()
            })
        }
        // 流控信号：客户端按 **xterm 解析完成水位**确认已消费的本地累计字节。
        //
        // 为什么强调「解析完成」：水位是上游放行的唯一依据——若客户端用「已接收」
        // 计数，WebView 解析落后时上游仍会全速下发，远端真实缓冲退化为对端
        // WebView 消息队列（背压名存实亡，2026-10-15 移动端修复）。
        //
        // offset 是**本地计数**（客户端在 `subscribed` / `ring_resync` 时归零），
        // 不是环绝对偏移——`Watermark::note_acked_local` 持 `base` 做换算。
        // ack 不推进游标（游标只由 ring-fetch 推进），只做两件事：
        // ① 推进已确认水位（让未确认窗口回落，解除抑制）；
        // ② 本身作为 drain 触发源（自时钟：每 64 KiB / 最迟 ~375 ms 一帧）。
        "ack" => {
            let offset = parsed
                .offset
                .ok_or_else(|| TerminalError::other("ack: missing offset"))?;
            // 本地计数 → 环绝对偏移的换算留在插件侧（宿主只收绝对水位）
            let absolute = pump::acked_offset(conn.watermark.base, offset);
            conn.watermark.note_acked_local(offset);
            let ack = conn.stream_id.as_ref().map(|id| (id.clone(), absolute));
            Ok(FrameActions {
                // poll 模式没有搬运流：ack 之后仍要自己拉一轮
                drain: conn.mode == TerminalMode::Poll,
                ack,
                ..FrameActions::default()
            })
        }
        // 客户端已清屏重锚：游标置为客户端给的新基准（ring_resync 后的续拉点）
        "resync" => {
            let offset = parsed
                .offset
                .ok_or_else(|| TerminalError::other("resync: missing offset"))?;
            conn.cursor = offset;
            conn.watermark.reanchor(offset);
            // 客户端重锚：旧搬运流的基准已失效，交给下一轮 drain 重建
            let detach = conn.stream_id.take();
            Ok(FrameActions {
                drain: true,
                detach,
                ..FrameActions::default()
            })
        }
        "input" => {
            let data = parsed
                .data
                .ok_or_else(|| TerminalError::other("input: missing data"))?;
            let pty_id = conn
                .pty_id
                .clone()
                .ok_or_else(|| TerminalError::other("input: 未订阅会话"))?;
            WasmHost.pty_write(&pty_id, data.as_bytes()).map_err(|e| {
                TerminalError::other(format!("host pty write failed: {}", e.message))
            })?;
            // live 模式的回显由宿主搬运流推送；poll 模式仍需自己拉一轮
            Ok(FrameActions {
                drain: conn.mode == TerminalMode::Poll,
                ..FrameActions::default()
            })
        }
        "poll" => Ok(FrameActions {
            drain: true,
            ..FrameActions::default()
        }),
        other => Err(TerminalError::other(format!(
            "unknown terminal frame type: {other}"
        ))),
    }
}

/// 二进制帧 = 原始输入字节（可含控制字符）→ 直写 PTY（特殊键由插件 keys.rs
/// 翻译，但客户端也可直接发送原始控制字节；这里不做二次解释）
#[cfg(target_arch = "wasm32")]
pub(crate) fn handle_binary_frame(
    conn: &mut TerminalConnection,
    payload: &[u8],
) -> Result<FrameActions, TerminalError> {
    let pty_id = conn
        .pty_id
        .clone()
        .ok_or_else(|| TerminalError::other("binary input: 未订阅会话"))?;
    WasmHost
        .pty_write(&pty_id, payload)
        .map_err(|e| TerminalError::other(format!("host pty write failed: {}", e.message)))?;
    Ok(FrameActions {
        drain: conn.mode == TerminalMode::Poll,
        ..FrameActions::default()
    })
}

/// events-ws 服务端域回调（声明端点 `terminal` 的入站帧）——宿主只转原始帧
#[cfg(target_arch = "wasm32")]
pub fn on_client_message(
    endpoint_id: &str,
    client_id: &str,
    kind: &str,
    payload: &[u8],
) -> anyhow::Result<()> {
    // 未登记连接（如 auth 事件先于 client-connect 投递的竞态）→ 惰性登记
    if with_conn(client_id, |_| ()).is_none() {
        on_client_connect(client_id, endpoint_id);
    }
    // 重复订阅：先停旧流再回 subscribed（顺序 = 停流 → 回帧 → 建新流）。
    // 旧流的字节属于上一个会话，不能落到新订阅的重放序列里。
    if kind == "text" {
        let text = String::from_utf8_lossy(payload);
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
            if value.get("type").and_then(|v| v.as_str()) == Some("subscribe") {
                let previous = with_conn(client_id, |conn| conn.stream_id.take()).flatten();
                if let Some(previous) = previous {
                    pump::detach_stream(&previous);
                }
            }
        }
    }
    let actions = with_conn(client_id, |conn| {
        let result = match kind {
            "text" => {
                let text = String::from_utf8_lossy(payload);
                match serde_json::from_str::<serde_json::Value>(&text) {
                    Ok(frame) => handle_text_frame(conn, &frame),
                    Err(e) => Err(TerminalError::other(format!("terminal frame 非 JSON: {e}"))),
                }
            }
            "binary" => handle_binary_frame(conn, payload),
            other => Err(TerminalError::other(format!("unknown frame kind: {other}"))),
        };
        match result {
            Ok(actions) => actions,
            Err(e) => {
                let _ = send_text(endpoint_id, client_id, &error_frame_json(&e));
                FrameActions::default()
            }
        }
    })
    .unwrap_or_default();
    // 锁外：宿主搬运副作用（确认 / 停止）
    if let Some((stream_id, acked)) = &actions.ack {
        pump::ack_stream(stream_id, *acked);
    }
    if let Some(stream_id) = &actions.detach {
        pump::detach_stream(stream_id);
    }
    if let Some(reply) = &actions.reply {
        // 停流已发生，回帧失败只能留痕（客户端会按超时重试退订/重订阅）
        if let Err(e) = send_text(endpoint_id, client_id, reply) {
            WasmHost.log_warn(&format!(
                "ws terminal: unsubscribed 回帧发送失败（client_id={client_id}）: {e}"
            ));
        }
    }
    if actions.drain {
        // 首拉（subscribe 后第一轮）：先把重放窗口裁到尾部并对齐起点
        prepare_replay(client_id);
        drain_for(endpoint_id, client_id).map_err(anyhow::Error::msg)?;
    }
    Ok(())
}

// ==================== 输出泵（有界 drain） ====================

/// 探测环生产端累计偏移（宿主只暴露 `fetch`，没有水位查询接口）。
///
/// 语义依据（宿主 `pty_ring_fetch`）：`fetch(offset)` 在 `offset ≥ max_offset`
/// 时返回 `Ok(None)`，否则返回 `Some`（含「游标落后于驻留起点」的 truncated 块）。
/// 因此用「指数扩张找上界 + 二分找边界」即可，约 `2·log2(环字节数)` 次宿主调用、
/// 每次 1 字节（10 MiB 环约 13 次），不必为拿一个偏移把整个环拉一遍。
///
/// 返回 `None` = 探测失败（宿主错误 / 溢出），调用方放弃裁剪、按原样从游标回放。

// ==================== 发送工具 ====================

#[cfg(target_arch = "wasm32")]
pub(crate) fn send_text(endpoint_id: &str, client_id: &str, text: &str) -> Result<(), String> {
    WasmHost
        .ws_send_text_to_client(endpoint_id, client_id, text)
        .map_err(|e| format!("ws terminal: send-text-to-client failed: {}", e.message))
}

/// 二进制帧出口（语法控制序列 / 重放数据；与文本帧共用同一客户端出站队列）
#[cfg(target_arch = "wasm32")]
pub(crate) fn send_binary(endpoint_id: &str, client_id: &str, data: &[u8]) -> Result<(), String> {
    WasmHost
        .ws_send_binary_to_client(endpoint_id, client_id, data)
        .map_err(|e| format!("ws terminal: send-binary-to-client failed: {}", e.message))
}
