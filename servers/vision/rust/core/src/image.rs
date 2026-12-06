//! 图片输入形状与校验
//!
//! 服务只接受内存里的 base64 图片（前端经文件选择读取后传入）：宿主 `http_fetch`
//! 的请求体必须是字符串，二进制 / multipart 上传不在输入形状内。图片不落盘、
//! 不进记录、不进日志。

use base64::Engine as _;
use serde::Deserialize;

use crate::error::{Result, VisionError};

/// 单张图片解码后的字节上限（8 MiB）
pub const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;

/// 允许的图片 MIME
pub const ALLOWED_MIMES: [&str; 5] = [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "image/bmp",
];

/// 图片输入
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInput {
    /// 裸 base64（不带 `data:` 前缀）
    pub data_base64: String,
    /// MIME（`image/png` 等）
    pub mime: String,
}

impl ImageInput {
    /// 归一：接受前端直接给的 data URL 或裸 base64，并校验 MIME 与体积。
    pub fn normalize(data_base64: &str, mime: &str) -> Result<Self> {
        let (mime, payload) = split_data_url(data_base64, mime);
        let mime = mime.trim().to_ascii_lowercase();
        if !ALLOWED_MIMES.contains(&mime.as_str()) {
            return Err(VisionError::ImageInvalid(format!(
                "unsupported image mime: {mime:?}"
            )));
        }
        let payload: String = payload
            .chars()
            .filter(|ch| !ch.is_ascii_whitespace())
            .collect();
        if payload.is_empty() {
            return Err(VisionError::ImageInvalid("image payload is empty".to_string()));
        }
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(payload.as_bytes())
            .map_err(|err| VisionError::ImageInvalid(format!("invalid base64: {err}")))?;
        if decoded.len() > MAX_IMAGE_BYTES {
            return Err(VisionError::ImageTooLarge {
                bytes: decoded.len(),
                limit: MAX_IMAGE_BYTES,
            });
        }
        Ok(Self {
            data_base64: payload,
            mime,
        })
    }

    /// 解码后字节数（调用前已校验，失败按 0 处理）
    pub fn decoded_len(&self) -> usize {
        base64::engine::general_purpose::STANDARD
            .decode(self.data_base64.as_bytes())
            .map(|bytes| bytes.len())
            .unwrap_or(0)
    }

    /// 裸 base64
    pub fn data_base64(&self) -> &str {
        &self.data_base64
    }

    /// data URL
    pub fn data_url(&self) -> String {
        format!("data:{};base64,{}", self.mime, self.data_base64)
    }
}

/// 剥离可选的 `data:<mime>;base64,` 前缀；显式 mime 优先于前缀。
fn split_data_url<'a>(data: &'a str, mime: &'a str) -> (&'a str, &'a str) {
    if let Some(rest) = data.strip_prefix("data:") {
        if let Some((meta, payload)) = rest.split_once(',') {
            let declared = meta
                .split(';')
                .next()
                .filter(|value| !value.is_empty())
                .unwrap_or(mime);
            let mime = if mime.trim().is_empty() {
                declared
            } else {
                mime
            };
            return (mime, payload);
        }
    }
    (mime, data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_plain_base64() {
        let image = ImageInput::normalize("aGVsbG8=", "image/png").unwrap();
        assert_eq!(image.mime, "image/png");
        assert_eq!(image.decoded_len(), 5);
        assert_eq!(image.data_url(), "data:image/png;base64,aGVsbG8=");
    }

    #[test]
    fn normalizes_data_url_and_strips_prefix() {
        let image = ImageInput::normalize("data:image/jpeg;base64,aGVsbG8=", "").unwrap();
        assert_eq!(image.mime, "image/jpeg");
        assert_eq!(image.data_base64, "aGVsbG8=");
    }

    #[test]
    fn explicit_mime_wins_over_prefix() {
        let image = ImageInput::normalize("data:image/png;base64,aGVsbG8=", "image/webp").unwrap();
        assert_eq!(image.mime, "image/webp");
    }

    #[test]
    fn whitespace_in_base64_is_tolerated() {
        let image = ImageInput::normalize("aGVs\nbG8=", "image/png").unwrap();
        assert_eq!(image.data_base64, "aGVsbG8=");
    }

    #[test]
    fn rejects_unknown_mime() {
        assert_eq!(
            ImageInput::normalize("aGVsbG8=", "image/svg+xml")
                .unwrap_err()
                .kind(),
            "image-invalid"
        );
    }

    #[test]
    fn rejects_invalid_base64() {
        assert_eq!(
            ImageInput::normalize("not base64 !!!", "image/png")
                .unwrap_err()
                .kind(),
            "image-invalid"
        );
    }

    #[test]
    fn rejects_empty_payload() {
        assert_eq!(
            ImageInput::normalize("   ", "image/png").unwrap_err().kind(),
            "image-invalid"
        );
    }

    #[test]
    fn rejects_oversized_image() {
        let oversized = "A".repeat((MAX_IMAGE_BYTES / 3 + 8) * 4);
        let error = ImageInput::normalize(&oversized, "image/png").unwrap_err();
        assert_eq!(error.kind(), "image-too-large");
    }
}
