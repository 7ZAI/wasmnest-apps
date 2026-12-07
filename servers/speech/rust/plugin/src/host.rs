//! 宿主原语的窄包装：host-audio
//!
//! 直接调用平台 SDK 生成的 WIT import（组件绑定）；这里只做 JSON 形状归一与
//! 错误串转写，不引入第二套能力抽象。

use serde_json::{json, Value};

use wasmnest_plugin_api::wasm::wasmnest::audio::host_audio;

/// 打开采集流并指定帧环容量（字节）；`None` 使用宿主默认容量
pub fn audio_open_with_ring(ring_bytes: Option<u32>) -> Result<String, String> {
    let mut config = json!({
        "targetSampleRate": 16_000,
        "targetChannels": 1,
    });
    if let Some(ring_bytes) = ring_bytes {
        config["ringBytes"] = json!(ring_bytes);
    }
    host_audio::open(&config.to_string())
}

/// 开始采集
pub fn audio_start(stream_id: &str) -> Result<(), String> {
    host_audio::start(stream_id)
}

/// 停止采集
pub fn audio_stop(stream_id: &str) -> Result<(), String> {
    host_audio::stop(stream_id)
}

/// 关闭采集流
pub fn audio_close(stream_id: &str) -> Result<(), String> {
    host_audio::close(stream_id)
}

/// 拉取采集帧：`(pcm, next_offset, truncated)`
pub fn audio_fetch(
    stream_id: &str,
    from_offset: u64,
    max_bytes: u32,
) -> Result<(Vec<u8>, u64, bool), String> {
    let result = host_audio::ring_fetch(stream_id, from_offset, max_bytes)?;
    Ok((result.data, result.next_offset, result.truncated))
}

/// 电平快照 JSON（无完整窗口 → null）
pub fn audio_level(stream_id: &str) -> Result<Value, String> {
    let level = host_audio::level(stream_id)?;
    Ok(match level {
        Some(level) => json!({
            "rms": level.rms,
            "peak": level.peak,
            "windowSamples": level.window_samples,
        }),
        None => Value::Null,
    })
}
