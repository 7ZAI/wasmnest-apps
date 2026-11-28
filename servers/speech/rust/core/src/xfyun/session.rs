//! 讯飞实时语音转写（RTASR）会话编排：started 确认、binary 直发、收尾窗与终态决策
//!
//! 宿主副作用全部经 [`Transport`] 注入，因此本模块可在无宿主、无网络的环境
//! 下用假的传输与假时钟完整回归。全程单连接：建立后不再重连，收尾只发一次
//! 结束帧。

use std::collections::VecDeque;
use std::fmt;

use crate::error::{Result, SpeechError};

use super::auth::{build_connect_url, map_handshake_params, md5_hex_lower, signa, utc_ts_from_ms};
use super::error_map::map_provider_code;
use super::frames::{
    extract_sentences, parse_event, FrameSplitter, RtasrAction, SentenceExtraction,
    RTASR_END_FRAME_PAYLOAD,
};
use super::limits::{
    RTASR_FINISH_WAIT_MS, RTASR_MAX_PARSE_FAILURES, RTASR_MAX_QUEUE_BYTES, RTASR_SILENCE_MS,
    RTASR_STARTED_WAIT_MS,
};
use super::merge::RtasrMerge;
pub use super::state::SessionPhase;
use super::state::{advance, SessionEvent, TransitionError};

/// 会话需要的宿主 WebSocket 能力
///
/// trait 不提供 text 发送：上行只允许 binary 裸 PCM 与结束帧。
pub trait Transport {
    /// 建立连接并返回句柄（同步完成握手）
    fn connect(&mut self, url: &str, timeout_secs: Option<u64>) -> Result<String>;
    /// 发送 binary 帧
    fn send_binary(&mut self, handle: &str, payload: &[u8]) -> Result<()>;
    /// 关闭连接（幂等）
    fn close(&mut self, handle: &str);
    /// 查询连接是否仍打开
    fn is_connected(&self, handle: &str) -> bool;
}

/// 会话配置（含凭据，`Debug` 只输出长度）
pub struct SessionConfig {
    /// `wss://` 端点
    pub endpoint: String,
    /// 讯飞 APPID
    pub app_id: String,
    /// 讯飞 APIKey
    pub api_key: String,
    /// `auto` / `zh` / `en`
    pub language: String,
    /// 握手超时
    pub connect_timeout_secs: Option<u64>,
}

impl SessionConfig {
    /// 以 10 秒握手超时构造
    pub fn new(
        endpoint: impl Into<String>,
        app_id: impl Into<String>,
        api_key: impl Into<String>,
        language: impl Into<String>,
    ) -> Self {
        Self {
            endpoint: endpoint.into(),
            app_id: app_id.into(),
            api_key: api_key.into(),
            language: language.into(),
            connect_timeout_secs: Some(10),
        }
    }
}

impl fmt::Debug for SessionConfig {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SessionConfig")
            .field("endpoint", &self.endpoint)
            .field("app_id_len", &self.app_id.len())
            .field("api_key_len", &self.api_key.len())
            .field("language", &self.language)
            .field("connect_timeout_secs", &self.connect_timeout_secs)
            .finish()
    }
}

/// 一次 pump 的结果
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PumpReport {
    /// 本次成功发送的帧数
    pub frames_sent: usize,
    /// 本次成功发送的 PCM 字节
    pub bytes_sent: u64,
    /// 仍未发送的 PCM 字节
    pub queued: usize,
    /// 当前阶段
    pub phase: SessionPhase,
    /// 是否遇到发送队列满（背压）
    pub queue_full: bool,
    /// 时钟是否不可信
    pub clock_untrusted: bool,
}

/// 一帧结果处理后的视图
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrameReport {
    /// 当前阶段
    pub phase: SessionPhase,
    /// 当前完整文本
    pub text: String,
    /// 已定稿段拼接
    pub committed_text: String,
    /// 未定稿尾串拼接
    pub tentative_text: String,
    /// 文本版本号
    pub seq: u64,
    /// 本帧因更大序号定稿而被清理的未定稿段数量
    pub dropped_interim_segments: u32,
    /// 结束帧是否已发出
    pub final_sent: bool,
    /// 解析可容忍告警
    pub warning: Option<String>,
}

/// 收尾结果
#[derive(Debug, Clone)]
pub struct FinishReport {
    /// 当前阶段（`Finalizing` 表示收尾窗未结束，继续 tick）
    pub phase: SessionPhase,
    /// 已收文本
    pub text: String,
    /// 已定稿段拼接
    pub committed_text: String,
    /// 未定稿尾串拼接
    pub tentative_text: String,
    /// 已用时间
    pub elapsed_ms: u64,
    /// 首个根因
    pub error: Option<SpeechError>,
}

/// 会话快照
#[derive(Debug, Clone)]
pub struct SessionReport {
    /// 当前阶段
    pub phase: SessionPhase,
    /// 已收文本
    pub text: String,
    /// 已定稿段拼接
    pub committed_text: String,
    /// 未定稿尾串拼接
    pub tentative_text: String,
    /// 文本版本号
    pub seq: u64,
    /// 因更大序号定稿而清理的未定稿段累计数量
    pub dropped_interim_segments: u32,
    /// 累计音频字节
    pub audio_bytes: u64,
    /// 首个根因
    pub error: Option<SpeechError>,
}

/// 会话失败（首个根因）
#[derive(Debug, Clone)]
pub struct SessionFailure {
    /// 失败时的阶段
    pub phase: SessionPhase,
    /// 首个根因
    pub error: SpeechError,
}

