//! 跨应用识别入参解析与音频准备
//!
//! 调用方只能提供音频与少量可选参数；端点、模型、适配器与凭据一律取设置。
//! 裸 PCM 在移动端没有 16 kHz / 单声道的本地推理约束，只需正整数采样率、
//! 1–2 声道与偶数字节长度，包装成 WAV 后原样上传。

use base64::Engine as _;
use serde::Deserialize;
use serde_json::Value;

use crate::audio::{decode_base64, ensure_decoded_audio_size, wrap_pcm_as_wav, MAX_AUDIO_BYTES};
use crate::error::{Result, SpeechError};

use super::settings::MAX_CONTEXT_PROMPT_CHARS;

/// 调用方请求的通道
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChannelRequest {
    /// 显式要求本地
    Local,
    /// 显式要求自动
    Auto,
    /// 显式要求远端
    Remote,
    /// 未指定
    Unspecified,
}

impl ChannelRequest {
    /// 从调用方字符串解析；未知值按未指定处理
    pub fn parse(value: Option<&str>) -> Self {
        match value.map(|value| value.trim().to_ascii_lowercase()) {
            Some(value) if value == "local" => Self::Local,
            Some(value) if value == "auto" => Self::Auto,
            Some(value) if value == "remote" => Self::Remote,
            _ => Self::Unspecified,
        }
    }
}

/// 请求覆盖的通道模式
///
/// 只作为移动端入参的兼容字段存在；桌面端已无本地通道，不再接受模式覆盖。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    /// 只用本地
    LocalOnly,
    /// 只用远端
    RemoteOnly,
    /// 自动
    Auto,
}

/// 已解码并可直接上传的音频
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedAudio {
    /// 上传字节（裸 PCM 已包装为 WAV）
    pub bytes: Vec<u8>,
    /// 讯飞 RTASR 可用的 16 kHz 单声道 S16LE PCM（非 wav/pcm 或形状不符为 None）
    pub pcm: Option<Vec<u8>>,
    /// 文件名
    pub filename: String,
    /// MIME
    pub mime: &'static str,
    /// 原始音频字节数（包装前）
    pub raw_bytes: usize,
}

