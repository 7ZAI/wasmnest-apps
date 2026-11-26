//! 不可用通道的显性判定
//!
//! 移动端没有宿主音频采集与本地推理能力，WebSocket 也拒绝 `wss://`。
//! 这些能力缺失必须在发起任何出站前被点名，不能静默改走远端。

use crate::error::SpeechError;
use crate::settings::Mode;

use super::request::ChannelRequest;

/// 判定请求是否命中移动端不可用通道
///
/// 返回的错误同时表达"未发起出站"：调用方据此直接拒绝，不做改道与重试。
pub fn check_unavailable(
    channel: ChannelRequest,
    mode: Option<Mode>,
    provider: &str,
) -> Option<SpeechError> {
    match channel {
        ChannelRequest::Local => {
            return Some(SpeechError::LocalUnavailableOnMobile(
                "mobile has no local speech recognition (no host-audio / host-stt); the request was not sent"
                    .to_string(),
            ))
        }
        ChannelRequest::Auto => {
            return Some(SpeechError::LocalUnavailableOnMobile(
                "automatic channel selection is unavailable on mobile because local speech recognition does not exist; the request was not sent"
                    .to_string(),
            ))
        }
        ChannelRequest::Remote | ChannelRequest::Unspecified => {}
    }
    match mode {
        Some(Mode::LocalOnly) => {
            return Some(SpeechError::LocalUnavailableOnMobile(
                "mobile has no local speech recognition (no host-audio / host-stt); the request was not sent"
                    .to_string(),
            ))
        }
        Some(Mode::Auto) => {
            return Some(SpeechError::LocalUnavailableOnMobile(
                "automatic channel selection is unavailable on mobile because local speech recognition does not exist; the request was not sent"
                    .to_string(),
            ))
        }
        Some(Mode::RemoteOnly) | None => {}
    }
    let provider = provider.trim().to_ascii_lowercase();
    if provider == "xfyun-rtasr" || provider == "xfyun-iat" || provider.starts_with("xfyun") {
        return Some(SpeechError::ProviderUnsupportedOnMobile(
            "mobile websocket transport supports ws:// only; wss:// providers are unsupported and the request was not sent"
                .to_string(),
        ));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_local_is_rejected_without_outbound() {
        let err = check_unavailable(ChannelRequest::Local, None, "openai-compatible").unwrap();
        assert_eq!(err.kind(), "local-unavailable-on-mobile");
        assert!(err.to_string().contains("host-audio"));
        assert!(err.to_string().contains("not sent"));
    }

    #[test]
    fn local_only_mode_is_rejected() {
        let err = check_unavailable(
            ChannelRequest::Unspecified,
            Some(Mode::LocalOnly),
            "openai-compatible",
        )
        .unwrap();
        assert_eq!(err.kind(), "local-unavailable-on-mobile");
    }

    #[test]
    fn auto_channel_and_auto_mode_are_rejected() {
        for err in [
            check_unavailable(ChannelRequest::Auto, None, "openai-compatible"),
            check_unavailable(
                ChannelRequest::Unspecified,
                Some(Mode::Auto),
                "openai-compatible",
            ),
        ] {
            let err = err.expect("auto 必须显性拒绝");
            assert_eq!(err.kind(), "local-unavailable-on-mobile");
            assert!(err.to_string().contains("automatic channel selection"));
        }
    }

    #[test]
    fn wss_providers_are_rejected() {
        for provider in ["xfyun-rtasr", "xfyun-iat", "xfyun"] {
            let err = check_unavailable(ChannelRequest::Remote, None, provider)
                .unwrap_or_else(|| panic!("{provider} 必须被拒绝"));
            assert_eq!(err.kind(), "provider-unsupported-on-mobile");
            assert!(err.to_string().contains("wss://"));
        }
    }

    #[test]
    fn remote_only_with_remote_provider_is_allowed() {
        assert!(check_unavailable(
            ChannelRequest::Remote,
            Some(Mode::RemoteOnly),
            "openai-compatible"
        )
        .is_none());
        assert!(
            check_unavailable(ChannelRequest::Unspecified, None, "openai-compatible").is_none()
        );
    }

    #[test]
    fn local_kind_differs_from_not_configured() {
        let local = SpeechError::LocalUnavailableOnMobile("x".to_string());
        let not_configured = SpeechError::ProviderNotConfigured("x".to_string());
        assert_ne!(local.kind(), not_configured.kind());
    }
}