/// 会话编排器
pub struct SessionEngine {
    config: SessionConfig,
    phase: SessionPhase,
    handle: Option<String>,
    splitter: FrameSplitter,
    queue: VecDeque<Vec<u8>>,
    final_sent: bool,
    entered_streaming: bool,
    merge: RtasrMerge,
    parse_failures: usize,
    audio_bytes: u64,
    last_now_ms: u64,
    started_ms: u64,
    started_wait_started_ms: u64,
    last_activity_ms: u64,
    finalize_started_ms: u64,
    finished_ms: Option<u64>,
    activity_pending: bool,
    queue_full: bool,
    clock_untrusted: bool,
    error: Option<SpeechError>,
}

impl SessionEngine {
    /// 新建会话（尚未建连）
    pub fn new(config: SessionConfig) -> Self {
        Self {
            config,
            phase: SessionPhase::Idle,
            handle: None,
            splitter: FrameSplitter::new(),
            queue: VecDeque::new(),
            final_sent: false,
            entered_streaming: false,
            merge: RtasrMerge::new(),
            parse_failures: 0,
            audio_bytes: 0,
            last_now_ms: 0,
            started_ms: 0,
            started_wait_started_ms: 0,
            last_activity_ms: 0,
            finalize_started_ms: 0,
            finished_ms: None,
            activity_pending: false,
            queue_full: false,
            clock_untrusted: false,
            error: None,
        }
    }

    /// 当前阶段
    pub fn phase(&self) -> SessionPhase {
        self.phase
    }

    /// 当前连接句柄
    pub fn handle(&self) -> Option<&str> {
        self.handle.as_deref()
    }

    /// 累计音频字节
    pub fn audio_bytes(&self) -> u64 {
        self.audio_bytes
    }

    /// 文本版本号
    pub fn seq(&self) -> u64 {
        self.merge.seq()
    }

    /// 首个根因
    pub fn error(&self) -> Option<&SpeechError> {
        self.error.as_ref()
    }

    /// 尚未发送的 PCM 字节
    pub fn queued_bytes(&self) -> usize {
        self.queue.iter().map(Vec::len).sum()
    }

    /// 当前完整文本
    pub fn text(&self) -> String {
        self.merge.text()
    }

    /// 已定稿段拼接
    pub fn committed_text(&self) -> String {
        self.merge.committed_text()
    }

    /// 未定稿尾串拼接
    pub fn tentative_text(&self) -> String {
        self.merge.tentative_text()
    }

    /// 会话快照
    pub fn report(&self) -> SessionReport {
        SessionReport {
            phase: self.phase,
            text: self.text(),
            committed_text: self.committed_text(),
            tentative_text: self.tentative_text(),
            seq: self.seq(),
            dropped_interim_segments: self.merge.dropped_interim_segments(),
            audio_bytes: self.audio_bytes,
            error: self.error.clone(),
        }
    }

    /// 签名建连；成功后停在 Connecting 等 started，失败立即终态不重试
    pub fn start(&mut self, transport: &mut dyn Transport, now_ms: u64) -> Result<()> {
        self.last_now_ms = now_ms;
        self.apply_event(SessionEvent::ConnectRequested)?;
        let ts = match utc_ts_from_ms(now_ms) {
            Ok(ts) => ts,
            Err(error) => {
                self.clock_untrusted = true;
                self.fail(error.clone());
                return Err(error);
            }
        };
        let params = match map_handshake_params(&self.config.language) {
            Ok(params) => params,
            Err(error) => {
                self.fail(error.clone());
                return Err(error);
            }
        };
        let base = md5_hex_lower(&format!("{}{ts}", self.config.app_id));
        let signature = signa(&self.config.api_key, &base);
        let url = match build_connect_url(
            &self.config.endpoint,
            &self.config.app_id,
            ts,
            &signature,
            &params,
        ) {
            Ok(url) => url,
            Err(error) => {
                self.fail(error.clone());
                return Err(error);
            }
        };
        match transport.connect(&url, self.config.connect_timeout_secs) {
            Ok(handle) => {
                self.handle = Some(handle);
                self.apply_event(SessionEvent::Connected)?;
                self.started_ms = now_ms;
                self.started_wait_started_ms = now_ms;
                self.last_activity_ms = now_ms;
                Ok(())
            }
            Err(error) => {
                self.fail(error.clone());
                Err(error)
            }
        }
    }

    /// 追加 PCM 并按 1 280 B 切帧；started 前只进有界队列，确认后再发送
    pub fn feed_audio(
        &mut self,
        pcm: &[u8],
        transport: &mut dyn Transport,
        now_ms: u64,
    ) -> PumpReport {
        self.last_now_ms = now_ms;
        if !matches!(
            self.phase,
            SessionPhase::Connecting | SessionPhase::Streaming
        ) {
            return self.pump_report(0, 0);
        }
        if self.phase == SessionPhase::Streaming {
            self.last_activity_ms = now_ms;
            self.activity_pending = false;
        }
        for frame in self.splitter.push(pcm) {
            self.audio_bytes += frame.len() as u64;
            self.queue.push_back(frame);
        }
        if self.queued_bytes() > RTASR_MAX_QUEUE_BYTES {
            let bytes = self.queued_bytes();
            self.queue_full = true;
            self.fail(SpeechError::AudioTooLarge {
                bytes,
                limit: RTASR_MAX_QUEUE_BYTES,
            });
            self.close_handle(transport);
            return self.pump_report(0, 0);
        }
        self.pump_inner(transport, 52)
    }

    /// 继续发送排队帧
    pub fn pump(&mut self, transport: &mut dyn Transport, budget: usize) -> PumpReport {
        let report = self.pump_inner(transport, budget);
        self.send_end_if_drained(transport);
        report
    }

