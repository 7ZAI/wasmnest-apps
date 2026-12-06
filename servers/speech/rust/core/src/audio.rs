//! 音频输入的形状校验与容器处理
//!
//! - 本地推理只接受 16 kHz 单声道 S16LE（裸 PCM 或 PCM WAV）；
//! - 远端供应商接受 WAV / MP3 / M4A / WEBM / OGG 原始字节；裸 PCM 包一层 WAV；
//! - 单次原始字节上限 [`MAX_AUDIO_BYTES`]（base64 膨胀 + 64 MiB wasm 内存余量）。

use base64::Engine as _;
use serde::Deserialize;

use crate::error::{Result, SpeechError};

/// 单次识别原始音频字节上限（8 MiB）
pub const MAX_AUDIO_BYTES: usize = 8 * 1024 * 1024;

/// 固定采样率（本地归一目标）
pub const SAMPLE_RATE: u32 = 16_000;

/// 固定声道数（本地归一目标）
pub const CHANNELS: u16 = 1;

/// 直连接收的音频输入
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioInput {
    /// 容器：`wav` / `mp3` / `m4a` / `webm` / `ogg` / `pcm`
    #[serde(default = "default_container")]
    pub container: String,
    /// 裸 PCM 必须给；WAV 由头部提供
    pub sample_rate: Option<u32>,
    /// 裸 PCM 必须给；WAV 由头部提供
    pub channels: Option<u16>,
    /// 原始字节（base64）
    #[serde(default)]
    pub data_base64: String,
}

fn default_container() -> String {
    "wav".to_string()
}

impl AudioInput {
    /// 解码并做体积/容器基础校验
    pub fn decode(&self) -> Result<Vec<u8>> {
        ensure_decoded_audio_size(&self.data_base64)?;
        let bytes = decode_base64(&self.data_base64)?;
        if bytes.is_empty() {
            return Err(SpeechError::AudioInvalid("audio is empty".to_string()));
        }
        if bytes.len() > MAX_AUDIO_BYTES {
            return Err(SpeechError::AudioTooLarge {
                bytes: bytes.len(),
                limit: MAX_AUDIO_BYTES,
            });
        }
        let container = self.container.trim().to_ascii_lowercase();
        match container.as_str() {
            "wav" | "mp3" | "m4a" | "webm" | "ogg" | "pcm" => Ok(bytes),
            other => Err(SpeechError::AudioInvalid(format!(
                "unsupported audio container: {other}"
            ))),
        }
    }

    /// 归一为本地推理需要的 16 kHz 单声道 S16LE
    pub fn to_local_pcm(&self) -> Result<Vec<u8>> {
        let bytes = self.decode()?;
        let container = self.container.trim().to_ascii_lowercase();
        match container.as_str() {
            "wav" => parse_pcm_wav(&bytes),
            "pcm" => {
                let sample_rate = self.sample_rate.unwrap_or(SAMPLE_RATE);
                let channels = self.channels.unwrap_or(CHANNELS);
                validate_pcm_shape(&bytes, sample_rate, channels)?;
                Ok(bytes)
            }
            _ => Err(SpeechError::AudioUnsupportedLocal(format!(
                "local inference accepts wav or pcm, got {container}"
            ))),
        }
    }

    /// 远端供应商的 (字节, 文件名, MIME)
    pub fn to_remote_body(&self) -> Result<(Vec<u8>, String, &'static str)> {
        let bytes = self.decode()?;
        let container = self.container.trim().to_ascii_lowercase();
        match container.as_str() {
            "wav" => Ok((bytes, "audio.wav".to_string(), "audio/wav")),
            "mp3" => Ok((bytes, "audio.mp3".to_string(), "audio/mpeg")),
            "m4a" => Ok((bytes, "audio.m4a".to_string(), "audio/mp4")),
            "webm" => Ok((bytes, "audio.webm".to_string(), "audio/webm")),
            "ogg" => Ok((bytes, "audio.ogg".to_string(), "audio/ogg")),
            "pcm" => {
                let sample_rate = self.sample_rate.unwrap_or(SAMPLE_RATE);
                let channels = self.channels.unwrap_or(CHANNELS);
                validate_pcm_shape(&bytes, sample_rate, channels)?;
                Ok((
                    wrap_pcm_as_wav(&bytes, sample_rate, channels),
                    "audio.wav".to_string(),
                    "audio/wav",
                ))
            }
            other => Err(SpeechError::AudioInvalid(format!(
                "unsupported audio container: {other}"
            ))),
        }
    }
}

