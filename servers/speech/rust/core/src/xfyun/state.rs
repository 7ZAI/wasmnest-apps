//! 讯飞实时语音转写（RTASR）会话状态机
//!
//! 状态与事件全部显式枚举；非法迁移返回错误而不 panic，三个终态是吸收态。
//! 握手成功（`Connected`）只停留在建连相位，收到 started 确认
//! （`StartedReceived`）后才可发送音频。

use thiserror::Error;

/// 会话阶段
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionPhase {
    /// 尚未开始
    Idle,
    /// 正在建连（握手成功后等待 started 确认）
    Connecting,
    /// 已确认 started，可发送音频
    Streaming,
    /// 已发结束帧，收尾窗内等待最后结果
    Finalizing,
    /// 成功完成
    Completed,
    /// 失败（保留已收文本）
    Failed,
    /// 已取消
    Cancelled,
}

impl SessionPhase {
    /// 线协议字符串
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Connecting => "connecting",
            Self::Streaming => "streaming",
            Self::Finalizing => "finalizing",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }

    /// 是否终态
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Completed | Self::Failed | Self::Cancelled)
    }
}

/// 会话事件
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionEvent {
    /// 请求建立连接
    ConnectRequested,
    /// 握手成功（仅记录句柄，仍需等 started 确认）
    Connected,
    /// 收到 started 确认，可发送音频
    StartedReceived,
    /// 建连失败（握手失败或 started 等待超时）
    ConnectFailed,
    /// 音频帧已发送
    AudioSent {
        /// 本次发送的字节数
        bytes: u64,
    },
    /// 已接受一条结果
    ResultAccepted {
        /// 文本版本号
        seq: u64,
    },
    /// 用户停止（含软上限到点转化的停止）
    StopRequested,
    /// 超过 15 秒无活动
    SilenceTimeout,
    /// 发送失败
    SendFailed,
    /// 收尾窗结束，文本定稿
    FinalWindowElapsed,
    /// 服务端正常断开（无任何异常信号）
    ServerClosed,
    /// 主动放弃
    Abort,
}

/// 非法迁移
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("illegal session transition: {phase:?} + {event:?}")]
pub struct TransitionError {
    /// 当前阶段
    pub phase: SessionPhase,
    /// 被拒绝的事件
    pub event: SessionEvent,
}

/// 推进状态
pub fn advance(phase: SessionPhase, event: SessionEvent) -> Result<SessionPhase, TransitionError> {
    use SessionEvent as E;
    use SessionPhase as P;

    let next = match (phase, event) {
        (P::Idle, E::ConnectRequested) => P::Connecting,
        (P::Idle, E::Abort) => P::Cancelled,
        (P::Connecting, E::Connected) => P::Connecting,
        (P::Connecting, E::StartedReceived) => P::Streaming,
        (P::Connecting, E::ConnectFailed) => P::Failed,
        (P::Connecting, E::Abort) => P::Cancelled,
        (P::Streaming, E::AudioSent { .. }) | (P::Streaming, E::ResultAccepted { .. }) => {
            P::Streaming
        }
        (P::Streaming, E::StopRequested) | (P::Streaming, E::SilenceTimeout) => P::Finalizing,
        (P::Streaming, E::SendFailed) => P::Failed,
        (P::Streaming, E::Abort) => P::Cancelled,
        (P::Finalizing, E::ResultAccepted { .. }) => P::Finalizing,
        (P::Finalizing, E::FinalWindowElapsed) => P::Completed,
        (P::Finalizing, E::ServerClosed) => P::Completed,
        (P::Finalizing, E::Abort) => P::Cancelled,
        _ => return Err(TransitionError { phase, event }),
    };
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn happy_path_reaches_completed_via_started_and_final_window() {
        let phase = advance(SessionPhase::Idle, SessionEvent::ConnectRequested).unwrap();
        assert_eq!(phase, SessionPhase::Connecting);
        let phase = advance(phase, SessionEvent::Connected).unwrap();
        assert_eq!(phase, SessionPhase::Connecting);
        let phase = advance(phase, SessionEvent::StartedReceived).unwrap();
        assert_eq!(phase, SessionPhase::Streaming);
        let phase = advance(phase, SessionEvent::StopRequested).unwrap();
        assert_eq!(phase, SessionPhase::Finalizing);
        let phase = advance(phase, SessionEvent::FinalWindowElapsed).unwrap();
        assert_eq!(phase, SessionPhase::Completed);
    }

    #[test]
    fn server_close_completes_the_session() {
        let phase = advance(SessionPhase::Finalizing, SessionEvent::ServerClosed).unwrap();
        assert_eq!(phase, SessionPhase::Completed);
    }

    #[test]
    fn started_only_valid_from_connecting() {
        assert!(advance(SessionPhase::Idle, SessionEvent::StartedReceived).is_err());
        assert!(advance(SessionPhase::Streaming, SessionEvent::StartedReceived).is_err());
        assert!(advance(SessionPhase::Finalizing, SessionEvent::StartedReceived).is_err());
    }

    #[test]
    fn silence_moves_to_finalizing() {
        let phase = advance(SessionPhase::Streaming, SessionEvent::SilenceTimeout).unwrap();
        assert_eq!(phase, SessionPhase::Finalizing);
    }

    #[test]
    fn terminal_states_absorb_every_event() {
        let events = [
            SessionEvent::Abort,
            SessionEvent::Connected,
            SessionEvent::StartedReceived,
            SessionEvent::StopRequested,
            SessionEvent::FinalWindowElapsed,
            SessionEvent::ServerClosed,
        ];
        for phase in [
            SessionPhase::Completed,
            SessionPhase::Failed,
            SessionPhase::Cancelled,
        ] {
            for event in events {
                assert!(advance(phase, event).is_err(), "{phase:?} + {event:?}");
            }
        }
    }

    #[test]
    fn illegal_transitions_are_errors_not_panics() {
        assert!(advance(SessionPhase::Idle, SessionEvent::Connected).is_err());
        assert!(advance(SessionPhase::Connecting, SessionEvent::StopRequested).is_err());
        assert!(advance(
            SessionPhase::Finalizing,
            SessionEvent::AudioSent { bytes: 1 }
        )
        .is_err());
        assert!(advance(SessionPhase::Idle, SessionEvent::ConnectFailed).is_err());
        assert!(advance(SessionPhase::Streaming, SessionEvent::ConnectFailed).is_err());
    }

    #[test]
    fn result_accepted_self_loops_in_streaming_and_finalizing() {
        let event = SessionEvent::ResultAccepted { seq: 1 };
        assert_eq!(
            advance(SessionPhase::Streaming, event).unwrap(),
            SessionPhase::Streaming
        );
        assert_eq!(
            advance(SessionPhase::Finalizing, event).unwrap(),
            SessionPhase::Finalizing
        );
    }

    #[test]
    fn phase_strings_are_stable() {
        assert_eq!(SessionPhase::Idle.as_str(), "idle");
        assert_eq!(SessionPhase::Connecting.as_str(), "connecting");
        assert_eq!(SessionPhase::Streaming.as_str(), "streaming");
        assert_eq!(SessionPhase::Finalizing.as_str(), "finalizing");
        assert_eq!(SessionPhase::Completed.as_str(), "completed");
        assert_eq!(SessionPhase::Failed.as_str(), "failed");
        assert_eq!(SessionPhase::Cancelled.as_str(), "cancelled");
        assert!(SessionPhase::Completed.is_terminal());
        assert!(!SessionPhase::Finalizing.is_terminal());
    }
}
