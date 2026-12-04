//! 移动端讯飞 RTASR 任务状态机
//!
//! 移动插件命令是同步调用，而 WebSocket 帧只在命令返回后经总线投递，因此
//! 讯飞识别采用「提交 + 轮询」两段式：首次调用建连并发送一批音频，后续
//! 每次轮询继续发送并读取已投递的结果。本模块只维护任务状态与协议处理，
//! 宿主副作用（建连 / 发送 / 关闭）由插件编排层完成。

use crate::error::SpeechError;
use crate::xfyun::error_map::map_provider_code;
use crate::xfyun::frames::{
    extract_sentences, parse_event, split_pcm, FrameSplitter, RtasrAction, SentenceExtraction,
    RTASR_END_FRAME_PAYLOAD,
};
use crate::xfyun::merge::RtasrMerge;

/// 每次轮询最多发送的 PCM 帧数（32 × 1280 B = 40 KiB ≈ 1.25 s 音频）
pub const RTASR_MOBILE_BATCH_FRAMES: usize = 32;

/// 连续解析失败达到该值判协议不兼容
pub const RTASR_MOBILE_MAX_PARSE_FAILURES: u32 = 5;

/// 发送阶段轮询次数预算（覆盖 8 MiB 音频；调用方按 `pollAfterMs` 驱动）
pub const RTASR_MOBILE_MAX_SEND_POLLS: u32 = 600;

/// 等待结果阶段轮询次数预算
pub const RTASR_MOBILE_MAX_RESULT_POLLS: u32 = 120;

/// 任务阶段
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MobileRtasrPhase {
    /// 尚未建连
    Connecting,
    /// 已建连，正在分批发送音频
    Streaming,
    /// 音频与结束帧已发送，等待服务端给出终态
    AwaitingResult,
    /// 成功
    Completed,
    /// 失败
    Failed,
}

impl MobileRtasrPhase {
    /// 线协议字符串
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Connecting => "connecting",
            Self::Streaming => "streaming",
            Self::AwaitingResult => "awaiting-result",
            Self::Completed => "completed",
            Self::Failed => "failed",
        }
    }
}

/// 一次轮询的处理结果
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MobileRtasrPoll {
    /// 待发送帧
    pub frames: Vec<Vec<u8>>,
    /// 本次之后音频已全部发送，需要发送结束帧
    pub send_end_frame: bool,
    /// 当前阶段
    pub phase: MobileRtasrPhase,
    /// 是否终态
    pub terminal: bool,
}

/// 移动端讯飞任务
#[derive(Debug)]
pub struct MobileRtasrJob {
    /// 任务 id
    pub job_id: String,
    /// 宿主连接句柄
    pub handle: Option<String>,
    /// 当前阶段
    pub phase: MobileRtasrPhase,
    /// 音频帧
    frames: Vec<Vec<u8>>,
    /// 下一个待发送帧
    next_frame: usize,
    /// 增量音频切帧器（流式任务跨命令保留不足一帧的余量）
    splitter: FrameSplitter,
    /// 输入是否仍开放；流式任务显式结束后才发送结束帧
    input_open: bool,
    /// 文本合并器
    pub merge: RtasrMerge,
    /// 失败信息
    pub error: Option<(String, String)>,
    /// 是否收到 started
    pub started: bool,
    /// 已完成轮询次数（发送阶段）
    pub send_polls: u32,
    /// 已完成轮询次数（等待结果阶段）
    pub result_polls: u32,
    /// 连续解析失败
    pub parse_failures: u32,
    /// 原始音频字节
    pub audio_bytes: usize,
    /// 模型名
    pub model: String,
    /// 语种
    pub language: String,
    /// 调用方标签
    pub caller: Option<String>,
    /// 创建时刻（仅记录用；移动宿主无时钟时为 0）
    pub created_at: u64,
}