    /// 下行帧入口：started 确认 / result 合并 / error 映射
    pub fn on_frame(&mut self, payload: &[u8]) -> FrameReport {
        self.activity_pending = true;
        if self.phase.is_terminal() {
            return self.frame_report(0, None);
        }
        match parse_event(payload) {
            Err(error) => self.fail(error),
            Ok(event) => {
                if event.code != "0" || event.action == RtasrAction::Error {
                    self.fail(map_provider_code(&event.code));
                } else if event.action == RtasrAction::Started {
                    if self.phase == SessionPhase::Connecting {
                        self.entered_streaming = true;
                        if let Ok(next) = advance(self.phase, SessionEvent::StartedReceived) {
                            self.phase = next;
                        }
                    }
                } else if event.action == RtasrAction::Result
                    && matches!(
                        self.phase,
                        SessionPhase::Streaming | SessionPhase::Finalizing
                    )
                {
                    let (warning, dropped_interim_segments) = match event.data {
                        Some(data) => match extract_sentences(&data) {
                            SentenceExtraction::Sentences(sentences) => {
                                self.parse_failures = 0;
                                let outcome = self.merge.apply_sentences(&sentences);
                                (outcome.warning, outcome.dropped_interim_segments)
                            }
                            SentenceExtraction::NoText => {
                                (Some("rtasr result carried no text".to_string()), 0)
                            }
                            SentenceExtraction::Malformed => {
                                self.register_parse_failure();
                                (Some("rtasr result frame is malformed".to_string()), 0)
                            }
                        },
                        None => {
                            self.register_parse_failure();
                            (Some("rtasr result frame is missing data".to_string()), 0)
                        }
                    };
                    let _ = self.apply_event(SessionEvent::ResultAccepted {
                        seq: self.merge.seq(),
                    });
                    return self.frame_report(dropped_interim_segments, warning);
                }
            }
        }
        self.frame_report(0, None)
    }

    /// flush 余量 → 发结束帧（单次守卫）→ Finalizing + 启动收尾窗
    pub fn finish(&mut self, transport: &mut dyn Transport, now_ms: u64) -> FinishReport {
        self.last_now_ms = now_ms;
        if self.phase.is_terminal() {
            return self.finish_report();
        }
        if self.phase == SessionPhase::Connecting {
            self.fail(SpeechError::ProviderError(
                "finish requested before started confirmation".to_string(),
            ));
            self.close_handle(transport);
            return self.finish_report();
        }
        if self.phase == SessionPhase::Streaming {
            if let Some(tail) = self.splitter.flush() {
                self.audio_bytes += tail.len() as u64;
                self.queue.push_back(tail);
            }
            if let Ok(next) = advance(self.phase, SessionEvent::StopRequested) {
                self.phase = next;
                self.finalize_started_ms = now_ms;
            }
        }
        if self.phase == SessionPhase::Finalizing {
            let _ = self.pump_inner(transport, usize::MAX);
            self.send_end_if_drained(transport);
        }
        self.finish_report()
    }

    /// 主动放弃：尽力发结束帧并关闭连接
    pub fn abort(&mut self, transport: &mut dyn Transport) {
        if self.phase.is_terminal() {
            self.close_handle(transport);
            return;
        }
        if self.entered_streaming {
            if let Some(handle) = self.handle.clone() {
                let _ = transport.send_binary(&handle, RTASR_END_FRAME_PAYLOAD);
            }
        }
        self.close_handle(transport);
        self.phase = SessionPhase::Cancelled;
        self.finished_ms = Some(self.last_now_ms);
    }

    /// 周期检查：连接活性、started 等待、静默、收尾窗
    pub fn tick(&mut self, now_ms: u64, transport: &mut dyn Transport) -> Option<SessionFailure> {
        self.last_now_ms = now_ms;
        if self.activity_pending {
            self.activity_pending = false;
            self.last_activity_ms = now_ms;
        }
        if self.phase.is_terminal() {
            return None;
        }
        if let Some(handle) = self.handle.clone() {
            if !transport.is_connected(&handle) {
                if self.phase == SessionPhase::Finalizing {
                    // Finalizing 下无异常信号（非终态即无 error）→ 服务端正常收尾
                    if let Ok(next) = advance(self.phase, SessionEvent::ServerClosed) {
                        self.phase = next;
                        self.finished_ms = Some(now_ms);
                    }
                } else {
                    self.fail(SpeechError::Network("websocket closed".to_string()));
                }
                self.close_handle(transport);
                return self.failure();
            }
        }
        if self.phase == SessionPhase::Connecting
            && now_ms.saturating_sub(self.started_wait_started_ms) >= RTASR_STARTED_WAIT_MS
        {
            self.fail(SpeechError::ProviderError(
                "started confirmation timeout; no audio was sent".to_string(),
            ));
            self.close_handle(transport);
            return self.failure();
        }
        match self.phase {
            SessionPhase::Streaming
                if now_ms.saturating_sub(self.last_activity_ms) >= RTASR_SILENCE_MS =>
            {
                // 静默走 finish 同路径：发送成功进收尾窗，失败即 network
                let _ = self.finish(transport, now_ms);
            }
            SessionPhase::Finalizing => {
                let _ = self.pump_inner(transport, 128);
                self.send_end_if_drained(transport);
                if now_ms.saturating_sub(self.finalize_started_ms) >= RTASR_FINISH_WAIT_MS {
                    if self.queued_bytes() > 0 {
                        self.fail(SpeechError::ProviderError(
                            "audio queue did not drain before finalization timeout".to_string(),
                        ));
                    } else if let Ok(next) = advance(self.phase, SessionEvent::FinalWindowElapsed) {
                        self.phase = next;
                        self.finished_ms = Some(now_ms);
                    }
                    self.close_handle(transport);
                }
            }
            _ => {}
        }
        self.failure()
    }

    /// 终态时关闭连接（回调侧没有传输句柄时由插件调用）
    pub fn close_if_terminal(&mut self, transport: &mut dyn Transport) {
        if self.phase.is_terminal() {
            self.close_handle(transport);
        }
    }

