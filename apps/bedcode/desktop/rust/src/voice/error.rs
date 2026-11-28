//! 语音输入错误码与失败信封。
//!
//! 错误码是前后端强契约：前端按 `code` 映射文案，`message` 只带技术明细，
//! 不得出现音频内容、识别文本、token 或本地路径。

use serde_json::{json, Value};

pub(crate) const DISABLED: &str = "voice-disabled";
pub(crate) const ALREADY_RECORDING: &str = "voice-already-recording";
pub(crate) const NOT_RECORDING: &str = "voice-not-recording";
pub(crate) const INVALID_REQUEST: &str = "voice-invalid-request";
pub(crate) const CAPTURE_PERMISSION: &str = "voice-capture-permission";
pub(crate) const CAPTURE_OPEN: &str = "voice-capture-open";
pub(crate) const CAPTURE_START: &str = "voice-capture-start";
pub(crate) const CAPTURE_READ: &str = "voice-capture-read";
pub(crate) const CAPTURE_TERMINATED: &str = "voice-capture-terminated";
pub(crate) const EMPTY_AUDIO: &str = "voice-empty-audio";
pub(crate) const INVALID_AUDIO: &str = "voice-invalid-audio";
pub(crate) const TOO_LONG: &str = "voice-too-long";
pub(crate) const AUDIO_TRUNCATED: &str = "voice-audio-truncated";
pub(crate) const SERVICE_NOT_READY: &str = "voice-service-not-ready";
pub(crate) const SERVICE_UNAVAILABLE: &str = "voice-service-unavailable";
pub(crate) const RESULT_TIMEOUT: &str = "voice-result-timeout";
pub(crate) const EMPTY_RESULT: &str = "voice-empty-result";
pub(crate) const JOB_FAILED: &str = "voice-job-failed";
pub(crate) const WAIT_UNSUPPORTED: &str = "voice-wait-unsupported";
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
fn leak_code(code: &str) -> &'static str {
    for known in [
        DISABLED,
        ALREADY_RECORDING,
        NOT_RECORDING,
        INVALID_REQUEST,
        CAPTURE_PERMISSION,
        CAPTURE_OPEN,
        CAPTURE_START,
        CAPTURE_READ,
        CAPTURE_TERMINATED,
        EMPTY_AUDIO,
        INVALID_AUDIO,
        TOO_LONG,
        AUDIO_TRUNCATED,
        SERVICE_NOT_READY,
        SERVICE_UNAVAILABLE,
        RESULT_TIMEOUT,
        EMPTY_RESULT,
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
        let value = VoiceError::new(EMPTY_AUDIO, "no audio captured").to_value();
        assert_eq!(value["ok"], json!(false));
        assert_eq!(value["code"], json!(EMPTY_AUDIO));
        assert_eq!(value["message"], json!("no audio captured"));
    }

    #[test]
    fn replay_error_codes_are_stable() {
        assert_eq!(leak_code(VOICE_NOT_RETRYABLE), VOICE_NOT_RETRYABLE);
        assert_eq!(leak_code(REPLAY_UNAVAILABLE), REPLAY_UNAVAILABLE);
    }
}
