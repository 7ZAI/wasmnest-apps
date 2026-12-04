//! 移动端专用判据
//!
//! 移动宿主没有本地视觉服务，也没有宿主内推理：请求本地通道必须显性拒绝，
//! 不能静默改道到远端（那会把图片在用户不知情时上传）。

use crate::error::{Result, VisionError};
use crate::settings::Mode;

/// 校验移动端请求的通道偏好。
///
/// - `local-only` → `local-unavailable-on-mobile`
/// - `auto` / `remote-only` / 未指定 → 走远端（移动端只有远端）
pub fn ensure_mobile_channel(mode: Option<Mode>) -> Result<()> {
    match mode {
        Some(Mode::LocalOnly) => Err(VisionError::LocalUnavailableOnMobile(
            "mobile has no local vision service; use a remote provider".to_string(),
        )),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_only_is_rejected() {
        assert_eq!(
            ensure_mobile_channel(Some(Mode::LocalOnly))
                .unwrap_err()
                .kind(),
            "local-unavailable-on-mobile"
        );
    }

    #[test]
    fn auto_and_remote_are_allowed() {
        assert!(ensure_mobile_channel(Some(Mode::Auto)).is_ok());
        assert!(ensure_mobile_channel(Some(Mode::RemoteOnly)).is_ok());
        assert!(ensure_mobile_channel(None).is_ok());
    }
}
