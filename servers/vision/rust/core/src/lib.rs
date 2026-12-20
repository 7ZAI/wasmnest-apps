//! Vision 服务的纯逻辑核
//!
//! 这里不碰宿主、不碰 wasm、不依赖 SDK：图片形状校验、设置合并、通道路由、
//! 国内供应商请求构造与响应归一全部是可单测的纯函数。wasm 插件只做编排与宿主调用。

pub mod error;
pub mod image;
pub mod mobile;
pub mod pick;
pub mod providers;
pub mod records;
pub mod request;
pub mod route;
pub mod settings;

pub use error::{redact_secrets_in_text, Result, VisionError};
pub use image::{ImageInput, ALLOWED_MIMES, MAX_IMAGE_BYTES};
pub use mobile::ensure_mobile_channel;
pub use pick::{mime_for_path, picked_from_bytes, sniff_image_mime, PickedImage};
pub use providers::{
    build_http_request, map_http_status, map_provider_code, parse_response, CallTarget, Protocol,
    Provider, ProviderOutcome,
};
pub use records::{trim_records, RecordEntry, MAX_RECORDS};
pub use request::{parse_request, VisionInput, DEFAULT_PROMPT, MAX_PROMPT_CHARS};
pub use route::{choose_channel, Channel};
pub use settings::{
    LocalPatch, LocalSettings, Mode, RemotePatch, RemoteSettings, SettingsPatch, VisionSettings,
    DEFAULT_LOCAL_ENDPOINT, DEFAULT_LOCAL_MODEL, DEFAULT_MAX_TOKENS, MAX_MAX_TOKENS,
    MIN_MAX_TOKENS,
};
