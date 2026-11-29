//! 语音输入错误码与失败信封。
//!
//! 错误码是前后端强契约：前端按 `code` 映射文案，`message` 只带技术明细，
//! 不得出现音频内容、识别文本、token 或本地路径。

use serde_json::{json, Value};

pub(crate) const ALREADY_RECORDING: &str = "voice-already-recording";
pub(crate) const NOT_RECORDING: &str = "voice-not-recording";
pub(crate) const INVALID_REQUEST: &str = "voice-invalid-request";
pub(crate) const SERVICE_NOT_READY: &str = "voice-service-not-ready";
pub(crate) const SERVICE_UNAVAILABLE: &str = "voice-service-unavailable";
pub(crate) const RESULT_TIMEOUT: &str = "voice-result-timeout";
pub(crate) const JOB_FAILED: &str = "voice-job-failed";
pub(crate) const WAIT_UNSUPPORTED: &str = "voice-wait-unsupported";
/// 仅 native 构建的兜底分支使用（wasm 下运行时恒可用）
#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
pub(crate) const RUNTIME_UNAVAILABLE: &str = "voice-runtime-unavailable";
pub(crate) const VOICE_NOT_RETRYABLE: &str = "voice-not-retryable";
pub(crate) const REPLAY_UNAVAILABLE: &str = "replay-unavailable";

/// 结构化语音失败。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct VoiceError {
    pub(crate) code: &'static str,
    pub(crate) message: String,
}

impl VoiceError {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub(crate) fn to_value(&self) -> Value {
        json!({ "ok": false, "code": self.code, "message": self.message })
    }
}

/// 运行期错误串的前缀是稳定词表，转成 `'static` 供视图/事件长期持有。
///
/// 仅 native 兜底分支与单测使用；wasm 构建下为死代码（词表本身是契约面，保留）。
#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
fn leak_code(code: &str) -> &'static str {
    for known in [
        ALREADY_RECORDING,
        NOT_RECORDING,
        INVALID_REQUEST,
        SERVICE_NOT_READY,
        SERVICE_UNAVAILABLE,
        RESULT_TIMEOUT,
        JOB_FAILED,
        WAIT_UNSUPPORTED,
        RUNTIME_UNAVAILABLE,
        VOICE_NOT_RETRYABLE,
        REPLAY_UNAVAILABLE,
    ] {
        if known == code {
            return known;
        }
    }
    SERVICE_UNAVAILABLE
}

#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
pub(crate) fn runtime_unavailable() -> VoiceError {
    VoiceError::new(
        RUNTIME_UNAVAILABLE,
        "voice input requires the wasm host runtime",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failure_envelope_always_has_code() {
        let value = VoiceError::new(SERVICE_NOT_READY, "no channel").to_value();
        assert_eq!(value["ok"], json!(false));
        assert_eq!(value["code"], json!(SERVICE_NOT_READY));
        assert_eq!(value["message"], json!("no channel"));
    }

    #[test]
    fn replay_error_codes_are_stable() {
        assert_eq!(leak_code(VOICE_NOT_RETRYABLE), VOICE_NOT_RETRYABLE);
        assert_eq!(leak_code(REPLAY_UNAVAILABLE), REPLAY_UNAVAILABLE);
    }

    #[test]
    fn unknown_runtime_code_falls_back_to_service_unavailable() {
        assert_eq!(leak_code("mystery-code"), SERVICE_UNAVAILABLE);
    }
}