    fn pump_inner(&mut self, transport: &mut dyn Transport, budget: usize) -> PumpReport {
        self.queue_full = false;
        let mut frames_sent = 0usize;
        let mut bytes_sent = 0u64;
        if matches!(
            self.phase,
            SessionPhase::Streaming | SessionPhase::Finalizing
        ) {
            while frames_sent < budget {
                let Some(frame) = self.queue.pop_front() else {
                    break;
                };
                let frame_bytes = frame.len();
                let Some(handle) = self.handle.clone() else {
                    self.fail(SpeechError::Internal(
                        "missing websocket handle".to_string(),
                    ));
                    self.queue.push_front(frame);
                    break;
                };
                match transport.send_binary(&handle, &frame) {
                    Ok(()) => {
                        frames_sent += 1;
                        bytes_sent += frame_bytes as u64;
                        self.last_activity_ms = self.last_now_ms;
                        self.activity_pending = false;
                        let _ = self.apply_event(SessionEvent::AudioSent {
                            bytes: frame_bytes as u64,
                        });
                    }
                    Err(error) => {
                        self.queue.push_front(frame);
                        if is_queue_full(&error) {
                            self.queue_full = true;
                            break;
                        }
                        self.fail(error);
                        self.close_handle(transport);
                        break;
                    }
                }
            }
        }
        self.pump_report(frames_sent, bytes_sent)
    }

    fn send_end_if_drained(&mut self, transport: &mut dyn Transport) {
        if self.phase != SessionPhase::Finalizing || self.final_sent || self.queued_bytes() > 0 {
            return;
        }
        let Some(handle) = self.handle.clone() else {
            self.fail(SpeechError::Internal(
                "missing websocket handle".to_string(),
            ));
            return;
        };
        match transport.send_binary(&handle, RTASR_END_FRAME_PAYLOAD) {
            Ok(()) => self.final_sent = true,
            Err(error) => {
                self.fail(error);
                self.close_handle(transport);
            }
        }
    }

    fn register_parse_failure(&mut self) {
        self.parse_failures += 1;
        if self.parse_failures >= RTASR_MAX_PARSE_FAILURES {
            self.fail(SpeechError::ProtocolMismatch(
                "consecutive result frames could not be parsed".to_string(),
            ));
        }
    }

    fn apply_event(&mut self, event: SessionEvent) -> Result<()> {
        match advance(self.phase, event) {
            Ok(next) => {
                self.phase = next;
                Ok(())
            }
            Err(error) => Err(transition_error(error)),
        }
    }

    fn fail(&mut self, error: SpeechError) {
        if self.error.is_none() {
            self.error = Some(error);
        }
        self.phase = SessionPhase::Failed;
        self.finished_ms = Some(self.last_now_ms);
    }

    fn close_handle(&mut self, transport: &mut dyn Transport) {
        if let Some(handle) = self.handle.take() {
            transport.close(&handle);
        }
    }

    fn failure(&self) -> Option<SessionFailure> {
        if self.phase == SessionPhase::Failed {
            self.error.clone().map(|error| SessionFailure {
                phase: self.phase,
                error,
            })
        } else {
            None
        }
    }

    fn pump_report(&self, frames_sent: usize, bytes_sent: u64) -> PumpReport {
        PumpReport {
            frames_sent,
            bytes_sent,
            queued: self.queued_bytes(),
            phase: self.phase,
            queue_full: self.queue_full,
            clock_untrusted: self.clock_untrusted,
        }
    }

    fn frame_report(&self, dropped_interim_segments: u32, warning: Option<String>) -> FrameReport {
        FrameReport {
            phase: self.phase,
            text: self.text(),
            committed_text: self.committed_text(),
            tentative_text: self.tentative_text(),
            seq: self.seq(),
            dropped_interim_segments,
            final_sent: self.final_sent,
            warning,
        }
    }

    fn finish_report(&self) -> FinishReport {
        FinishReport {
            phase: self.phase,
            text: self.text(),
            committed_text: self.committed_text(),
            tentative_text: self.tentative_text(),
            elapsed_ms: self
                .finished_ms
                .unwrap_or(self.last_now_ms)
                .saturating_sub(self.started_ms),
            error: self.error.clone(),
        }
    }
}

fn is_queue_full(error: &SpeechError) -> bool {
    let message = error.to_string().to_ascii_lowercase();
    message.contains("queue full") || message.contains("queue_full")
}

fn transition_error(error: TransitionError) -> SpeechError {
    SpeechError::Internal(format!("session transition: {error}"))
}

#[cfg(test)]
mod tests {
    use std::collections::{HashSet, VecDeque};

    use super::*;

    const NOW: u64 = 1_700_000_000_000;

    struct MockTransport {
        next: usize,
        connected: HashSet<String>,
        sent: Vec<(String, Vec<u8>)>,
        closes: Vec<String>,
        connects: usize,
        fail_connect: Option<SpeechError>,
        fail_send: VecDeque<SpeechError>,
    }

    impl MockTransport {
        fn new() -> Self {
            Self {
                next: 0,
                connected: HashSet::new(),
                sent: Vec::new(),
                closes: Vec::new(),
                connects: 0,
                fail_connect: None,
                fail_send: VecDeque::new(),
            }
        }

        fn binaries(&self) -> Vec<&[u8]> {
            self.sent
                .iter()
                .map(|(_, payload)| payload.as_slice())
                .collect()
        }

        fn sent_on(&self, handle: &str) -> usize {
            self.sent
                .iter()
                .filter(|(sent_handle, _)| sent_handle == handle)
                .count()
        }
    }

