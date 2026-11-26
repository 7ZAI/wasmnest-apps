//! HTTP 状态与错误映射
//!
//! 上游正文可能包含凭据、请求参数或用户内容，只保留状态码与正文长度用于排障。

use crate::error::SpeechError;

/// 映射非 2xx 状态
pub fn map_http_status(status: u16, body_bytes: usize) -> SpeechError {
    let summary = format!("upstream response body omitted ({body_bytes} bytes)");
    match status {
        401 | 403 => SpeechError::AuthFailed(format!("HTTP {status}: {summary}")),
        429 => SpeechError::RateLimited(format!("HTTP {status}: {summary}")),
        _ => SpeechError::ProviderError(format!("HTTP {status}: {summary}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_codes_map_to_stable_kinds() {
        let cases = [
            (401, "auth-failed"),
            (403, "auth-failed"),
            (429, "rate-limited"),
            (408, "provider-error"),
            (500, "provider-error"),
            (502, "provider-error"),
            (400, "provider-error"),
            (404, "provider-error"),
        ];
        for (status, expected) in cases {
            assert_eq!(map_http_status(status, 4).kind(), expected, "HTTP {status}");
        }
    }

    #[test]
    fn message_keeps_status_and_body_size_but_not_body_content() {
        let secret = "Authorization: Bearer sk-provider-secret";
        let message = map_http_status(500, secret.len()).to_string();
        assert!(message.contains("500"));
        assert!(message.contains(&format!("{} bytes", secret.len())));
        assert!(!message.contains(secret));
        assert!(!message.contains("sk-provider-secret"));
    }

    #[test]
    fn empty_body_is_reported_without_fabricated_content() {
        assert_eq!(
            map_http_status(400, 0).to_string(),
            "provider error: HTTP 400: upstream response body omitted (0 bytes)"
        );
    }
}
