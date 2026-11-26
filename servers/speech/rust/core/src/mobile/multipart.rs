//! OpenAI 兼容转写的 multipart 请求体组装
//!
//! 字段顺序固定为 `model` → 可选 `language` → 可选 `prompt` → 文件 `file`；
//! 文件字段的字节直接嵌入请求体，整体再由宿主 HTTP 出站按二进制发送。

use crate::error::{Result, SpeechError};

/// 音频文件片段
#[derive(Debug, Clone, Copy)]
pub struct MultipartAudio<'a> {
    /// 文件名（含扩展名）
    pub filename: &'a str,
    /// MIME 类型
    pub mime: &'a str,
    /// 原始音频字节
    pub bytes: &'a [u8],
}

/// 组装完成的 multipart 请求
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MultipartRequest {
    /// boundary
    pub boundary: String,
    /// Content-Type 头值
    pub content_type: String,
    /// 请求体
    pub body: Vec<u8>,
}

/// 组装 multipart 请求体；边界由调用方使用本端可信随机源生成。
///
/// `language` 为 `None` 或 `auto` 时不发送该字段；`prompt` 为空白时不发送。
pub fn build_multipart(
    boundary: &str,
    model: &str,
    language: Option<&str>,
    prompt: Option<&str>,
    audio: &MultipartAudio<'_>,
) -> Result<MultipartRequest> {
    validate_boundary(boundary)?;
    validate_field("model", model)?;
    if let Some(language) = language.filter(|value| !is_auto_language(value)) {
        validate_field("language", language)?;
    }
    if let Some(prompt) = prompt.filter(|value| !value.trim().is_empty()) {
        validate_field("prompt", prompt)?;
    }
    validate_header_value("filename", audio.filename)?;
    if audio.filename.contains('"') {
        return Err(SpeechError::InvalidSettings(
            "multipart filename must not contain quotes".to_string(),
        ));
    }
    validate_header_value("content-type", audio.mime)?;

    let delimiter = format!("--{boundary}");
    for value in [
        model,
        language.unwrap_or_default(),
        prompt.unwrap_or_default(),
    ] {
        if value
            .as_bytes()
            .windows(delimiter.len())
            .any(|window| window == delimiter.as_bytes())
        {
            return Err(SpeechError::InvalidSettings(
                "multipart field collides with boundary".to_string(),
            ));
        }
    }
    if audio
        .bytes
        .windows(delimiter.len())
        .any(|window| window == delimiter.as_bytes())
    {
        return Err(SpeechError::InvalidSettings(
            "multipart audio collides with boundary".to_string(),
        ));
    }

    let model = model.trim();
    let language = language
        .filter(|value| !is_auto_language(value))
        .map(str::trim);
    let prompt = prompt
        .filter(|value| !value.trim().is_empty())
        .map(str::trim);
    let mut body = Vec::with_capacity(audio.bytes.len() + 768);
    push_field(&mut body, boundary, "model", model);
    if let Some(language) = language {
        push_field(&mut body, boundary, "language", language);
    }
    if let Some(prompt) = prompt {
        push_field(&mut body, boundary, "prompt", prompt);
    }
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\nContent-Type: {}\r\n\r\n",
            audio.filename, audio.mime
        )
        .as_bytes(),
    );
    body.extend_from_slice(audio.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    Ok(MultipartRequest {
        boundary: boundary.to_string(),
        content_type: format!("multipart/form-data; boundary={boundary}"),
        body,
    })
}

fn validate_boundary(boundary: &str) -> Result<()> {
    if boundary.is_empty()
        || boundary.len() > 70
        || !boundary
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(SpeechError::InvalidSettings(
            "multipart boundary must be 1-70 ASCII letters, digits, hyphens or underscores"
                .to_string(),
        ));
    }
    Ok(())
}

fn validate_field(name: &str, value: &str) -> Result<()> {
    if name == "model" && value.trim().is_empty() {
        return Err(SpeechError::InvalidSettings(
            "multipart model must not be empty".to_string(),
        ));
    }
    validate_header_value(name, value)
}

fn validate_header_value(name: &str, value: &str) -> Result<()> {
    if value.contains(['\r', '\n']) {
        return Err(SpeechError::InvalidSettings(format!(
            "multipart {name} must not contain line breaks"
        )));
    }
    Ok(())
}

fn is_auto_language(language: &str) -> bool {
    let language = language.trim();
    language.is_empty() || language.eq_ignore_ascii_case("auto")
}

