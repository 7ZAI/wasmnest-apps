//! 移动端语音服务的纯逻辑
//!
//! 移动宿主没有本地识别能力，本模块只覆盖"仅远端供应商"的设置、请求组装、
//! 响应归一与不可用通道判定；所有函数不碰宿主、可 native 单测。

pub mod multipart;
pub mod record;
pub mod request;
pub mod response;
pub mod rtasr;
pub mod settings;
pub mod status;
pub mod unavailable;

pub use multipart::{build_multipart, MultipartAudio, MultipartRequest};
pub use record::{
    append_record, is_known_error_kind, trim_records, RecordEntry, ERROR_KINDS, MAX_RECORDS,
};
pub use request::{
    encode_base64, parse_transcribe_request, ChannelRequest, MobileTranscribeInput, Mode,
    PreparedAudio,
};
pub use response::{parse_transcript, Transcript, TranscriptSegment};
pub use rtasr::{
    MobileRtasrJob, MobileRtasrPhase, MobileRtasrPoll, RTASR_MOBILE_BATCH_FRAMES,
    RTASR_MOBILE_MAX_PARSE_FAILURES, RTASR_MOBILE_MAX_RESULT_POLLS, RTASR_MOBILE_MAX_SEND_POLLS,
};
pub use settings::{
    is_supported_provider, normalize_language, normalize_provider, normalize_xfyun_language,
    probe_readiness, validate, validate_endpoint, validate_xfyun_endpoint, CredentialState,
    MobileRemotePatch, MobileRemoteSettings, MobileSettings, MobileSettingsPatch,
    MobileXfyunCredentialsPatch, MobileXfyunPatch, MobileXfyunSettings, Readiness, ADAPTER_CUSTOM,
    ADAPTER_OPENAI_COMPATIBLE, DEFAULT_PROVIDER, MAX_CONTEXT_PROMPT_CHARS, MOBILE_PROVIDER,
    MOBILE_PROVIDER_XFYUN, XFYUN_DEFAULT_ENDPOINT, XFYUN_DEFAULT_MODEL,
};
pub use status::map_http_status;
pub use unavailable::check_unavailable;