impl MobileRtasrJob {
    /// 从 16 kHz 单声道 S16LE PCM 创建任务
    pub fn new(
        job_id: String,
        pcm: &[u8],
        audio_bytes: usize,
        model: String,
        language: String,
        caller: Option<String>,
        created_at: u64,
    ) -> Self {
        let (mut frames, tail) = split_pcm(pcm);
        if !tail.is_empty() {
            frames.push(tail);
        }
        Self {
            job_id,
            handle: None,
            phase: MobileRtasrPhase::Connecting,
            frames,
            next_frame: 0,
            splitter: FrameSplitter::new(),
            input_open: false,
            merge: RtasrMerge::new(),
            error: None,
            started: false,
            send_polls: 0,
            result_polls: 0,
            parse_failures: 0,
            audio_bytes,
            model,
            language,
            caller,
            created_at,
        }
    }

    /// 创建可增量追加 PCM 的流式任务
    pub fn new_streaming(
        job_id: String,
        model: String,
        language: String,
        caller: Option<String>,
        created_at: u64,
    ) -> Self {
        Self {
            job_id,
            handle: None,
            phase: MobileRtasrPhase::Connecting,
            frames: Vec::new(),
            next_frame: 0,
            splitter: FrameSplitter::new(),
            input_open: true,
            merge: RtasrMerge::new(),
            error: None,
            started: false,
            send_polls: 0,
            result_polls: 0,
            parse_failures: 0,
            audio_bytes: 0,
            model,
            language,
            caller,
            created_at,
        }
    }

    /// 追加一段 16 kHz 单声道 S16LE PCM；流式任务在结束前不会发送结束帧
    pub fn append_pcm(&mut self, pcm: &[u8]) {
        if self.is_terminal() || !self.input_open || pcm.is_empty() {
            return;
        }
        let frames = self.splitter.push(pcm);
        self.frames.extend(frames);
        self.audio_bytes = self.audio_bytes.saturating_add(pcm.len());
    }

    /// 关闭输入：把不足一帧的余量作为最后一帧，之后 `next_batch` 可发送结束帧
    pub fn finish_input(&mut self) {
        if self.is_terminal() || !self.input_open {
            return;
        }
        self.input_open = false;
        if let Some(tail) = self.splitter.flush() {
            self.frames.push(tail);
        }
    }

    /// 标记连接建立
    pub fn mark_connected(&mut self, handle: String) {
        if self.is_terminal() {
            return;
        }
        self.handle = Some(handle);
        self.phase = MobileRtasrPhase::Streaming;
    }

    /// 推进一轮发送；返回本轮应发送的帧与是否已到音频末尾
    pub fn next_batch(&mut self) -> MobileRtasrPoll {
        if self.is_terminal() {
            return self.poll_view(Vec::new(), false);
        }
        if self.phase == MobileRtasrPhase::Connecting {
            self.phase = MobileRtasrPhase::Streaming;
        }
        if self.phase != MobileRtasrPhase::Streaming {
            return self.poll_view(Vec::new(), false);
        }
        self.send_polls = self.send_polls.saturating_add(1);
        if self.send_polls > RTASR_MOBILE_MAX_SEND_POLLS {
            self.fail(SpeechError::Network(
                "rtasr audio sending exceeded the poll budget".to_string(),
            ));
            return self.poll_view(Vec::new(), false);
        }
        let end = (self.next_frame + RTASR_MOBILE_BATCH_FRAMES).min(self.frames.len());
        let frames = self.frames[self.next_frame..end].to_vec();
        self.next_frame = end;
        let send_end_frame = !self.input_open && self.next_frame >= self.frames.len();
        if send_end_frame {
            self.phase = MobileRtasrPhase::AwaitingResult;
        }
        self.poll_view(frames, send_end_frame)
    }

