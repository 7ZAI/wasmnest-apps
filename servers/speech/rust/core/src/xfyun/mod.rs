//! 讯飞实时语音转写（RTASR）纯逻辑子系统
//!
//! 签名、帧解析、结果合并、状态机、错误映射与会话编排都在这里完成，不依赖
//! 宿主、wasm 或网络。插件侧只注入 [`session::Transport`] 的实现并驱动
//! [`session::SessionEngine`]。

pub mod auth;
pub mod error_map;
pub mod frames;
pub mod limits;
pub mod merge;
pub mod session;
pub mod state;

pub use limits::{
    RTASR_BYTES_PER_SEC, RTASR_CAPTURE_SOFT_LIMIT_MS, RTASR_CLOCK_MAX_MS, RTASR_CLOCK_MIN_MS,
    RTASR_DEFAULT_ENDPOINT, RTASR_FINISH_WAIT_MS, RTASR_FRAME_PCM_BYTES, RTASR_MAX_AUDIO_BYTES,
    RTASR_MAX_PARSE_FAILURES, RTASR_MAX_QUEUE_BYTES, RTASR_SAMPLE_RATE, RTASR_SILENCE_MS,
    RTASR_STARTED_WAIT_MS,
};
