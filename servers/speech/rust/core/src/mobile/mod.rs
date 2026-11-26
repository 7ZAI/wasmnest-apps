//! 移动端语音服务的纯逻辑
//!
//! 移动宿主没有本地识别能力，本模块只覆盖"仅远端供应商"的设置、请求组装、
//! 响应归一与不可用通道判定；所有函数不碰宿主、可 native 单测。

pub mod multipart;
pub mod record;
pub mod request;
pub mod response;
pub mod settings;
pub mod status;
pub mod unavailable;

pub use multipart::{build_multipart, MultipartAudio, MultipartRequest};
pub use record::{
    append_record, is_known_error_kind, trim_records, RecordEntry, ERROR_KINDS, MAX_RECORDS,
};
pub use request::{
    encode_base64, parse_transcribe_request, ChannelRequest, MobileTranscribeInput, PreparedAudio,
};
pub use response::{parse_transcript, Transcript, TranscriptSegment};
pub use settings::{
    normalize_language, probe_readiness, validate, validate_endpoint, CredentialState,
    MobileRemotePatch, MobileRemoteSettings, MobileSettings, MobileSettingsPatch, Readiness,
    ADAPTER_CUSTOM, ADAPTER_OPENAI_COMPATIBLE, MAX_CONTEXT_PROMPT_CHARS, MOBILE_PROVIDER,
};
pub use status::map_http_status;
pub use unavailable::check_unavailable;
