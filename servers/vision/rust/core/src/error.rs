//! 服务错误分类：稳定 kind + 可读消息
//!
//! `kind` 进入前端 i18n key 与互调错误串；消息面向排障，不回显图片内容与凭据。

/// 服务结果
pub type Result<T> = std::result::Result<T, VisionError>;

/// 服务错误
#[derive(Debug, Clone, thiserror::Error)]
pub enum VisionError {
    /// 图片过大
    #[error("image too large: {bytes} bytes exceeds limit {limit}")]
    ImageTooLarge {
        /// 实际字节
        bytes: usize,
        /// 上限
        limit: usize,
    },
    /// 图片格式不合法
    #[error("invalid image: {0}")]
    ImageInvalid(String),
    /// 没有可用通道
    #[error("no channel available: {0}")]
    NoChannel(String),
    /// 设置非法
    #[error("invalid settings: {0}")]
    InvalidSettings(String),
    /// 供应商未配置（端点 / Key / 模型缺项）
    #[error("provider not configured: {0}")]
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
    /// 外网访问被宿主授权拒绝
    #[error("egress denied: {0}")]
    EgressDenied(String),
    /// 选图原语不可用（宿主未装配选择器 / 缺权限 / 用户拒绝授权）
    #[error("image picker unavailable: {0}")]
    PickUnavailable(String),
    /// 已选中的图片无法读取（宿主文件读取失败）
    #[error("image read failed: {0}")]
    ImageReadFailed(String),
    /// 内部错误
    #[error("internal error: {0}")]
    Internal(String),
}

impl VisionError {
    /// 稳定分类（前端 i18n / 互调错误串）
    pub fn kind(&self) -> &'static str {
        match self {
            Self::ImageTooLarge { .. } => "image-too-large",
            Self::ImageInvalid(_) => "image-invalid",
            Self::NoChannel(_) => "no-channel",
            Self::InvalidSettings(_) => "invalid-settings",
            Self::ProviderNotConfigured(_) => "provider-not-configured",
            Self::AuthFailed(_) => "auth-failed",
            Self::RateLimited(_) => "rate-limited",
            Self::ProviderError(_) => "provider-error",
            Self::ProtocolMismatch(_) => "protocol-mismatch",
            Self::Network(_) => "network",
            Self::LocalUnavailableOnMobile(_) => "local-unavailable-on-mobile",
            Self::EgressDenied(_) => "egress-denied",
            Self::PickUnavailable(_) => "pick-unavailable",
            Self::ImageReadFailed(_) => "image-read-failed",
            Self::Internal(_) => "internal",
        }
    }
}

impl From<serde_json::Error> for VisionError {
    fn from(value: serde_json::Error) -> Self {
        Self::Internal(format!("json: {value}"))
    }
}

/// 剥掉消息里可能出现的密钥形态，避免错误串回显凭据。
///
/// 供应商错误有时会回显 `Authorization` 头或 `?key=` 查询参数；这里只做保守
/// 掩码（长度 >= 16 的 `Bearer` 串与常见 key 查询参数），不尝试还原原文。
pub fn redact_secrets_in_text(text: &str) -> String {
    let mut output = String::with_capacity(text.len());
    for token in text.split_whitespace() {
        if !output.is_empty() {
            output.push(' ');
        }
        let lower = token.to_ascii_lowercase();
        if lower.starts_with("bearer") && token.len() > 16 {
            output.push_str("Bearer ***");
            continue;
        }
        if (lower.starts_with("sk-") || lower.starts_with("api_key=") || lower.contains("apikey="))
            && token.len() > 12
        {
            output.push_str("***");
            continue;
        }
        output.push_str(token);
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_kinds_cover_every_variant() {
        let cases = [
            (
                VisionError::ImageTooLarge { bytes: 1, limit: 0 },
                "image-too-large",
            ),
            (VisionError::ImageInvalid(String::new()), "image-invalid"),
            (VisionError::NoChannel(String::new()), "no-channel"),
            (VisionError::InvalidSettings(String::new()), "invalid-settings"),
            (
                VisionError::ProviderNotConfigured(String::new()),
                "provider-not-configured",
            ),
            (VisionError::AuthFailed(String::new()), "auth-failed"),
            (VisionError::RateLimited(String::new()), "rate-limited"),
            (VisionError::ProviderError(String::new()), "provider-error"),
            (
                VisionError::ProtocolMismatch(String::new()),
                "protocol-mismatch",
            ),
            (VisionError::Network(String::new()), "network"),
            (
                VisionError::LocalUnavailableOnMobile(String::new()),
                "local-unavailable-on-mobile",
            ),
            (VisionError::EgressDenied(String::new()), "egress-denied"),
            (VisionError::Internal(String::new()), "internal"),
        ];
        for (error, kind) in cases {
            assert_eq!(error.kind(), kind);
        }
    }

    #[test]
    fn redaction_masks_bearer_and_sk_tokens() {
        let text = "request failed: Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz";
        let redacted = redact_secrets_in_text(text);
        assert!(!redacted.contains("abcdefghijklmnop"));
        assert!(redacted.contains("***"));
    }

    #[test]
    fn redaction_keeps_ordinary_words() {
        assert_eq!(
            redact_secrets_in_text("model qwen-vl-max is not available"),
            "model qwen-vl-max is not available"
        );
    }
}
