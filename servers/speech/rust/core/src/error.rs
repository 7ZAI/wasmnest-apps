//! 服务错误分类：稳定 kind + 可读消息
//!
//! `kind` 进入前端 i18n key 与互调错误串；消息面向排障，不回显音频内容。

/// 服务结果
pub type Result<T> = std::result::Result<T, SpeechError>;

/// 服务错误
#[derive(Debug, Clone, thiserror::Error)]
pub enum SpeechError {
    /// 音频过大
    #[error("audio too large: {bytes} bytes exceeds limit {limit}")]
    AudioTooLarge {
        /// 实际字节
        bytes: usize,
        /// 上限
        limit: usize,
    },
    /// 音频格式不合法
    #[error("invalid audio: {0}")]
    AudioInvalid(String),
    /// 本地通道不支持的容器（桌面本机识别已退役；保留分类用于历史记录与移动端映射）
    #[error("local channel does not support this audio: {0}")]
    AudioUnsupportedLocal(String),
    /// 没有可用通道
    #[error("no channel available: {0}")]
    NoChannel(String),
    /// 设置非法
    #[error("invalid settings: {0}")]
    InvalidSettings(String),
    /// 远端供应商未配置（端点 / Key / 模型缺项）
    #[error("remote provider not configured: {0}")]
    ProviderNotConfigured(String),
    /// 鉴权失败
    #[error("provider auth failed: {0}")]
    AuthFailed(String),
    /// 限流
    #[error("provider rate limited: {0}")]
    RateLimited(String),
    /// 供应商内部错误
    #[error("provider error: {0}")]
    ProviderError(String),
    /// 响应协议不兼容
    #[error("provider protocol mismatch: {0}")]
    ProtocolMismatch(String),
    /// 网络失败
    #[error("network error: {0}")]
    Network(String),
    /// 移动端不存在本地识别能力
    #[error("local recognition unavailable on mobile: {0}")]
    LocalUnavailableOnMobile(String),
    /// 移动端不支持该供应商（如依赖 wss 的实时转写）
    #[error("provider unsupported on mobile: {0}")]
    ProviderUnsupportedOnMobile(String),
    /// 外网访问被宿主授权拒绝
    #[error("egress denied: {0}")]
    EgressDenied(String),
    /// 签名所需的系统时间不可信
    #[error("clock unavailable: {0}")]
    ClockUnavailable(String),
    /// 内部错误
    #[error("internal error: {0}")]
    Internal(String),
}

impl SpeechError {
    /// 稳定分类（前端 i18n / 互调错误串）
    pub fn kind(&self) -> &'static str {
        match self {
            Self::AudioTooLarge { .. } => "audio-too-large",
            Self::AudioInvalid(_) => "audio-invalid",
            Self::AudioUnsupportedLocal(_) => "audio-unsupported-local",
            Self::NoChannel(_) => "no-channel",
            Self::InvalidSettings(_) => "invalid-settings",
            Self::ProviderNotConfigured(_) => "provider-not-configured",
            Self::AuthFailed(_) => "auth-failed",
            Self::RateLimited(_) => "rate-limited",
            Self::ProviderError(_) => "provider-error",
            Self::ProtocolMismatch(_) => "protocol-mismatch",
            Self::Network(_) => "network",
            Self::LocalUnavailableOnMobile(_) => "local-unavailable-on-mobile",
            Self::ProviderUnsupportedOnMobile(_) => "provider-unsupported-on-mobile",
            Self::EgressDenied(_) => "egress-denied",
            Self::ClockUnavailable(_) => "clock-unavailable",
            Self::Internal(_) => "internal",
        }
    }
}

impl From<serde_json::Error> for SpeechError {
    fn from(value: serde_json::Error) -> Self {
        Self::Internal(format!("json: {value}"))
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_kinds_cover_every_variant() {
        let cases = [
            (
                SpeechError::AudioTooLarge { bytes: 1, limit: 0 },
                "audio-too-large",
            ),
            (SpeechError::AudioInvalid(String::new()), "audio-invalid"),
            (
                SpeechError::AudioUnsupportedLocal(String::new()),
                "audio-unsupported-local",
            ),
            (SpeechError::NoChannel(String::new()), "no-channel"),
            (
                SpeechError::InvalidSettings(String::new()),
                "invalid-settings",
            ),
            (
                SpeechError::ProviderNotConfigured(String::new()),
                "provider-not-configured",
            ),
            (SpeechError::AuthFailed(String::new()), "auth-failed"),
            (SpeechError::RateLimited(String::new()), "rate-limited"),
            (SpeechError::ProviderError(String::new()), "provider-error"),
            (
                SpeechError::ProtocolMismatch(String::new()),
                "protocol-mismatch",
            ),
            (SpeechError::Network(String::new()), "network"),
            (
                SpeechError::LocalUnavailableOnMobile(String::new()),
                "local-unavailable-on-mobile",
            ),
            (
                SpeechError::ProviderUnsupportedOnMobile(String::new()),
                "provider-unsupported-on-mobile",
            ),
            (SpeechError::EgressDenied(String::new()), "egress-denied"),
            (
                SpeechError::ClockUnavailable(String::new()),
                "clock-unavailable",
            ),
            (SpeechError::Internal(String::new()), "internal"),
        ];
        for (error, expected) in cases {
            assert_eq!(error.kind(), expected);
        }
    }
}
