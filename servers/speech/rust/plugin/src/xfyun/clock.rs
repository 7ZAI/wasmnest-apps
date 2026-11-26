//! 讯飞会话的时钟入口
//!
//! 时间只依赖 `SystemTime`；不可用或明显越界时由核心逻辑显性拒绝建连。

/// 当前 epoch 毫秒（wasm 无系统时钟时回落 0）
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// 可信时间检查（0 或越界 → 错误，返回秒级 ts）
pub fn trusted_date(now_ms: u64) -> Result<i64, wasmnest_speech_core::SpeechError> {
    wasmnest_speech_core::xfyun::auth::utc_ts_from_ms(now_ms)
}