    impl Transport for MockTransport {
        fn connect(&mut self, _url: &str, _timeout_secs: Option<u64>) -> Result<String> {
            self.connects += 1;
            if let Some(error) = self.fail_connect.take() {
                return Err(error);
            }
            let handle = format!("wsc-test-{}", self.next);
            self.next += 1;
            self.connected.insert(handle.clone());
            Ok(handle)
        }

        fn send_binary(&mut self, handle: &str, payload: &[u8]) -> Result<()> {
            if let Some(error) = self.fail_send.pop_front() {
                return Err(error);
            }
            if !self.connected.contains(handle) {
                return Err(SpeechError::Network("not connected".to_string()));
            }
            self.sent.push((handle.to_string(), payload.to_vec()));
            Ok(())
        }

        fn close(&mut self, handle: &str) {
            self.closes.push(handle.to_string());
            self.connected.remove(handle);
        }

        fn is_connected(&self, handle: &str) -> bool {
            self.connected.contains(handle)
        }
    }

    fn config() -> SessionConfig {
        SessionConfig::new(
            "wss://rtasr.xfyun.cn/v1/ws",
            "appid123",
            "abcdefghijklmnopqrstuvwxyz012345",
            "zh",
        )
    }

    fn started_frame() -> Vec<u8> {
        br#"{"action":"started","code":"0","sid":"session-1"}"#.to_vec()
    }

    /// 构造单句 result 帧载荷（data 为字符串化 JSON，句子序号在顶层）
    fn result_payload(segments: &[(u32, u8, &str)]) -> Vec<u8> {
        let (seg_id, sentence_type, text) = segments.first().copied().unwrap_or((0, 1, ""));
        let st = serde_json::json!({
            "type": sentence_type.to_string(),
            "rt": [{ "ws": [{ "cw": [{ "w": text }] }] }],
        });
        let data = serde_json::json!({ "cn": { "st": st }, "seg_id": seg_id });
        serde_json::json!({
            "action": "result",
            "code": "0",
            "sid": "session-1",
            "data": serde_json::to_string(&data).unwrap(),
        })
        .to_string()
        .into_bytes()
    }

    fn empty_result_payload() -> Vec<u8> {
        let data = serde_json::json!({
            "cn": { "st": { "type": "1", "rt": [] } },
            "seg_id": 0,
        });
        serde_json::json!({
            "action": "result",
            "code": "0",
            "sid": "session-1",
            "data": serde_json::to_string(&data).unwrap(),
        })
        .to_string()
        .into_bytes()
    }

    fn missing_seg_id_payload() -> Vec<u8> {
        let data = serde_json::json!({
            "cn": {
                "st": {
                    "type": "1",
                    "rt": [{ "ws": [{ "cw": [{ "w": "x" }] }] }],
                },
            },
        });
        serde_json::json!({
            "action": "result",
            "code": "0",
            "sid": "session-1",
            "data": serde_json::to_string(&data).unwrap(),
        })
        .to_string()
        .into_bytes()
    }

    fn start_confirmed(engine: &mut SessionEngine, transport: &mut MockTransport) {
        engine.start(transport, NOW).unwrap();
        engine.on_frame(&started_frame());
        assert_eq!(engine.phase(), SessionPhase::Streaming);
    }