/// 解析后的识别请求
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MobileTranscribeInput {
    /// 音频；仅轮询已有任务时可省略
    pub audio: Option<PreparedAudio>,
    /// 语种（`None` = 使用设置 / auto）
    pub language: Option<String>,
    /// 上下文提示
    pub prompt: Option<String>,
    /// 调用方自报标签
    pub caller_tag: Option<String>,
    /// 请求通道
    pub channel: ChannelRequest,
    /// 请求覆盖的模式
    pub mode: Option<Mode>,
    /// 异步任务 id（提交后轮询时使用；OpenAI 分支忽略）
    pub job_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRequest {
    audio: Option<RawAudio>,
    language: Option<String>,
    context_prompt: Option<String>,
    caller_tag: Option<String>,
    channel: Option<String>,
    preference: Option<RawPreference>,
    job_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawAudio {
    #[serde(default = "default_container")]
    container: String,
    sample_rate: Option<u32>,
    channels: Option<u16>,
    #[serde(default)]
    data_base64: String,
}

#[derive(Debug, Deserialize)]
struct RawPreference {
    mode: Option<Mode>,
}

fn default_container() -> String {
    "wav".to_string()
}

/// 解析并校验调用方入参
pub fn parse_transcribe_request(value: &Value) -> Result<MobileTranscribeInput> {
    // 直接借用入参反序列化：音频以 base64 整串到达，clone 整份 Value 会
    // 在尺寸校验前多占一份等量内存（最坏情况是两倍 8 MiB 上限的峰值）。
    let raw: RawRequest = RawRequest::deserialize(value)
        .map_err(|err| SpeechError::AudioInvalid(format!("invalid request: {err}")))?;
    let job_id = raw
        .job_id
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let audio = match raw.audio {
        Some(audio) => Some(prepare_audio(&audio)?),
        None if job_id.is_some() => None,
        None => {
            return Err(SpeechError::AudioInvalid(
                "audio is required when submitting a transcription".to_string(),
            ))
        }
    };
    let language = match raw.language {
        None => None,
        Some(language) => {
            let normalized = super::settings::normalize_language(&language)?;
            (normalized != "auto").then_some(normalized)
        }
    };
    let prompt = raw
        .context_prompt
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if let Some(prompt) = &prompt {
        if prompt.chars().count() > MAX_CONTEXT_PROMPT_CHARS {
            return Err(SpeechError::InvalidSettings(format!(
                "context prompt must be at most {MAX_CONTEXT_PROMPT_CHARS} characters"
            )));
        }
    }
    let caller_tag = raw
        .caller_tag
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(|value| {
            if value.chars().count() > 128 {
                value.chars().take(128).collect()
            } else {
                value
            }
        });
    Ok(MobileTranscribeInput {
        audio,
        language,
        prompt,
        caller_tag,
        channel: ChannelRequest::parse(raw.channel.as_deref()),
        mode: raw.preference.and_then(|preference| preference.mode),
        job_id,
    })
}

/// 解码、校验并准备上传字节
fn prepare_audio(raw: &RawAudio) -> Result<PreparedAudio> {
    ensure_decoded_audio_size(&raw.data_base64)?;
    let bytes = decode_base64(&raw.data_base64)?;
    if bytes.is_empty() {
        return Err(SpeechError::AudioInvalid("audio is empty".to_string()));
    }
    if bytes.len() > MAX_AUDIO_BYTES {
        return Err(SpeechError::AudioTooLarge {
            bytes: bytes.len(),
            limit: MAX_AUDIO_BYTES,
        });
    }
    let container = raw.container.trim().to_ascii_lowercase();
    match container.as_str() {
        "wav" => {
            let pcm = crate::audio::parse_pcm_wav(&bytes).ok();
            Ok(prepared(bytes, "audio.wav", "audio/wav", pcm))
        }
        "mp3" => Ok(prepared(bytes, "audio.mp3", "audio/mpeg", None)),
        "m4a" => Ok(prepared(bytes, "audio.m4a", "audio/mp4", None)),
        "webm" => Ok(prepared(bytes, "audio.webm", "audio/webm", None)),
        "ogg" => Ok(prepared(bytes, "audio.ogg", "audio/ogg", None)),
        "pcm" => {
            let sample_rate = raw.sample_rate.ok_or_else(|| {
                SpeechError::AudioInvalid("pcm sampleRate is required".to_string())
            })?;
            let channels = raw
                .channels
                .ok_or_else(|| SpeechError::AudioInvalid("pcm channels is required".to_string()))?;
            if sample_rate == 0 {
                return Err(SpeechError::AudioInvalid(
                    "pcm sampleRate must be a positive integer".to_string(),
                ));
            }
            if !(1..=2).contains(&channels) {
                return Err(SpeechError::AudioInvalid(format!(
                    "pcm channels must be 1 or 2, got {channels}"
                )));
            }
            if bytes.len() % 2 != 0 {
                return Err(SpeechError::AudioInvalid(
                    "pcm byte length must be even for s16le".to_string(),
                ));
            }
            let raw_bytes = bytes.len();
            let pcm = (sample_rate == crate::audio::SAMPLE_RATE
                && channels == crate::audio::CHANNELS)
                .then(|| bytes.clone());
            Ok(PreparedAudio {
                bytes: wrap_pcm_as_wav(&bytes, sample_rate, channels),
                pcm,
                filename: "audio.wav".to_string(),
                mime: "audio/wav",
                raw_bytes,
            })
        }
        other => Err(SpeechError::AudioInvalid(format!(
            "unsupported audio container: {other}"
        ))),
    }
}

fn prepared(
    bytes: Vec<u8>,
    filename: &str,
    mime: &'static str,
    pcm: Option<Vec<u8>>,
) -> PreparedAudio {
    PreparedAudio {
        raw_bytes: bytes.len(),
        bytes,
        pcm,
        filename: filename.to_string(),
        mime,
    }
}

/// base64 编码（供插件把请求体交给宿主 HTTP 出站）
pub fn encode_base64(value: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn wav_request() -> Value {
        json!({
            "audio": {
                "container": "wav",
                "dataBase64": base64::engine::general_purpose::STANDARD.encode(b"RIFFDATA")
            }
        })
    }

    #[test]
    fn parses_minimal_request_with_defaults() {
        let input = parse_transcribe_request(&wav_request()).unwrap();
        assert_eq!(input.audio.as_ref().unwrap().filename, "audio.wav");
        assert_eq!(input.audio.as_ref().unwrap().mime, "audio/wav");
        assert_eq!(input.audio.as_ref().unwrap().raw_bytes, 8);
        assert_eq!(input.language, None);
        assert_eq!(input.prompt, None);
        assert_eq!(input.caller_tag, None);
        assert_eq!(input.channel, ChannelRequest::Unspecified);
        assert_eq!(input.mode, None);
    }

    #[test]
    fn parses_language_channel_mode_and_tags() {
        let mut value = wav_request();
        value["language"] = json!("ZH");
        value["contextPrompt"] = json!("专有名词");
        value["callerTag"] = json!("bedcode");
        value["channel"] = json!("local");
        value["preference"] = json!({ "mode": "auto" });
        let input = parse_transcribe_request(&value).unwrap();
        assert_eq!(input.language.as_deref(), Some("zh"));
        assert_eq!(input.prompt.as_deref(), Some("专有名词"));
        assert_eq!(input.caller_tag.as_deref(), Some("bedcode"));
        assert_eq!(input.channel, ChannelRequest::Local);
        assert_eq!(input.mode, Some(Mode::Auto));
    }

    #[test]
    fn auto_language_is_treated_as_unspecified() {
        let mut value = wav_request();
        value["language"] = json!("auto");
        assert_eq!(parse_transcribe_request(&value).unwrap().language, None);

        value["language"] = json!("zhongwen");
        assert_eq!(
            parse_transcribe_request(&value).unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn unknown_channel_is_ignored() {
        let mut value = wav_request();
        value["channel"] = json!("quantum");
        assert_eq!(
            parse_transcribe_request(&value).unwrap().channel,
            ChannelRequest::Unspecified
        );
    }

    #[test]
    fn oversized_prompt_is_rejected() {
        let mut value = wav_request();
        value["contextPrompt"] = json!("字".repeat(MAX_CONTEXT_PROMPT_CHARS + 1));
        assert_eq!(
            parse_transcribe_request(&value).unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn caller_tag_is_trimmed_and_bounded() {
        let mut value = wav_request();
        value["callerTag"] = json!("  ");
        assert_eq!(parse_transcribe_request(&value).unwrap().caller_tag, None);

        value["callerTag"] = json!("x".repeat(200));
        assert_eq!(
            parse_transcribe_request(&value)
                .unwrap()
                .caller_tag
                .unwrap()
                .chars()
                .count(),
            128
        );
    }

    #[test]
    fn invalid_base64_and_empty_audio_are_rejected() {
        let mut value = wav_request();
        value["audio"]["dataBase64"] = json!("not base64!");
        assert_eq!(
            parse_transcribe_request(&value).unwrap_err().kind(),
            "audio-invalid"
        );

        value["audio"]["dataBase64"] = json!("");
        assert_eq!(
            parse_transcribe_request(&value).unwrap_err().kind(),
            "audio-invalid"
        );
    }

    #[test]
    fn oversized_audio_is_rejected_before_any_work() {
        let mut value = wav_request();
        value["audio"]["dataBase64"] = json!(encode_base64(&vec![0u8; MAX_AUDIO_BYTES + 1]));
        let err = parse_transcribe_request(&value).unwrap_err();
        assert_eq!(err.kind(), "audio-too-large");
    }

    #[test]
    fn unsupported_container_is_rejected() {
        let mut value = wav_request();
        value["audio"]["container"] = json!("flac");
        assert_eq!(
            parse_transcribe_request(&value).unwrap_err().kind(),
            "audio-invalid"
        );
    }

    #[test]
    fn pcm_requires_positive_rate_and_one_or_two_channels() {
        let base = |rate: Value, channels: Value| {
            json!({
                "audio": {
                    "container": "pcm",
                    "sampleRate": rate,
                    "channels": channels,
                    "dataBase64": encode_base64(&[0u8; 64])
                }
            })
        };
        for (rate, channels) in [
            (json!(0), json!(1)),
            (json!(16_000), json!(0)),
            (json!(16_000), json!(3)),
            (json!(null), json!(1)),
            (json!(16_000), json!(null)),
        ] {
            assert_eq!(
                parse_transcribe_request(&base(rate, channels))
                    .unwrap_err()
                    .kind(),
                "audio-invalid",
                "rate/channels 组合应被拒绝"
            );
        }
        let input = parse_transcribe_request(&base(json!(48_000), json!(2))).unwrap();
        assert_eq!(input.audio.as_ref().unwrap().filename, "audio.wav");
        assert_eq!(input.audio.as_ref().unwrap().raw_bytes, 64);
        assert_eq!(&input.audio.as_ref().unwrap().bytes[0..4], b"RIFF");
        assert_eq!(
            u32::from_le_bytes([
                input.audio.as_ref().unwrap().bytes[24],
                input.audio.as_ref().unwrap().bytes[25],
                input.audio.as_ref().unwrap().bytes[26],
                input.audio.as_ref().unwrap().bytes[27]
            ]),
            48_000
        );
    }

    #[test]
    fn pcm_requires_even_byte_length() {
        let value = json!({
            "audio": {
                "container": "pcm",
                "sampleRate": 16_000,
                "channels": 1,
                "dataBase64": encode_base64(&[0u8; 63])
            }
        });
        assert_eq!(
            parse_transcribe_request(&value).unwrap_err().kind(),
            "audio-invalid"
        );
    }

    #[test]
    fn mp3_bytes_are_uploaded_verbatim() {
        let payload = b"ID3\x04\x00\x00\x00\x00\x00\x00";
        let value = json!({
            "audio": {
                "container": "mp3",
                "dataBase64": encode_base64(payload)
            }
        });
        let input = parse_transcribe_request(&value).unwrap();
        assert_eq!(input.audio.as_ref().unwrap().bytes, payload);
        assert_eq!(input.audio.as_ref().unwrap().filename, "audio.mp3");
        assert_eq!(input.audio.as_ref().unwrap().mime, "audio/mpeg");
    }
}
