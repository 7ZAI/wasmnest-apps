//! 讯飞实时语音转写（RTASR）的握手签名、时间与连接 URL
//!
//! 签名链：`base = md5hex(appid + ts)`，`signa = base64(HmacSHA1(apiKey, base))`。
//! 签名在应用进程内完成，APIKey 不经过宿主。时间只取秒级整数，不做历法格式化。

use base64::Engine as _;
use hmac::{Hmac, Mac};
use md5::{Digest, Md5};
use sha1::Sha1;

use crate::error::{Result, SpeechError};

use super::limits::{RTASR_CLOCK_MAX_MS, RTASR_CLOCK_MIN_MS};

/// md5 摘要，32 位小写 hex（签名链第一步：`base = md5hex(appid + ts)`）
pub fn md5_hex_lower(input: &str) -> String {
    const HEX: [char; 16] = [
        '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f',
    ];
    let digest = Md5::digest(input.as_bytes());
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push(HEX[usize::from(byte >> 4)]);
        out.push(HEX[usize::from(byte & 0x0f)]);
    }
    out
}

/// 签名链第二步：`signa = base64(HmacSHA1(apiKey, base))`
pub fn signa(api_key: &str, base: &str) -> String {
    let mut mac =
        Hmac::<Sha1>::new_from_slice(api_key.as_bytes()).expect("HMAC accepts keys of any length");
    mac.update(base.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes())
}

/// epoch 毫秒 → 秒级 ts；0 或超出可信区间即显性失败
pub fn utc_ts_from_ms(now_ms: u64) -> Result<i64> {
    if now_ms == 0 || !(RTASR_CLOCK_MIN_MS..RTASR_CLOCK_MAX_MS).contains(&now_ms) {
        return Err(SpeechError::ProviderNotConfigured(
            "clock unavailable".to_string(),
        ));
    }
    let secs = i64::try_from(now_ms / 1_000).unwrap_or(i64::MAX);
    Ok(secs)
}

/// 设置语种（`auto` / `zh` / `en`）→ 握手 query 可选参数表
///
/// RTASR 只有中英混合单引擎，三种设置值统一映射 `lang=cn`、`punc=1`。
pub fn map_handshake_params(language: &str) -> Result<Vec<(&'static str, &'static str)>> {
    match language.trim().to_ascii_lowercase().as_str() {
        "auto" | "zh" | "en" => Ok(vec![("lang", "cn"), ("punc", "1")]),
        other => Err(SpeechError::InvalidSettings(format!(
            "xfyun language must be auto, zh or en, got {other:?}"
        ))),
    }
}