/// 校验裸 PCM 的形状（16 kHz / 单声道 / 偶数长度）
pub fn validate_pcm_shape(bytes: &[u8], sample_rate: u32, channels: u16) -> Result<()> {
    if sample_rate != SAMPLE_RATE {
        return Err(SpeechError::AudioInvalid(format!(
            "pcm sample rate must be {SAMPLE_RATE} Hz, got {sample_rate}"
        )));
    }
    if channels != CHANNELS {
        return Err(SpeechError::AudioInvalid(format!(
            "pcm channels must be {CHANNELS}, got {channels}"
        )));
    }
    if !bytes.len().is_multiple_of(2) {
        return Err(SpeechError::AudioInvalid(
            "pcm byte length must be even for s16le".to_string(),
        ));
    }
    Ok(())
}

/// 从 WAV 中提取 16 kHz 单声道 S16LE PCM（只接受 PCM / 16-bit）
pub fn parse_pcm_wav(bytes: &[u8]) -> Result<Vec<u8>> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(SpeechError::AudioInvalid(
            "not a RIFF/WAVE file".to_string(),
        ));
    }
    let mut fmt: Option<(u32, u16, u16)> = None;
    let mut data: Option<&[u8]> = None;
    let mut offset = 12usize;
    while offset + 8 <= bytes.len() {
        let id = &bytes[offset..offset + 4];
        let size = u32::from_le_bytes([
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
        ]) as usize;
        let body_start = offset + 8;
        let body_end = body_start
            .checked_add(size)
            .ok_or_else(|| SpeechError::AudioInvalid("wav chunk size overflow".to_string()))?;
        if body_end > bytes.len() {
            return Err(SpeechError::AudioInvalid(
                "wav chunk exceeds file length".to_string(),
            ));
        }
        match id {
            b"fmt " => {
                if size < 16 {
                    return Err(SpeechError::AudioInvalid(
                        "wav fmt chunk too short".to_string(),
                    ));
                }
                let format = u16::from_le_bytes([bytes[body_start], bytes[body_start + 1]]);
                let channels = u16::from_le_bytes([bytes[body_start + 2], bytes[body_start + 3]]);
                let sample_rate = u32::from_le_bytes([
                    bytes[body_start + 4],
                    bytes[body_start + 5],
                    bytes[body_start + 6],
                    bytes[body_start + 7],
                ]);
                let bits = u16::from_le_bytes([bytes[body_start + 14], bytes[body_start + 15]]);
                if format != 1 || bits != 16 {
                    return Err(SpeechError::AudioInvalid(
                        "wav must be 16-bit PCM".to_string(),
                    ));
                }
                validate_pcm_shape(&[0, 0], sample_rate, channels)?;
                fmt = Some((sample_rate, channels, bits));
            }
            b"data" => data = Some(&bytes[body_start..body_end]),
            _ => {}
        }
        // chunks 按偶数字节对齐
        offset = body_end + (size & 1);
    }
    if fmt.is_none() {
        return Err(SpeechError::AudioInvalid(
            "wav missing fmt chunk".to_string(),
        ));
    }
    let data =
        data.ok_or_else(|| SpeechError::AudioInvalid("wav missing data chunk".to_string()))?;
    let mut out = data.to_vec();
    out.truncate(out.len() - (out.len() % 2));
    Ok(out)
}