    #[test]
    fn start_stops_in_connecting_and_sends_nothing() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        engine.start(&mut transport, NOW).unwrap();
        assert_eq!(engine.phase(), SessionPhase::Connecting);
        assert_eq!(transport.connects, 1);
        assert!(engine.handle().is_some());
        assert!(transport.sent.is_empty());
    }

    #[test]
    fn start_url_carries_signed_query() {
        let mut engine = SessionEngine::new(config());
        // MockTransport 不记录 url，用自定义包装记录一次
        struct UrlCapture {
            inner: MockTransport,
            urls: Vec<String>,
        }
        impl Transport for UrlCapture {
            fn connect(&mut self, url: &str, timeout_secs: Option<u64>) -> Result<String> {
                self.urls.push(url.to_string());
                self.inner.connect(url, timeout_secs)
            }
            fn send_binary(&mut self, handle: &str, payload: &[u8]) -> Result<()> {
                self.inner.send_binary(handle, payload)
            }
            fn close(&mut self, handle: &str) {
                self.inner.close(handle)
            }
            fn is_connected(&self, handle: &str) -> bool {
                self.inner.is_connected(handle)
            }
        }
        let mut capture = UrlCapture {
            inner: MockTransport::new(),
            urls: Vec::new(),
        };
        engine.start(&mut capture, NOW).unwrap();
        let urls = capture.urls;
        assert_eq!(urls.len(), 1);
        let url = &urls[0];
        assert!(
            url.starts_with("wss://rtasr.xfyun.cn/v1/ws?appid=appid123&ts=1700000000&signa="),
            "{url}"
        );
        assert!(url.contains("&lang=cn&punc=1"), "{url}");
    }

    #[test]
    fn untrusted_clock_fails_closed_without_connect() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        let error = engine.start(&mut transport, 0).unwrap_err();
        assert_eq!(error.kind(), "provider-not-configured");
        assert_eq!(transport.connects, 0);
        assert_eq!(engine.phase(), SessionPhase::Failed);
    }

    #[test]
    fn started_confirmation_advances_to_streaming_and_sends_raw_pcm() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        let report = engine.feed_audio(&vec![3u8; 2_560], &mut transport, NOW);
        assert_eq!(report.frames_sent, 2);
        assert_eq!(report.queued, 0);
        let payloads = transport.binaries();
        assert_eq!(payloads.len(), 2);
        assert!(payloads.iter().all(|payload| payload.len() == 1_280));
        assert!(payloads
            .iter()
            .all(|payload| payload.iter().all(|&b| b == 3)));
        assert_eq!(engine.audio_bytes(), 2_560);
    }

    #[test]
    fn feed_audio_before_started_is_buffered_and_sent_after_confirmation() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        engine.start(&mut transport, NOW).unwrap();
        let report = engine.feed_audio(&vec![0u8; 8_000], &mut transport, NOW);
        assert_eq!(report.frames_sent, 0);
        assert_eq!(report.queued, 7_680);
        assert_eq!(engine.audio_bytes(), 7_680);
        assert!(transport.sent.is_empty());

        engine.on_frame(&started_frame());
        let report = engine.pump(&mut transport, 16);
        assert_eq!(report.frames_sent, 6);
        assert_eq!(report.queued, 0);
        assert_eq!(engine.audio_bytes(), 7_680);
        assert!(transport.sent.iter().all(|(_, bytes)| bytes.len() == 1_280));

        engine.finish(&mut transport, NOW + 10);
        assert_eq!(engine.audio_bytes(), 8_000);
        assert_eq!(transport.sent_on(engine.handle().unwrap()), 8);
        assert_eq!(
            transport.binaries().last().copied(),
            Some(RTASR_END_FRAME_PAYLOAD)
        );
    }

    #[test]
    fn pre_started_queue_overflow_fails_visibly_and_closes_socket() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        engine.start(&mut transport, NOW).unwrap();
        let report = engine.feed_audio(
            &vec![0u8; RTASR_MAX_QUEUE_BYTES + 1_280],
            &mut transport,
            NOW,
        );
        assert!(report.queue_full);
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert_eq!(engine.error().unwrap().kind(), "audio-too-large");
        assert!(transport.sent.is_empty());
        assert_eq!(transport.closes.len(), 1);
    }

    #[test]
    fn started_timeout_fails_without_sending_audio() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        engine.start(&mut transport, NOW).unwrap();
        engine.feed_audio(&vec![0u8; 1_280], &mut transport, NOW);
        let failure = engine
            .tick(NOW + RTASR_STARTED_WAIT_MS, &mut transport)
            .expect("started timeout must be reported");
        assert_eq!(failure.error.kind(), "provider-error");
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert!(transport.sent.is_empty());
        assert_eq!(transport.closes.len(), 1);
    }

    #[test]
    fn connect_failure_is_terminal_and_not_retried() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        transport.fail_connect = Some(SpeechError::Network("dns".to_string()));
        let error = engine.start(&mut transport, NOW).unwrap_err();
        assert_eq!(error.kind(), "network");
        assert_eq!(transport.connects, 1);
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert_eq!(engine.report().error.unwrap().kind(), "network");
    }

    #[test]
    fn error_frame_maps_to_kind_and_keeps_partial_text() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(&result_payload(&[(0, 1, "今天")]));
        engine.on_frame(br#"{"action":"error","code":"10105","desc":"appid invalid"}"#);
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert_eq!(engine.error().unwrap().kind(), "auth-failed");
        assert_eq!(engine.text(), "今天");
    }

    #[test]
    fn result_frames_merge_and_bump_seq() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        let first = engine.on_frame(&result_payload(&[(0, 1, "今天天")]));
        assert_eq!(first.text, "今天天");
        assert_eq!(first.seq, 1);
        let second = engine.on_frame(&result_payload(&[(0, 0, "今天天气")]));
        assert_eq!(second.text, "今天天气");
        assert_eq!(second.seq, 2);
        engine.on_frame(&result_payload(&[(1, 1, "不错")]));
        let third = engine.on_frame(&result_payload(&[(0, 0, "今天天气")]));
        assert_eq!(third.text, "今天天气不错");
        assert_eq!(third.seq, 3);
    }

    #[test]
    fn finish_sends_end_frame_once_and_window_elapsed_completes() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.feed_audio(&vec![0u8; 2_560], &mut transport, NOW);
        engine.on_frame(&result_payload(&[(0, 1, "你好")]));
        let report = engine.finish(&mut transport, NOW + 100);
        assert_eq!(report.phase, SessionPhase::Finalizing);
        assert_eq!(report.text, "你好");
        assert!(report.error.is_none());
        let last = transport.binaries().pop().unwrap().to_vec();
        assert_eq!(last, RTASR_END_FRAME_PAYLOAD);
        // 重复 finish 不再发结束帧（单次守卫）
        engine.finish(&mut transport, NOW + 200);
        assert_eq!(transport.sent_on(engine.handle().unwrap()), 3);
        // 收尾窗结束 → completed
        assert!(engine
            .tick(NOW + 100 + RTASR_FINISH_WAIT_MS, &mut transport)
            .is_none());
        assert_eq!(engine.phase(), SessionPhase::Completed);
    }

    #[test]
    fn finish_waits_for_queued_audio_before_sending_end_frame() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        for _ in 0..2 {
            transport
                .fail_send
                .push_back(SpeechError::Network("ws send queue full".to_string()));
        }
        let report = engine.feed_audio(&vec![0u8; 8_000], &mut transport, NOW);
        assert!(report.queue_full);
        let report = engine.finish(&mut transport, NOW + 10);
        assert_eq!(report.phase, SessionPhase::Finalizing);
        assert!(!report.error.is_some());
        assert!(engine.queued_bytes() > 0);
        assert!(!transport.binaries().contains(&RTASR_END_FRAME_PAYLOAD));
        assert_eq!(
            transport.fail_send.len(),
            0,
            "queued={}, phase={:?}",
            engine.queued_bytes(),
            engine.phase()
        );

        let report = engine.pump(&mut transport, 16);
        assert_eq!(
            report.queued,
            0,
            "phase={:?}, sent={}",
            report.phase,
            transport.sent.len()
        );
        assert_eq!(
            transport.binaries().last().copied(),
            Some(RTASR_END_FRAME_PAYLOAD)
        );
    }

    #[test]
    fn abort_after_terminal_failure_still_closes_socket() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        let handle = engine.handle().unwrap().to_string();
        engine.on_frame(br#"{"action":"error","code":"10105","desc":"appid invalid"}"#);
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert!(transport.connected.contains(&handle));
        engine.abort(&mut transport);
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert!(!transport.connected.contains(&handle));
        assert_eq!(transport.closes, vec![handle]);
    }

    #[test]
    fn finish_before_started_fails() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        engine.start(&mut transport, NOW).unwrap();
        let report = engine.finish(&mut transport, NOW + 10);
        assert_eq!(report.phase, SessionPhase::Failed);
        assert_eq!(report.error.unwrap().kind(), "provider-error");
        assert!(transport.sent.is_empty());
        assert_eq!(transport.closes.len(), 1);
    }

    #[test]
    fn send_failure_fails_and_keeps_partial_text() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(&result_payload(&[(0, 1, "今天")]));
        transport
            .fail_send
            .push_back(SpeechError::Network("send reset".to_string()));
        engine.feed_audio(&vec![0u8; 1_280], &mut transport, NOW);
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert_eq!(engine.error().unwrap().kind(), "network");
        assert_eq!(engine.text(), "今天");
        assert_eq!(transport.closes.len(), 1);
    }

    #[test]
    fn queue_full_keeps_frames_for_the_next_drive() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        transport
            .fail_send
            .push_back(SpeechError::Network("ws send queue full".to_string()));
        let first = engine.feed_audio(&vec![0u8; 8_000], &mut transport, NOW);
        assert!(first.queue_full);
        assert_eq!(first.frames_sent, 0);
        assert_eq!(first.queued, 7_680);
        assert_eq!(engine.phase(), SessionPhase::Streaming);
        let second = engine.pump(&mut transport, 16);
        assert_eq!(second.frames_sent, 6);
        assert_eq!(second.queued, 0);
        assert!(!second.queue_full);
    }

    #[test]
    fn silence_triggers_finish_path_and_sends_end_frame() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.feed_audio(&vec![0u8; 1_280], &mut transport, NOW);
        assert!(engine
            .tick(NOW + RTASR_SILENCE_MS, &mut transport)
            .is_none());
        assert_eq!(engine.phase(), SessionPhase::Finalizing);
        let last = transport.binaries().pop().unwrap().to_vec();
        assert_eq!(last, RTASR_END_FRAME_PAYLOAD);
        // 收尾窗内继续收 result
        engine.on_frame(&result_payload(&[(0, 1, "残余")]));
        assert_eq!(engine.text(), "残余");
        // 窗结束 → completed
        assert!(engine
            .tick(
                NOW + RTASR_SILENCE_MS + RTASR_FINISH_WAIT_MS,
                &mut transport
            )
            .is_none());
        assert_eq!(engine.phase(), SessionPhase::Completed);
        assert_eq!(engine.text(), "残余");
    }

    #[test]
    fn server_close_in_finalizing_completes_with_text() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(&result_payload(&[(0, 1, "今天")]));
        engine.finish(&mut transport, NOW + 100);
        let handle = engine.handle().unwrap().to_string();
        transport.connected.remove(&handle);
        assert!(engine.tick(NOW + 150, &mut transport).is_none());
        assert_eq!(engine.phase(), SessionPhase::Completed);
        assert_eq!(engine.text(), "今天");
        assert!(transport.closes.contains(&handle));
    }

    #[test]
    fn connection_lost_in_streaming_fails_with_partial_text() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(&result_payload(&[(0, 1, "今天")]));
        engine.feed_audio(&vec![0u8; 1_280], &mut transport, NOW);
        let handle = engine.handle().unwrap().to_string();
        transport.connected.remove(&handle);
        let failure = engine
            .tick(NOW + 1, &mut transport)
            .expect("closed connection must fail");
        assert_eq!(failure.error.kind(), "network");
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert_eq!(engine.text(), "今天");
        assert!(transport.closes.contains(&handle));
    }

    #[test]
    fn consecutive_parse_failures_kill_session_after_threshold() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        let dirty = br#"{"action":"result","code":"0","data":"not json"}"#.to_vec();
        for _ in 0..(RTASR_MAX_PARSE_FAILURES - 1) {
            engine.on_frame(&dirty);
            assert_eq!(engine.phase(), SessionPhase::Streaming);
        }
        engine.on_frame(&dirty);
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert_eq!(engine.error().unwrap().kind(), "protocol-mismatch");
    }

    #[test]
    fn parse_failures_reset_on_a_good_frame() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        let dirty = br#"{"action":"result","code":"0","data":"not json"}"#.to_vec();
        for _ in 0..(RTASR_MAX_PARSE_FAILURES - 1) {
            engine.on_frame(&dirty);
        }
        engine.on_frame(&result_payload(&[(0, 1, "好了")]));
        for _ in 0..(RTASR_MAX_PARSE_FAILURES - 1) {
            engine.on_frame(&dirty);
            assert_eq!(engine.phase(), SessionPhase::Streaming);
        }
        engine.on_frame(&dirty);
        assert_eq!(engine.phase(), SessionPhase::Failed);
    }

    #[test]
    fn malformed_frame_is_immediate_protocol_mismatch() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(b"not json");
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert_eq!(engine.error().unwrap().kind(), "protocol-mismatch");
    }

    #[test]
    fn ninety_second_session_stays_on_one_connection_with_continuous_text() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        let first_handle = engine.handle().unwrap().to_string();
        // 90 s 时间轴：每秒喂 32 000 B（1 s 音频）并收一次 result，周期 tick
        for second in 0..90u64 {
            let now = NOW + second * 1_000;
            engine.feed_audio(&vec![7u8; 32_000], &mut transport, now);
            engine.on_frame(&result_payload(&[(0, 1, "字")]));
            assert!(engine.tick(now + 250, &mut transport).is_none());
            assert_eq!(engine.phase(), SessionPhase::Streaming);
        }
        assert_eq!(engine.handle().unwrap(), first_handle);
        assert_eq!(transport.connects, 1);
        assert_eq!(engine.audio_bytes(), 90 * 32_000);
        assert_eq!(engine.text(), "字");
        // 用户停止 → 收尾窗 → completed，仍单连接
        engine.finish(&mut transport, NOW + 90_000);
        assert!(engine
            .tick(NOW + 90_000 + RTASR_FINISH_WAIT_MS, &mut transport)
            .is_none());
        assert_eq!(engine.phase(), SessionPhase::Completed);
        assert_eq!(transport.connects, 1);
        assert_eq!(transport.closes.len(), 1);
    }

    #[test]
    fn finish_after_soft_limit_completes_on_the_same_connection() {
        // 模拟插件在软上限到点按用户停止同路径调用 finish
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(&result_payload(&[(0, 1, "长会话")]));
        engine.feed_audio(&vec![0u8; 1_280], &mut transport, NOW);
        let report = engine.finish(&mut transport, NOW + 600_000);
        assert_eq!(report.phase, SessionPhase::Finalizing);
        assert!(engine
            .tick(NOW + 600_000 + RTASR_FINISH_WAIT_MS, &mut transport)
            .is_none());
        assert_eq!(engine.phase(), SessionPhase::Completed);
        assert_eq!(engine.text(), "长会话");
        assert_eq!(transport.connects, 1);
    }

    #[test]
    fn first_failure_root_cause_is_never_overwritten() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(br#"{"action":"error","code":"10105","desc":"first cause"}"#);
        engine.on_frame(br#"{"action":"error","code":"37005","desc":"second cause"}"#);
        assert_eq!(engine.error().unwrap().kind(), "auth-failed");
        assert!(engine.error().unwrap().to_string().contains("10105"));
    }

    #[test]
    fn abort_closes_connection_and_marks_cancelled() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.feed_audio(&vec![0u8; 1_280], &mut transport, NOW);
        let handle = engine.handle().unwrap().to_string();
        engine.abort(&mut transport);
        assert_eq!(engine.phase(), SessionPhase::Cancelled);
        assert!(transport.closes.contains(&handle));
        assert!(engine.report().error.is_none());
        // 取消不写记录、不保留错误；再次 abort 无副作用
        engine.abort(&mut transport);
        assert_eq!(engine.phase(), SessionPhase::Cancelled);
    }

    #[test]
    fn abort_before_started_skips_end_frame() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        engine.start(&mut transport, NOW).unwrap();
        engine.abort(&mut transport);
        assert_eq!(engine.phase(), SessionPhase::Cancelled);
        assert!(transport.sent.is_empty());
        assert_eq!(transport.closes.len(), 1);
    }

    #[test]
    fn no_text_frames_do_not_fail_or_clear_text() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        let first = engine.on_frame(&result_payload(&[(0, 1, "今天")]));
        assert_eq!(first.seq, 1);
        for _ in 0..10 {
            let report = engine.on_frame(&empty_result_payload());
            assert_eq!(report.phase, SessionPhase::Streaming);
            assert_eq!(report.text, "今天");
            assert_eq!(report.seq, 1);
            assert!(report.warning.is_some());
        }
        assert_eq!(engine.phase(), SessionPhase::Streaming);
        assert_eq!(engine.text(), "今天");
    }

    #[test]
    fn no_text_does_not_bump_seq() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(&result_payload(&[(0, 1, "你好")]));
        let before = engine.seq();
        engine.on_frame(&empty_result_payload());
        assert_eq!(engine.seq(), before);
        assert_eq!(engine.text(), "你好");
    }

    #[test]
    fn malformed_frames_fail_after_threshold_and_keep_text() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(&result_payload(&[(0, 1, "今天天气")]));
        for _ in 0..(RTASR_MAX_PARSE_FAILURES - 1) {
            engine.on_frame(&missing_seg_id_payload());
            assert_eq!(engine.phase(), SessionPhase::Streaming);
        }
        engine.on_frame(&missing_seg_id_payload());
        assert_eq!(engine.phase(), SessionPhase::Failed);
        assert_eq!(engine.error().unwrap().kind(), "protocol-mismatch");
        assert_eq!(engine.text(), "今天天气");
    }

    #[test]
    fn dropped_interim_count_is_reported_on_the_committing_frame() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        start_confirmed(&mut engine, &mut transport);
        engine.on_frame(&result_payload(&[(0, 1, "今天")]));
        let committed = engine.on_frame(&result_payload(&[(1, 0, "不错")]));
        assert_eq!(committed.dropped_interim_segments, 1);
        assert_eq!(engine.report().dropped_interim_segments, 1);
        assert_eq!(committed.text, "不错");
    }

    #[test]
    fn debug_output_never_contains_credentials() {
        let config = config();
        let debug = format!("{config:?}");
        assert!(!debug.contains("abcdefghijklmnopqrstuvwxyz012345"));
        assert!(!debug.contains("appid123"));
        assert!(debug.contains("api_key_len"));
    }

    #[test]
    fn start_error_string_never_carries_credentials() {
        let mut engine = SessionEngine::new(config());
        let mut transport = MockTransport::new();
        transport.fail_connect = Some(SpeechError::Network("dns".to_string()));
        let error = engine.start(&mut transport, NOW).unwrap_err();
        let rendered = error.to_string();
        assert!(!rendered.contains("appid123"));
        assert!(!rendered.contains("abcdefghijklmnopqrstuvwxyz012345"));
    }
}