    /// 结束帧内容
    pub fn end_frame() -> &'static [u8] {
        RTASR_END_FRAME_PAYLOAD
    }

    /// 把已取出的帧退回待发送队列（宿主发送队列满时使用）
    pub fn rewind_frames(&mut self, count: usize) {
        self.next_frame = self.next_frame.saturating_sub(count);
        if self.phase == MobileRtasrPhase::AwaitingResult {
            self.phase = MobileRtasrPhase::Streaming;
        }
    }

    /// 是否还有音频帧未发送
    pub fn has_pending_frames(&self) -> bool {
        self.next_frame < self.frames.len()
    }

    /// 处理一帧下行文本
    pub fn apply_text_frame(&mut self, payload: &[u8]) {
        if self.is_terminal() {
            return;
        }
        let event = match parse_event(payload) {
            Ok(event) => event,
            Err(error) => {
                self.note_parse_failure(error);
                return;
            }
        };
        match event.action {
            RtasrAction::Started => {
                if event.code == "0" {
                    self.started = true;
                } else {
                    self.fail(map_provider_code(&event.code));
                }
            }
            RtasrAction::Error => {
                let mut error = map_provider_code(&event.code);
                if let Some(desc) = event.desc.as_deref() {
                    if !desc.trim().is_empty() {
                        error = with_message(error, desc.trim());
                    }
                }
                self.fail(error);
            }
            RtasrAction::Result => {
                if event.code != "0" {
                    self.fail(map_provider_code(&event.code));
                    return;
                }
                let Some(data) = event.data.as_ref() else {
                    self.note_parse_failure(SpeechError::ProtocolMismatch(
                        "rtasr result frame has no data".to_string(),
                    ));
                    return;
                };
                match extract_sentences(data) {
                    SentenceExtraction::Sentences(sentences) => {
                        self.parse_failures = 0;
                        self.merge.apply_sentences(&sentences);
                    }
                    SentenceExtraction::NoText => {
                        self.parse_failures = 0;
                    }
                    SentenceExtraction::Malformed => {
                        self.note_parse_failure(SpeechError::ProtocolMismatch(
                            "rtasr result frame is malformed".to_string(),
                        ));
                    }
                }
            }
        }
    }

    /// 处理连接关闭事实
    pub fn mark_closed(&mut self, was_clean: bool) {
        if self.is_terminal() {
            return;
        }
        if !self.started {
            self.fail(SpeechError::Network(
                "rtasr connection closed before the started event".to_string(),
            ));
            return;
        }
        let text = self.merge.text();
        if was_clean && !text.is_empty() {
            self.phase = MobileRtasrPhase::Completed;
            self.error = None;
            return;
        }
        if was_clean {
            self.fail(SpeechError::ProviderError(
                "rtasr closed without recognized text".to_string(),
            ));
        } else {
            self.fail(SpeechError::Network(
                "rtasr connection closed unexpectedly".to_string(),
            ));
        }
    }

    /// 处理宿主连接错误
    pub fn mark_error(&mut self, message: &str) {
        if self.is_terminal() {
            return;
        }
        self.fail(SpeechError::Network(format!(
            "rtasr websocket error: {message}"
        )));
    }

    /// 等待结果阶段的轮询预算检查
    pub fn poll_result_budget(&mut self) -> bool {
        if self.is_terminal() {
            return true;
        }
        if self.phase != MobileRtasrPhase::AwaitingResult {
            return false;
        }
        self.result_polls = self.result_polls.saturating_add(1);
        if self.result_polls > RTASR_MOBILE_MAX_RESULT_POLLS {
            self.fail(SpeechError::Network(
                "rtasr did not finish within the poll budget".to_string(),
            ));
            return true;
        }
        false
    }

    /// 是否终态
    pub fn is_terminal(&self) -> bool {
        matches!(
            self.phase,
            MobileRtasrPhase::Completed | MobileRtasrPhase::Failed
        )
    }

    /// 当前文本
    pub fn text(&self) -> String {
        self.merge.text()
    }

    /// 已定稿段
    pub fn committed_text(&self) -> String {
        self.merge.committed_text()
    }

    /// 未定稿尾串
    pub fn tentative_text(&self) -> String {
        self.merge.tentative_text()
    }

    /// 文本版本号
    pub fn seq(&self) -> u64 {
        self.merge.seq()
    }

    /// 失败分类与消息
    pub fn error(&self) -> Option<(&str, &str)> {
        self.error
            .as_ref()
            .map(|(kind, message)| (kind.as_str(), message.as_str()))
    }

    fn note_parse_failure(&mut self, error: SpeechError) {
        self.parse_failures = self.parse_failures.saturating_add(1);
        if self.parse_failures >= RTASR_MOBILE_MAX_PARSE_FAILURES {
            self.fail(error);
        }
    }

    fn fail(&mut self, error: SpeechError) {
        self.phase = MobileRtasrPhase::Failed;
        self.error = Some((error.kind().to_string(), error.to_string()));
    }

    fn poll_view(&self, frames: Vec<Vec<u8>>, send_end_frame: bool) -> MobileRtasrPoll {
        MobileRtasrPoll {
            frames,
            send_end_frame,
            phase: self.phase,
            terminal: self.is_terminal(),
        }
    }
}

