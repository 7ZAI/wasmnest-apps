//! Speech 服务的纯逻辑核
//!
//! 这里不碰宿主、不碰 wasm、不依赖 SDK：音频形状校验、设置合并、通道路由、
//! 错误分类与讯飞会话编排全部是可单测的纯函数。wasm 插件只做编排与宿主调用。

pub mod audio;
pub mod error;
pub mod mobile;
pub mod request;
pub mod route;
pub mod settings;
pub mod share;
pub mod xfyun;

pub use audio::{
    decode_base64, encode_base64, ensure_decoded_audio_size, wrap_pcm_as_wav, AudioInput,
    MAX_AUDIO_BYTES,
};
pub use error::{Result, SpeechError};
pub use mobile::{
    append_record, build_multipart, check_unavailable, is_known_error_kind, map_http_status,
    normalize_language, normalize_provider, normalize_xfyun_language, parse_transcribe_request,
    parse_transcript, probe_readiness, trim_records, validate_endpoint, validate_xfyun_endpoint,
    ChannelRequest, CredentialState, MobileRtasrJob, MobileRtasrPhase, MobileRtasrPoll,
    MobileSettings, MobileSettingsPatch, MobileTranscribeInput, MobileXfyunSettings,
    MultipartAudio, PreparedAudio, Readiness, RecordEntry, Transcript, TranscriptSegment,
    DEFAULT_PROVIDER, MOBILE_PROVIDER, MOBILE_PROVIDER_XFYUN, RTASR_MOBILE_BATCH_FRAMES,
    RTASR_MOBILE_MAX_PARSE_FAILURES, RTASR_MOBILE_MAX_RESULT_POLLS, RTASR_MOBILE_MAX_SEND_POLLS,
    XFYUN_DEFAULT_ENDPOINT, XFYUN_DEFAULT_MODEL,
};
pub use request::{parse_request, TranscribeInput};
pub use route::{choose_channel, Channel};
pub use settings::{
    LocalSettings, Mode, Provider, RemoteSettings, SettingsPatch, SpeechSettings, XfyunSettings,
};
pub use share::{
    create_remote_share, parse_share_uri, validate_share, RemoteShareView, ShareCredentials,
    SpeechRemoteShare, API_KEY_MAX_CHARS, API_KEY_MIN_CHARS, SHARE_URI_PREFIX, SHARE_URI_PREFIX_V1,
    SHARE_URI_PREFIX_V2, SHARE_VERSION, XFYUN_API_KEY_CHARS, XFYUN_APP_ID_CHARS,
};
pub use xfyun::auth::{
    build_connect_url, endpoint_host_and_path, map_handshake_params, md5_hex_lower,
    percent_encode_query_value, signa, utc_ts_from_ms,
};
pub use xfyun::error_map::{map_handshake, map_provider_code, redact_secrets_in_text};
pub use xfyun::frames::{
    extract_sentences, parse_event, split_pcm, FrameSplitter, RtasrAction, RtasrEvent,
    SentenceExtraction, RTASR_END_FRAME_PAYLOAD,
};
pub use xfyun::merge::{MergeOutcome, RtasrMerge};
pub use xfyun::session::{
    FinishReport, FrameReport, PumpReport, SessionConfig, SessionEngine, SessionFailure,
    SessionReport, Transport,
};
pub use xfyun::state::{advance, SessionEvent, SessionPhase, TransitionError};