/// RFC 3986 最严编码：仅保留字母、数字与 `-._~`
pub fn percent_encode_query_value(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(char::from(byte));
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// 从端点解析出 `(host, path)`；端点必须是 `ws://` 或 `wss://` 且路径非空
pub fn endpoint_host_and_path(endpoint: &str) -> Result<(String, String)> {
    let endpoint = endpoint.trim();
    let rest = endpoint
        .strip_prefix("wss://")
        .or_else(|| endpoint.strip_prefix("ws://"))
        .ok_or_else(|| {
            SpeechError::InvalidSettings("xfyun endpoint must use ws:// or wss://".to_string())
        })?;
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = &rest[..authority_end];
    if host.is_empty() || host.contains('@') {
        return Err(SpeechError::InvalidSettings(
            "xfyun endpoint host is invalid".to_string(),
        ));
    }
    let tail = &rest[authority_end..];
    let path_end = tail.find(['?', '#']).unwrap_or(tail.len());
    let path = &tail[..path_end];
    if path.is_empty() || !path.starts_with('/') {
        return Err(SpeechError::InvalidSettings(
            "xfyun endpoint path must not be empty".to_string(),
        ));
    }
    Ok((host.to_string(), path.to_string()))
}

/// 拼接带签名的连接 URL；query 恰为 `appid` / `ts` / `signa` 与语种参数
///
/// 端点已有 query 中的保留键（`appid` / `ts` / `signa` / `lang` / `punc`）或
/// `params` 想覆盖必发键时拒绝，防止握手参数被静默改写。
pub fn build_connect_url(
    endpoint: &str,
    app_id: &str,
    ts_secs: i64,
    signa: &str,
    params: &[(&str, &str)],
) -> Result<String> {
    const RESERVED: [&str; 5] = ["appid", "ts", "signa", "lang", "punc"];
    let (host, path) = endpoint_host_and_path(endpoint)?;
    let endpoint = endpoint.trim();
    let scheme = if endpoint.starts_with("wss://") {
        "wss"
    } else if endpoint.starts_with("ws://") {
        "ws"
    } else {
        return Err(SpeechError::InvalidSettings(
            "xfyun endpoint must use ws:// or wss://".to_string(),
        ));
    };
    let rest = &endpoint[scheme.len() + 3..];
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let tail = &rest[authority_end..];
    let path_end = tail.find(['?', '#']).unwrap_or(tail.len());
    let existing_query = tail[path_end..].trim_start_matches('?');
    if !existing_query.is_empty() {
        for pair in existing_query.split('&') {
            let key = pair.split('=').next().unwrap_or_default();
            if RESERVED.contains(&key) {
                return Err(SpeechError::InvalidSettings(format!(
                    "xfyun endpoint already contains reserved query key: {key}"
                )));
            }
        }
    }
    for (key, _) in params {
        if matches!(*key, "appid" | "ts" | "signa") {
            return Err(SpeechError::InvalidSettings(format!(
                "xfyun handshake params must not override reserved query key: {key}"
            )));
        }
    }
    let ts = ts_secs.to_string();
    let mut pairs: Vec<(&str, &str)> =
        vec![("appid", app_id), ("ts", ts.as_str()), ("signa", signa)];
    pairs.extend(params.iter().copied());
    let separator = if existing_query.is_empty() { '?' } else { '&' };
    let query = pairs
        .iter()
        .map(|(key, value)| format!("{key}={}", percent_encode_query_value(value)))
        .collect::<Vec<_>>()
        .join("&");
    Ok(format!("{scheme}://{host}{path}{separator}{query}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5_matches_rfc1321_vectors() {
        assert_eq!(md5_hex_lower(""), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(md5_hex_lower("abc"), "900150983cd24fb0d6963f7d28e17f72");
    }

    #[test]
    fn md5_output_is_always_32_lowercase_hex() {
        for input in ["", "a", "appid123", "中文输入"] {
            let out = md5_hex_lower(input);
            assert_eq!(out.len(), 32, "input {input:?}");
            assert!(
                out.chars()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()),
                "input {input:?} output {out}"
            );
        }
    }

    #[test]
    fn signa_matches_rfc2202_hmac_sha1_vector() {
        assert_eq!(
            signa("Jefe", "what do ya want for nothing?"),
            "7/zfauXrL6LSdBbV8YTfnCWafHk="
        );
    }

    #[test]
    fn signature_chain_matches_official_recipe() {
        let base = md5_hex_lower("appid1231700000000");
        assert_eq!(base, "1173091370a7ce7757e6f485401a008b");
        let signature = signa("apiKey0123456789abcdef0123456789ab", &base);
        assert_eq!(signature, "DtwNmFbqkaOVJdAcyo0tkbbglik=");
    }

    #[test]
    fn utc_ts_divides_millis_by_thousand() {
        assert_eq!(utc_ts_from_ms(1_700_000_000_000).unwrap(), 1_700_000_000);
        assert_eq!(utc_ts_from_ms(1_700_000_000_999).unwrap(), 1_700_000_000);
    }

    #[test]
    fn utc_ts_rejects_untrusted_clock() {
        assert_eq!(
            utc_ts_from_ms(0).unwrap_err().kind(),
            "provider-not-configured"
        );
        assert!(utc_ts_from_ms(RTASR_CLOCK_MIN_MS - 1).is_err());
        assert!(utc_ts_from_ms(RTASR_CLOCK_MAX_MS).is_err());
        assert!(utc_ts_from_ms(RTASR_CLOCK_MIN_MS).is_ok());
        assert!(utc_ts_from_ms(RTASR_CLOCK_MAX_MS - 1).is_ok());
    }

    #[test]
    fn handshake_params_are_fixed_for_all_languages() {
        let expected = vec![("lang", "cn"), ("punc", "1")];
        assert_eq!(map_handshake_params("auto").unwrap(), expected);
        assert_eq!(map_handshake_params("zh").unwrap(), expected);
        assert_eq!(map_handshake_params("en").unwrap(), expected);
        assert_eq!(
            map_handshake_params("fr").unwrap_err().kind(),
            "invalid-settings"
        );
    }

    #[test]
    fn percent_encoding_keeps_only_unreserved_characters() {
        assert_eq!(
            percent_encode_query_value("a b+c/d=e&f"),
            "a%20b%2Bc%2Fd%3De%26f"
        );
        assert_eq!(percent_encode_query_value("abc-._~123"), "abc-._~123");
    }

    #[test]
    fn endpoint_parts_require_ws_scheme_and_path() {
        assert_eq!(
            endpoint_host_and_path("wss://rtasr.xfyun.cn/v1/ws").unwrap(),
            ("rtasr.xfyun.cn".to_string(), "/v1/ws".to_string())
        );
        assert_eq!(
            endpoint_host_and_path("ws://rtasr.xfyun.cn/v1/ws").unwrap(),
            ("rtasr.xfyun.cn".to_string(), "/v1/ws".to_string())
        );
        assert!(endpoint_host_and_path("http://rtasr.xfyun.cn/v1/ws").is_err());
        assert!(endpoint_host_and_path("wss://rtasr.xfyun.cn").is_err());
        assert!(endpoint_host_and_path("wss://user:pass@host/v1/ws").is_err());
    }

    #[test]
    fn connect_url_carries_exactly_five_query_keys() {
        let params = map_handshake_params("zh").unwrap();
        let url = build_connect_url(
            "wss://rtasr.xfyun.cn/v1/ws",
            "appid123",
            1_700_000_000,
            "DtwNmFbqkaOVJdAcyo0tkbbglik=",
            &params,
        )
        .unwrap();
        assert!(
            url.starts_with("wss://rtasr.xfyun.cn/v1/ws?appid=appid123&ts=1700000000&signa="),
            "{url}"
        );
        assert!(url.ends_with("&lang=cn&punc=1"), "{url}");
        assert_eq!(url.matches('&').count(), 4, "{url}");
    }

    #[test]
    fn connect_url_encodes_signa_strictly() {
        let url = build_connect_url(
            "wss://rtasr.xfyun.cn/v1/ws",
            "appid123",
            1_700_000_000,
            "DtwNmFbqkaOVJdAcyo0tkbbglik=",
            &[],
        )
        .unwrap();
        assert!(
            url.contains("signa=DtwNmFbqkaOVJdAcyo0tkbbglik%3D"),
            "{url}"
        );
    }

    #[test]
    fn connect_url_rejects_non_wss_and_reserved_keys() {
        let err = build_connect_url("http://rtasr.xfyun.cn/v1/ws", "a", 1, "s", &[]).unwrap_err();
        assert_eq!(err.kind(), "invalid-settings");
        let err =
            build_connect_url("wss://rtasr.xfyun.cn/v1/ws?lang=cn", "a", 1, "s", &[]).unwrap_err();
        assert_eq!(err.kind(), "invalid-settings");
        let err = build_connect_url("wss://rtasr.xfyun.cn/v1/ws", "a", 1, "s", &[("ts", "9")])
            .unwrap_err();
        assert_eq!(err.kind(), "invalid-settings");
        assert!(build_connect_url("wss://rtasr.xfyun.cn/v1/ws?foo=bar", "a", 1, "s", &[],).is_ok());
    }
}