/// 把裸 PCM 包成 16-bit WAV（44 字节头）
pub fn wrap_pcm_as_wav(pcm: &[u8], sample_rate: u32, channels: u16) -> Vec<u8> {
    let bits = 16u16;
    let block_align = channels * bits / 8;
    let byte_rate = sample_rate * u32::from(block_align);
    let data_len = pcm.len() as u32;
    let mut out = Vec::with_capacity(44 + pcm.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&bits.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    out.extend_from_slice(pcm);
    out
}

/// 解码 WebView 采集的 32-bit 小端浮点样本
pub fn decode_f32_le(bytes: &[u8]) -> Result<Vec<f32>> {
    if bytes.is_empty() {
        return Err(SpeechError::AudioInvalid(
            "captured audio chunk is empty".to_string(),
        ));
    }
    if !bytes.len().is_multiple_of(4) {
        return Err(SpeechError::AudioInvalid(
            "captured audio chunk must be 32-bit float samples".to_string(),
        ));
    }
    Ok(bytes
        .chunks(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect())
}

/// Float32 [-1, 1] 样本转 16-bit 小端 PCM
pub fn encode_pcm16_le(samples: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        let value = sample.clamp(-1.0, 1.0);
        let scaled = if value < 0.0 {
            (value * 0x8000 as f32).round() as i16
        } else {
            (value * 0x7fff as f32).round() as i16
        };
        out.extend_from_slice(&scaled.to_le_bytes());
    }
    out
}

/// 线性插值重采样；目标与源相同时原样返回
pub fn resample_linear(input: &[f32], source_rate: u32, target_rate: u32) -> Vec<f32> {
    if source_rate == target_rate || input.is_empty() || source_rate == 0 || target_rate == 0 {
        return input.to_vec();
    }
    let ratio = source_rate as f64 / target_rate as f64;
    let length = ((input.len() as f64) / ratio).round().max(1.0) as usize;
    let mut output = Vec::with_capacity(length);
    for index in 0..length {
        let position = index as f64 * ratio;
        let left = position.floor() as usize;
        let right = (left + 1).min(input.len() - 1);
        let weight = (position - left as f64) as f32;
        output.push(input[left] * (1.0 - weight) + input[right] * weight);
    }
    output
}

/// 跨块保持插值位置的流式重采样器
#[derive(Debug, Clone)]
pub struct StreamingResampler {
    ratio: f64,
    buffer: Vec<f32>,
    buffer_start: f64,
    next_position: f64,
}

impl StreamingResampler {
    /// 按源与目标采样率创建
    pub fn new(source_rate: u32, target_rate: u32) -> Self {
        Self {
            ratio: source_rate as f64 / target_rate as f64,
            buffer: Vec::new(),
            buffer_start: 0.0,
            next_position: 0.0,
        }
    }

    /// 追加一块样本并返回本次可产出的重采样样本
    pub fn push(&mut self, input: &[f32]) -> Vec<f32> {
        if self.ratio == 1.0 || input.is_empty() {
            return input.to_vec();
        }
        self.buffer.extend_from_slice(input);
        let end = self.buffer_start + self.buffer.len() as f64 - 1.0;
        let mut output = Vec::new();
        while self.next_position <= end {
            let local = self.next_position - self.buffer_start;
            let left = local.floor() as usize;
            let right = (left + 1).min(self.buffer.len() - 1);
            let weight = (local - left as f64) as f32;
            output.push(self.buffer[left] * (1.0 - weight) + self.buffer[right] * weight);
            self.next_position += self.ratio;
        }
        let drop = (self.next_position.floor() - self.buffer_start).max(0.0) as usize;
        if drop > 0 {
            let drop = drop.min(self.buffer.len());
            self.buffer.drain(..drop);
            self.buffer_start += drop as f64;
        }
        output
    }
}

/// 在分配解码缓冲区前，按标准 base64 编码长度拒绝超限音频
pub fn ensure_decoded_audio_size(value: &str) -> Result<()> {
    let padding = value.bytes().rev().take_while(|byte| *byte == b'=').count();
    let significant = value.len() - padding;
    let estimate = match significant % 4 {
        0 => significant / 4 * 3,
        2 => significant / 4 * 3 + 1,
        3 => significant / 4 * 3 + 2,
        _ => return Ok(()),
    };
    if estimate > MAX_AUDIO_BYTES {
        return Err(SpeechError::AudioTooLarge {
            bytes: estimate,
            limit: MAX_AUDIO_BYTES,
        });
    }
    Ok(())
}

/// 解码 base64（标准字母表）
pub fn decode_base64(value: &str) -> Result<Vec<u8>> {
    base64::engine::general_purpose::STANDARD
        .decode(value)
        .map_err(|err| SpeechError::AudioInvalid(format!("invalid base64 audio: {err}")))
}

/// 编码 base64（标准字母表；远端 multipart 音频上载使用）
pub fn encode_base64(value: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(pcm: &[u8], sample_rate: u32, channels: u16) -> Vec<u8> {
        wrap_pcm_as_wav(pcm, sample_rate, channels)
    }

    #[test]
    fn wav_round_trip() {
        let pcm = vec![0u8; 3200];
        let bytes = wav(&pcm, 16_000, 1);
        assert_eq!(parse_pcm_wav(&bytes).unwrap(), pcm);
    }

    #[test]
    fn rejects_non_pcm_wav() {
        let mut bytes = wav(&[0u8; 32], 16_000, 1);
        // fmt format = 3 (IEEE float)
        bytes[20] = 3;
        assert!(parse_pcm_wav(&bytes).is_err());
    }

    #[test]
    fn rejects_wrong_rate() {
        let bytes = wav(&[0u8; 32], 48_000, 1);
        assert!(parse_pcm_wav(&bytes).is_err());
    }

    #[test]
    fn pcm_input_validates_shape() {
        let input = AudioInput {
            container: "pcm".to_string(),
            sample_rate: Some(16_000),
            channels: Some(1),
            data_base64: encode_base64(&[0u8; 64]),
        };
        assert_eq!(input.to_local_pcm().unwrap().len(), 64);
        let bad = AudioInput {
            container: "pcm".to_string(),
            sample_rate: Some(48_000),
            channels: Some(1),
            data_base64: encode_base64(&[0u8; 64]),
        };
        assert!(bad.to_local_pcm().is_err());
    }

    #[test]
    fn oversized_audio_is_rejected() {
        let input = AudioInput {
            container: "pcm".to_string(),
            sample_rate: Some(16_000),
            channels: Some(1),
            data_base64: encode_base64(&vec![0u8; MAX_AUDIO_BYTES + 2]),
        };
        let err = input.decode().unwrap_err();
        assert_eq!(err.kind(), "audio-too-large");
    }

    #[test]
    fn encoded_size_preflight_accepts_exact_limit_and_rejects_one_byte_over() {
        ensure_decoded_audio_size(&encode_base64(&vec![0u8; MAX_AUDIO_BYTES])).unwrap();
        let error =
            ensure_decoded_audio_size(&encode_base64(&vec![0u8; MAX_AUDIO_BYTES + 1])).unwrap_err();
        assert_eq!(error.kind(), "audio-too-large");
        match error {
            SpeechError::AudioTooLarge { bytes, limit } => {
                assert_eq!(bytes, MAX_AUDIO_BYTES + 1);
                assert_eq!(limit, MAX_AUDIO_BYTES);
            }
            other => panic!("unexpected error: {other}"),
        }
    }

    #[test]
    fn encoded_size_preflight_leaves_malformed_short_input_to_decoder() {
        ensure_decoded_audio_size("A").unwrap();
        assert_eq!(decode_base64("A").unwrap_err().kind(), "audio-invalid");
    }

    #[test]
    fn local_rejects_mp3() {
        let input = AudioInput {
            container: "mp3".to_string(),
            sample_rate: None,
            channels: None,
            data_base64: encode_base64(b"ID3"),
        };
        assert_eq!(
            input.to_local_pcm().unwrap_err().kind(),
            "audio-unsupported-local"
        );
    }

    #[test]
    fn remote_wraps_pcm() {
        let input = AudioInput {
            container: "pcm".to_string(),
            sample_rate: Some(16_000),
            channels: Some(1),
            data_base64: encode_base64(&[0u8; 64]),
        };
        let (bytes, name, mime) = input.to_remote_body().unwrap();
        assert_eq!(name, "audio.wav");
        assert_eq!(mime, "audio/wav");
        assert_eq!(&bytes[0..4], b"RIFF");
    }

    #[test]
    fn float32_samples_round_trip_and_encode_pcm16() {
        let samples = [0.0f32, 0.5, -0.5, 1.5, -1.5];
        let mut bytes = Vec::new();
        for sample in samples {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        let decoded = decode_f32_le(&bytes).unwrap();
        assert_eq!(decoded, samples);
        let pcm = encode_pcm16_le(&decoded);
        assert_eq!(pcm.len(), samples.len() * 2);
        let first = i16::from_le_bytes([pcm[0], pcm[1]]);
        let second = i16::from_le_bytes([pcm[2], pcm[3]]);
        let fourth = i16::from_le_bytes([pcm[6], pcm[7]]);
        assert_eq!(first, 0);
        assert_eq!(second, 16_384);
        assert_eq!(fourth, i16::MAX);
    }

    #[test]
    fn float32_decoder_rejects_malformed_lengths() {
        assert_eq!(
            decode_f32_le(&[0, 1, 2]).unwrap_err().kind(),
            "audio-invalid"
        );
        assert_eq!(decode_f32_le(&[]).unwrap_err().kind(), "audio-invalid");
    }

    #[test]
    fn resample_linear_matches_expected_length() {
        let input = vec![0.0f32; 4800];
        assert_eq!(resample_linear(&input, 48_000, 16_000).len(), 1600);
        assert_eq!(resample_linear(&input, 16_000, 16_000), input);
    }

    #[test]
    fn streaming_resampler_preserves_continuity_across_chunks() {
        let mut resampler = StreamingResampler::new(48_000, 16_000);
        let first = resampler.push(&vec![0.0f32; 4096]);
        let second = resampler.push(&vec![0.0f32; 4096]);
        let total = first.len() + second.len();
        assert!(
            (2730..=2732).contains(&total),
            "unexpected resampled length: {total}"
        );
    }
}
