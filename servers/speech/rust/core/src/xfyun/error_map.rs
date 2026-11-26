//! 讯飞实时语音转写（RTASR）错误码映射与消息脱敏
//!
//! 已知字符串码按官方语义分类；未知码一律 `provider-error` 并保留原始 code，
//! 禁止把失败静默成成功。所有对外消息先截断再脱敏。

use crate::error::SpeechError;

use super::limits::REDACTED;

/// 错误消息展示上限（字符）
pub const MAX_ERROR_MESSAGE_CHARS: usize = 200;

/// 讯飞业务码（字符串）→ 服务错误分类
///
/// - `10105`：鉴权失败，文案同时点名服务开通与 IP 白名单两个方向；
/// - `37005`：限流，文案附今日免费额度；
/// - 未知码：`provider-error` 且保留原 code。
pub fn map_provider_code(code: &str) -> SpeechError {
    match code {
        "10105" => SpeechError::AuthFailed(format!(
            "code={code} (activate the realtime service in the console and add this IP to the whitelist)"
        )),
        "10107" | "10110" => SpeechError::AuthFailed(format!(
            "code={code} (check credentials)"
        )),
        "10106" | "16003" => SpeechError::ProtocolMismatch(format!(
            "code={code} (request rejected by protocol)"
        )),
        "10700" | "10202" | "10204" => SpeechError::ProviderError(format!(
            "code={code} (provider engine failure)"
        )),
        "10205" => SpeechError::RateLimited(format!(
            "code={code} (concurrency or request rate exceeded)"
        )),
        "10800" => SpeechError::RateLimited(format!(
            "code={code} (too many requests)"
        )),
        "37005" => SpeechError::RateLimited(format!(
            "code={code} (daily free quota may be exhausted)"
        )),
        other => SpeechError::ProviderError(format!("code={other}")),
    }
}

/// 握手失败（HTTP 状态可缺失）→ 服务错误分类
pub fn map_handshake(status: Option<u16>, detail: &str) -> SpeechError {
    let detail = truncate_message(&redact_secrets_in_text(detail), MAX_ERROR_MESSAGE_CHARS);
    match status {
        Some(code @ (401 | 403)) => SpeechError::AuthFailed(format!(
            "HTTP {code} (check credentials and system clock): {detail}"
        )),
        Some(429) => SpeechError::RateLimited(format!(
            "HTTP 429 (quota or concurrency exceeded): {detail}"
        )),
        Some(code @ 500..=599) => SpeechError::ProviderError(format!("HTTP {code}: {detail}")),
        Some(code) => SpeechError::ProviderError(format!("HTTP {code}: {detail}")),
        None => SpeechError::Network(format!("websocket handshake failed: {detail}")),
    }
}

/// 截断到 `max_chars` 个字符，超出时追加省略号
pub fn truncate_message(message: &str, max_chars: usize) -> String {
    if message.chars().count() <= max_chars {
        return message.to_string();
    }
    let mut out: String = message.chars().take(max_chars).collect();
    out.push('…');
    out
}

/// 抹除文本中的敏感值与 URL query 值
pub fn redact_secrets_in_text(text: &str) -> String {
    mask_key_values(&mask_url_queries(text))
}