fn push_field(body: &mut Vec<u8>, boundary: &str, name: &str, value: &str) {
    body.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n")
            .as_bytes(),
    );
    body.extend_from_slice(value.as_bytes());
    body.extend_from_slice(b"\r\n");
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOUNDARY: &str = "----wasmnest-test-boundary";

    fn audio() -> MultipartAudio<'static> {
        MultipartAudio {
            filename: "audio.wav",
            mime: "audio/wav",
            bytes: b"RIFFDATA",
        }
    }

    fn body_text(body: &[u8]) -> String {
        String::from_utf8_lossy(body).to_string()
    }

    #[test]
    fn fields_appear_in_fixed_order() {
        let request = build_multipart(
            BOUNDARY,
            "whisper-1",
            Some("zh"),
            Some("专有名词"),
            &audio(),
        )
        .unwrap();
        assert_eq!(
            request.content_type,
            format!("multipart/form-data; boundary={BOUNDARY}")
        );
        let text = body_text(&request.body);
        let model = text.find("name=\"model\"").unwrap();
        let language = text.find("name=\"language\"").unwrap();
        let prompt = text.find("name=\"prompt\"").unwrap();
        let file = text.find("name=\"file\"").unwrap();
        assert!(model < language && language < prompt && prompt < file);
        assert!(text.starts_with(&format!("--{BOUNDARY}\r\n")));
        assert!(text.ends_with(&format!("\r\n--{BOUNDARY}--\r\n")));
        assert!(text.contains("filename=\"audio.wav\""));
        assert!(text.contains("Content-Type: audio/wav"));
        assert!(text.contains("whisper-1"));
        assert!(text.contains("专有名词"));
        assert!(!text.contains("endpoint"));
        assert!(!text.contains("Authorization"));
    }

    #[test]
    fn auto_language_and_blank_prompt_are_omitted() {
        for language in [None, Some("auto"), Some("AUTO"), Some(" ")] {
            let request =
                build_multipart(BOUNDARY, "whisper-1", language, Some("  "), &audio()).unwrap();
            let text = body_text(&request.body);
            assert!(!text.contains("name=\"language\""), "language={language:?}");
            assert!(!text.contains("name=\"prompt\""), "language={language:?}");
        }
    }

    #[test]
    fn audio_bytes_are_embedded_verbatim() {
        let request = build_multipart(BOUNDARY, "whisper-1", None, None, &audio()).unwrap();
        let position = request
            .body
            .windows(audio().bytes.len())
            .position(|window| window == audio().bytes)
            .expect("音频字节必须原样出现在请求体");
        let header = String::from_utf8_lossy(&request.body[..position]);
        assert!(header.contains("filename=\"audio.wav\""));
    }

    #[test]
    fn empty_optional_fields_are_still_well_formed() {
        let request = build_multipart(BOUNDARY, "whisper-1", None, None, &audio()).unwrap();
        let text = body_text(&request.body);
        assert_eq!(text.matches(&format!("--{BOUNDARY}")).count(), 3);
    }

    #[test]
    fn rejects_header_injection_in_every_header_bearing_field() {
        for injected in ["bad\r\nX-Evil: yes", "bad\nX-Evil: yes"] {
            assert!(build_multipart(BOUNDARY, injected, None, None, &audio()).is_err());
            assert!(
                build_multipart(BOUNDARY, "whisper-1", Some(injected), None, &audio()).is_err()
            );
            assert!(
                build_multipart(BOUNDARY, "whisper-1", None, Some(injected), &audio()).is_err()
            );
            assert!(build_multipart(
                BOUNDARY,
                "whisper-1",
                None,
                None,
                &MultipartAudio {
                    filename: injected,
                    ..audio()
                },
            )
            .is_err());
            assert!(build_multipart(
                BOUNDARY,
                "whisper-1",
                None,
                None,
                &MultipartAudio {
                    mime: injected,
                    ..audio()
                },
            )
            .is_err());
        }
    }

    #[test]
    fn rejects_empty_model_quoted_filename_and_invalid_boundary() {
        assert!(build_multipart(BOUNDARY, "  ", None, None, &audio()).is_err());
        assert!(build_multipart(
            BOUNDARY,
            "whisper-1",
            None,
            None,
            &MultipartAudio {
                filename: "a\"b.wav",
                ..audio()
            },
        )
        .is_err());
        for boundary in ["", "bad boundary", "bad\r\nboundary", &"x".repeat(71)] {
            assert!(build_multipart(boundary, "whisper-1", None, None, &audio()).is_err());
        }
    }

    #[test]
    fn rejects_boundary_collisions_in_fields_and_audio() {
        let collision = format!("prefix--{BOUNDARY}suffix");
        assert!(build_multipart(BOUNDARY, &collision, None, None, &audio()).is_err());
        assert!(build_multipart(BOUNDARY, "whisper-1", Some(&collision), None, &audio()).is_err());
        assert!(build_multipart(BOUNDARY, "whisper-1", None, Some(&collision), &audio()).is_err());
        assert!(build_multipart(
            BOUNDARY,
            "whisper-1",
            None,
            None,
            &MultipartAudio {
                bytes: collision.as_bytes(),
                ..audio()
            },
        )
        .is_err());
    }
}