fn with_message(error: SpeechError, message: &str) -> SpeechError {
    let kind = error.kind();
    let combined = format!("{}: {message}", error);
    match kind {
        "auth-failed" => SpeechError::AuthFailed(combined),
        "rate-limited" => SpeechError::RateLimited(combined),
        "protocol-mismatch" => SpeechError::ProtocolMismatch(combined),
        "provider-error" => SpeechError::ProviderError(combined),
        "network" => SpeechError::Network(combined),
        _ => error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PCM_FRAME: usize = crate::xfyun::limits::RTASR_FRAME_PCM_BYTES;

    fn job(frames: usize) -> MobileRtasrJob {
        let pcm = vec![0u8; PCM_FRAME * frames];
        MobileRtasrJob::new(
            "job-1".to_string(),
            &pcm,
            pcm.len(),
            "rtasr".to_string(),
            "zh".to_string(),
            Some("assistant".to_string()),
            0,
        )
    }

    fn started_frame() -> Vec<u8> {
        br#"{"action":"started","code":"0","sid":"s1"}"#.to_vec()
    }

    fn result_frame(text: &str, seg_id: u32, sentence_type: u8) -> Vec<u8> {
        let data = serde_json::json!({
            "cn": { "st": { "type": sentence_type.to_string(), "rt": [
                { "ws": [ { "cw": [ { "w": text } ] } ] }
            ] } },
            "seg_id": seg_id
        });
        serde_json::to_vec(&serde_json::json!({
            "action": "result",
            "code": "0",
            "data": data.to_string(),
            "desc": "success",
            "sid": "s1"
        }))
        .unwrap()
    }

    #[test]
    fn batches_frames_and_sends_end_once() {
        let mut job = job(70);
        let first = job.next_batch();
        assert_eq!(first.frames.len(), RTASR_MOBILE_BATCH_FRAMES);
        assert!(!first.send_end_frame);
        assert_eq!(first.phase, MobileRtasrPhase::Streaming);

        let second = job.next_batch();
        assert_eq!(second.frames.len(), RTASR_MOBILE_BATCH_FRAMES);
        assert!(!second.send_end_frame);

        let third = job.next_batch();
        assert_eq!(third.frames.len(), 6);
        assert!(third.send_end_frame);
        assert_eq!(third.phase, MobileRtasrPhase::AwaitingResult);
    }

    #[test]
    fn started_and_sentences_complete_on_clean_close() {
        let mut job = job(1);
        job.mark_connected("wsc-1".to_string());
        job.apply_text_frame(&started_frame());
        assert!(job.started);

        job.apply_text_frame(&result_frame("你好世界", 0, 0));
        assert_eq!(job.text(), "你好世界");
        job.mark_closed(true);
        assert_eq!(job.phase, MobileRtasrPhase::Completed);
        assert!(job.error().is_none());
    }

    #[test]
    fn close_before_started_or_without_text_fails_visibly() {
        let mut first = job(1);
        first.mark_closed(true);
        assert_eq!(first.phase, MobileRtasrPhase::Failed);
        assert_eq!(first.error().unwrap().0, "network");

        let mut second = job(1);
        second.apply_text_frame(&started_frame());
        second.mark_closed(true);
        assert_eq!(second.phase, MobileRtasrPhase::Failed);
        assert_eq!(second.error().unwrap().0, "provider-error");
    }

    #[test]
    fn error_frame_maps_provider_code() {
        let mut job = job(1);
        let error = br#"{"action":"error","code":"10105","desc":"invalid authorization"}"#;
        job.apply_text_frame(error);
        assert_eq!(job.phase, MobileRtasrPhase::Failed);
        assert_eq!(job.error().unwrap().0, "auth-failed");
        assert!(job.error().unwrap().1.contains("10105"));
    }

    #[test]
    fn repeated_malformed_frames_fail_protocol_mismatch() {
        let mut job = job(1);
        for _ in 0..RTASR_MOBILE_MAX_PARSE_FAILURES {
            job.apply_text_frame(b"not-json");
        }
        assert_eq!(job.phase, MobileRtasrPhase::Failed);
        assert_eq!(job.error().unwrap().0, "protocol-mismatch");
    }

    #[test]
    fn result_poll_budget_is_enforced() {
        let mut job = job(1);
        job.mark_connected("wsc-1".to_string());
        job.apply_text_frame(&started_frame());
        job.next_batch();
        for _ in 0..RTASR_MOBILE_MAX_RESULT_POLLS {
            assert!(!job.poll_result_budget());
        }
        assert!(job.poll_result_budget());
        assert_eq!(job.phase, MobileRtasrPhase::Failed);
    }

    #[test]
    fn streaming_job_waits_for_finish_before_end_frame() {
        let mut job = MobileRtasrJob::new_streaming(
            "job-stream".to_string(),
            "rtasr".to_string(),
            "zh".to_string(),
            None,
            0,
        );
        job.mark_connected("wsc-1".to_string());

        job.append_pcm(&[0u8; PCM_FRAME]);
        let first = job.next_batch();
        assert_eq!(first.frames.len(), 1);
        assert!(!first.send_end_frame);
        assert_eq!(first.phase, MobileRtasrPhase::Streaming);
        assert_eq!(job.audio_bytes, PCM_FRAME);

        // 不足一帧的音频跨两次追加累积，直到显式关闭输入才作为尾帧发出
        job.append_pcm(&[0u8; PCM_FRAME / 2]);
        let second = job.next_batch();
        assert!(second.frames.is_empty());
        assert!(!second.send_end_frame);
        job.append_pcm(&[0u8; PCM_FRAME / 2]);
        let third = job.next_batch();
        assert_eq!(third.frames.len(), 1);
        assert!(!third.send_end_frame);

        job.finish_input();
        let last = job.next_batch();
        assert!(last.frames.is_empty());
        assert!(last.send_end_frame);
        assert_eq!(last.phase, MobileRtasrPhase::AwaitingResult);
        assert_eq!(job.audio_bytes, PCM_FRAME * 2);
    }

    #[test]
    fn streaming_job_flushes_tail_on_finish() {
        let mut job = MobileRtasrJob::new_streaming(
            "job-tail".to_string(),
            "rtasr".to_string(),
            "zh".to_string(),
            None,
            0,
        );
        job.mark_connected("wsc-1".to_string());
        job.append_pcm(&[0u8; 100]);
        job.finish_input();
        let poll = job.next_batch();
        assert_eq!(poll.frames.len(), 1);
        assert_eq!(poll.frames[0].len(), 100);
        assert!(poll.send_end_frame);
    }

    #[test]
    fn streaming_job_ignores_audio_after_finish() {
        let mut job = MobileRtasrJob::new_streaming(
            "job-closed".to_string(),
            "rtasr".to_string(),
            "zh".to_string(),
            None,
            0,
        );
        job.finish_input();
        job.append_pcm(&[0u8; PCM_FRAME]);
        assert_eq!(job.audio_bytes, 0);
    }
}
