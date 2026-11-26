//! 讯飞实时语音转写（RTASR）协议的固定常量
//!
//! 数值来源：官方接口文档与官方建议的帧尺寸。修改这些值会直接改变发送节奏、
//! 会话时长约束与失败判定阈值。

/// 采样率（讯飞只接受 16 kHz 或 8 kHz；本期只做 16 kHz）
pub const RTASR_SAMPLE_RATE: u32 = 16_000;

/// 每秒 PCM 字节数（16 kHz × 单声道 × 16 bit）
pub const RTASR_BYTES_PER_SEC: usize = 32_000;

/// 单帧 PCM 字节数（官方建议帧尺寸；二进制直发，无 base64 膨胀）
pub const RTASR_FRAME_PCM_BYTES: usize = 1_280;

/// 单次互调提交的最大音频字节（8 MiB ≈ 262 s）
pub const RTASR_MAX_AUDIO_BYTES: usize = 8_388_608;

/// 会话待发送队列上限（256 KiB ≈ 8 s），覆盖 started 握手与宿主背压窗口
pub const RTASR_MAX_QUEUE_BYTES: usize = 256 * 1024;

/// 距上次成功发送超过该值视为静默，进入收尾
pub const RTASR_SILENCE_MS: u64 = 15_000;

/// 建连后等待 started 确认的上限
pub const RTASR_STARTED_WAIT_MS: u64 = 5_000;

/// 结束帧发出后的收尾窗时长
pub const RTASR_FINISH_WAIT_MS: u64 = 5_000;

/// 诊断录音软上限（600 s；到点按用户停止同路径收尾，终态 completed）
pub const RTASR_CAPTURE_SOFT_LIMIT_MS: u64 = 600_000;

/// 连续解析失败达到该值才判协议不兼容（容忍偶发脏帧）
pub const RTASR_MAX_PARSE_FAILURES: usize = 5;

/// 默认端点（前端切换供应商时预填，后端只校验）
pub const RTASR_DEFAULT_ENDPOINT: &str = "wss://rtasr.xfyun.cn/v1/ws";

/// 可信时钟下界（2020-01-01）
pub const RTASR_CLOCK_MIN_MS: u64 = 1_577_836_800_000;

/// 可信时钟上界（2100-01-01）
pub const RTASR_CLOCK_MAX_MS: u64 = 4_102_444_800_000;

/// 脱敏后的固定占位值
pub const REDACTED: &str = "********";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_size_matches_official_recommendation() {
        assert_eq!(RTASR_FRAME_PCM_BYTES, 1_280);
    }

    #[test]
    fn byte_rate_matches_sample_format() {
        assert_eq!(RTASR_BYTES_PER_SEC, RTASR_SAMPLE_RATE as usize * 2);
    }

    #[test]
    fn max_audio_bytes_is_eight_mib() {
        assert_eq!(RTASR_MAX_AUDIO_BYTES, 8 * 1024 * 1024);
        assert_eq!(RTASR_MAX_AUDIO_BYTES / RTASR_BYTES_PER_SEC, 262);
    }

    #[test]
    fn session_time_budgets_match_spec() {
        assert_eq!(RTASR_SILENCE_MS, 15_000);
        assert_eq!(RTASR_STARTED_WAIT_MS, 5_000);
        assert_eq!(RTASR_FINISH_WAIT_MS, 5_000);
        assert_eq!(RTASR_CAPTURE_SOFT_LIMIT_MS, 600_000);
    }

    #[test]
    fn parse_failure_threshold_is_five_frames() {
        assert_eq!(RTASR_MAX_PARSE_FAILURES, 5);
    }

    #[test]
    fn default_endpoint_uses_rtasr_host() {
        assert_eq!(RTASR_DEFAULT_ENDPOINT, "wss://rtasr.xfyun.cn/v1/ws");
    }

    #[test]
    fn clock_bounds_match_declared_years() {
        assert_eq!(RTASR_CLOCK_MIN_MS, 1_577_836_800_000);
        assert_eq!(RTASR_CLOCK_MAX_MS, 4_102_444_800_000);
    }
}