fn mask_url_queries(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(index) = rest.find("://") {
        let (head, after) = rest.split_at(index + 3);
        out.push_str(head);
        match after.find('?') {
            Some(query_index) => {
                let (prefix, tail) = after.split_at(query_index + 1);
                out.push_str(prefix);
                let end = tail
                    .find(|character: char| {
                        character.is_whitespace()
                            || matches!(character, '"' | '\'' | ')' | ']' | '}' | '<' | '>')
                    })
                    .unwrap_or(tail.len());
                let (query, remainder) = tail.split_at(end);
                out.push_str(&mask_query_pairs(query));
                rest = remainder;
            }
            None => {
                out.push_str(after);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out
}

fn mask_query_pairs(query: &str) -> String {
    query
        .split('&')
        .map(|pair| match pair.find('=') {
            Some(index) => format!("{}={REDACTED}", &pair[..index]),
            None => pair.to_string(),
        })
        .collect::<Vec<_>>()
        .join("&")
}

fn mask_key_values(text: &str) -> String {
    const KEYS: [&str; 6] = [
        "authorization=",
        "signature=",
        "signa=",
        "api_key=",
        "apikey=",
        "apisecret=",
    ];
    let lower = text.to_ascii_lowercase();
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut index = 0usize;
    while index < text.len() {
        let matched = KEYS.iter().find(|key| lower[index..].starts_with(**key));
        if let Some(key) = matched {
            out.push_str(&text[index..index + key.len()]);
            index += key.len();
            let opening_quote = if index < text.len() && matches!(bytes[index], b'"' | b'\'') {
                let quote = bytes[index];
                out.push(quote as char);
                index += 1;
                Some(quote)
            } else {
                None
            };
            while index < text.len() {
                let byte = bytes[index];
                if let Some(quote) = opening_quote {
                    if byte == quote {
                        break;
                    }
                } else if byte.is_ascii_whitespace()
                    || matches!(
                        byte,
                        b'&' | b'"' | b'\'' | b')' | b']' | b'}' | b',' | b';' | b'<' | b'>'
                    )
                {
                    break;
                }
                index += 1;
            }
            out.push_str(REDACTED);
            if let Some(quote) = opening_quote {
                if index < text.len() && bytes[index] == quote {
                    out.push(quote as char);
                    index += 1;
                }
            }
        } else {
            let character = text[index..]
                .chars()
                .next()
                .expect("index is a char boundary");
            out.push(character);
            index += character.len_utf8();
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_code_table_matches_spec() {
        let cases = [
            ("10105", "auth-failed"),
            ("10107", "auth-failed"),
            ("10110", "auth-failed"),
            ("10106", "protocol-mismatch"),
            ("16003", "protocol-mismatch"),
            ("10700", "provider-error"),
            ("10202", "provider-error"),
            ("10204", "provider-error"),
            ("10205", "rate-limited"),
            ("10800", "rate-limited"),
            ("37005", "rate-limited"),
        ];
        for (code, kind) in cases {
            assert_eq!(map_provider_code(code).kind(), kind, "code {code}");
        }
    }

    #[test]
    fn auth_failed_message_covers_both_activation_and_ip_whitelist() {
        let message = map_provider_code("10105").to_string();
        assert!(message.contains("activate"), "{message}");
        assert!(message.contains("whitelist"), "{message}");
    }

    #[test]
    fn rate_limited_quota_message_mentions_daily_quota() {
        let message = map_provider_code("37005").to_string();
        assert!(message.contains("daily free quota"), "{message}");
    }

    #[test]
    fn unknown_code_keeps_the_code_string() {
        let message = map_provider_code("99999").to_string();
        assert_eq!(map_provider_code("99999").kind(), "provider-error");
        assert!(message.contains("99999"), "{message}");
    }

    #[test]
    fn unknown_code_is_never_silently_successful() {
        for code in ["0", "", "abc", "-1"] {
            assert_eq!(
                map_provider_code(code).kind(),
                "provider-error",
                "code {code}"
            );
        }
    }

    #[test]
    fn handshake_mapping_covers_auth_rate_and_network() {
        assert_eq!(
            map_handshake(Some(401), "unauthorized").kind(),
            "auth-failed"
        );
        assert_eq!(map_handshake(Some(403), "forbidden").kind(), "auth-failed");
        assert!(map_handshake(Some(403), "clock skew")
            .to_string()
            .contains("clock"));
        assert_eq!(map_handshake(Some(429), "too many").kind(), "rate-limited");
        assert_eq!(
            map_handshake(Some(502), "bad gateway").kind(),
            "provider-error"
        );
        assert_eq!(map_handshake(None, "timeout").kind(), "network");
    }

    #[test]
    fn truncation_adds_ellipsis() {
        assert_eq!(truncate_message("abc", 3), "abc");
        assert_eq!(truncate_message("abcdef", 3), "abc…");
        assert_eq!(truncate_message("中文消息", 2), "中文…");
    }

    #[test]
    fn redacts_key_values_including_signa() {
        assert_eq!(
            redact_secrets_in_text("authorization=abc123&host=x"),
            "authorization=********&host=x"
        );
        assert_eq!(
            redact_secrets_in_text("signature=abc"),
            "signature=********"
        );
        assert_eq!(redact_secrets_in_text("signa=abc123"), "signa=********");
        assert_eq!(
            redact_secrets_in_text("signa=\"DtwNmFbqkaOVJdAcyo0tkbbglik=\""),
            "signa=\"********\""
        );
        assert_eq!(
            redact_secrets_in_text("apiSecret=topsecret; other=1"),
            "apiSecret=********; other=1"
        );
        assert_eq!(
            redact_secrets_in_text("api_key=\"abcdef\""),
            "api_key=\"********\""
        );
    }

    #[test]
    fn redacts_url_query_values_but_keeps_keys() {
        assert_eq!(
            redact_secrets_in_text(
                "wss://rtasr.xfyun.cn/v1/ws?appid=a&ts=1&signa=s&lang=cn&punc=1"
            ),
            "wss://rtasr.xfyun.cn/v1/ws?appid=********&ts=********&signa=********&lang=********&punc=********"
        );
        assert_eq!(
            redact_secrets_in_text("see wss://host/path?x=1 for details"),
            "see wss://host/path?x=******** for details"
        );
    }

    #[test]
    fn plain_text_is_unchanged() {
        assert_eq!(
            redact_secrets_in_text("network error: connection reset"),
            "network error: connection reset"
        );
    }
}
