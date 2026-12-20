//! 选图命令（`vision.pick-image`）的纯逻辑：路径扩展名 → MIME、图片字节校验与 base64 编码。
//!
//! 宿主调用（选择器 / 文件读取）由插件侧经 [`crate::pick`] 之外的同名模块适配：
//! 本模块不碰宿主 SDK，native 单测可直接覆盖全部拒绝路径。

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;

use crate::error::{Result, VisionError};
use crate::image::{ALLOWED_MIMES, MAX_IMAGE_BYTES};

/// 已选中的图片（回给前端的形状）
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PickedImage {
    /// 归一后的 MIME（`image/png` 等）
    pub mime: String,
    /// 裸 base64（不带 `data:` 前缀）
    pub data_base64: String,
    /// 原始字节数
    pub bytes: usize,
}

/// 由路径扩展名推断图片 MIME；未知扩展名返回 `None`（不猜内容）。
///
/// 只接受本服务支持的 5 种图片扩展名；查询串 / fragment 会被忽略。
pub fn mime_for_path(path: &str) -> Option<&'static str> {
    let trimmed = path
        .split(['?', '#'])
        .next()
        .unwrap_or(path)
        .trim()
        .trim_end_matches('/');
    let name = trimmed.rsplit(['/', '\\']).next().unwrap_or(trimmed);
    let (_, extension) = name.rsplit_once('.')?;
    match extension.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        _ => None,
    }
}

/// 按魔数嗅探图片 MIME（只认本服务支持的格式）
pub fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"BM") {
        return Some("image/bmp");
    }
    None
}

/// 校验图片字节并编码为回执形状
///
/// 校验顺序：MIME 白名单 → 非空 → 8 MiB 上限 → 魔数与声明 MIME 一致。
/// 内容与声明不符（例如把文本文件改名成 `.png`）显性拒绝，不把损坏数据当成图片。
pub fn picked_from_bytes(mime: &str, bytes: &[u8]) -> Result<PickedImage> {
    let mime = mime.trim().to_ascii_lowercase();
    if !ALLOWED_MIMES.contains(&mime.as_str()) {
        return Err(VisionError::ImageInvalid(format!(
            "unsupported image mime: {mime:?}"
        )));
    }
    if bytes.is_empty() {
        return Err(VisionError::ImageInvalid("image payload is empty".to_string()));
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(VisionError::ImageTooLarge {
            bytes: bytes.len(),
            limit: MAX_IMAGE_BYTES,
        });
    }
    let Some(sniffed) = sniff_image_mime(bytes) else {
        return Err(VisionError::ImageInvalid(
            "file content is not a supported image".to_string(),
        ));
    };
    if sniffed != mime {
        return Err(VisionError::ImageInvalid(format!(
            "image content looks like {sniffed}, not {mime}"
        )));
    }
    Ok(PickedImage {
        mime,
        data_base64: STANDARD.encode(bytes),
        bytes: bytes.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01];

    #[test]
    fn mime_for_path_accepts_supported_extensions_only() {
        assert_eq!(mime_for_path("/tmp/a.png"), Some("image/png"));
        assert_eq!(mime_for_path("C:\\pics\\b.JPEG"), Some("image/jpeg"));
        assert_eq!(mime_for_path("content://media/1.webp?x=1"), Some("image/webp"));
        assert_eq!(mime_for_path("/tmp/c.gif"), Some("image/gif"));
        assert_eq!(mime_for_path("/tmp/d.bmp"), Some("image/bmp"));
        assert_eq!(mime_for_path("/tmp/e.txt"), None);
        assert_eq!(mime_for_path("/tmp/no-extension"), None);
        assert_eq!(mime_for_path("/tmp/a.svg"), None);
    }

    #[test]
    fn sniff_recognizes_supported_signatures() {
        assert_eq!(sniff_image_mime(PNG), Some("image/png"));
        assert_eq!(sniff_image_mime(&[0xff, 0xd8, 0xff, 0x00]), Some("image/jpeg"));
        assert_eq!(sniff_image_mime(b"GIF89a..."), Some("image/gif"));
        assert_eq!(sniff_image_mime(b"RIFF1234WEBP..."), Some("image/webp"));
        assert_eq!(sniff_image_mime(b"BM...."), Some("image/bmp"));
        assert_eq!(sniff_image_mime(b"hello"), None);
    }

    #[test]
    fn picked_from_bytes_encodes_valid_png() {
        let picked = picked_from_bytes("image/png", PNG).unwrap();
        assert_eq!(picked.mime, "image/png");
        assert_eq!(picked.bytes, PNG.len());
        assert_eq!(
            picked.data_base64,
            STANDARD.encode(PNG)
        );
        let normalized = crate::ImageInput::normalize(&picked.data_base64, &picked.mime).unwrap();
        assert_eq!(normalized.decoded_len(), PNG.len());
    }

    #[test]
    fn picked_from_bytes_rejects_unsupported_mime_empty_and_mismatch() {
        assert_eq!(
            picked_from_bytes("image/svg+xml", PNG).unwrap_err().kind(),
            "image-invalid"
        );
        assert_eq!(
            picked_from_bytes("image/png", &[]).unwrap_err().kind(),
            "image-invalid"
        );
        assert_eq!(
            picked_from_bytes("image/png", b"plain text").unwrap_err().kind(),
            "image-invalid"
        );
        assert_eq!(
            picked_from_bytes("image/jpeg", PNG).unwrap_err().kind(),
            "image-invalid"
        );
    }

    #[test]
    fn picked_from_bytes_rejects_oversized_payload() {
        let mut oversized = PNG.to_vec();
        oversized.resize(MAX_IMAGE_BYTES + 1, 0);
        assert_eq!(
            picked_from_bytes("image/png", &oversized).unwrap_err().kind(),
            "image-too-large"
        );
    }
}
