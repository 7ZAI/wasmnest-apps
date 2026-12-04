//! 通道选择：`mode` 覆盖 + `auto` 的可用性预判
//!
//! 关键语义：**本地失败不回退云端**。`auto` 只在请求开始前选一次通道；选中本地后
//! 任何失败都原样上报——静默把图片上传到云端是隐私红线。

use crate::error::{Result, VisionError};
use crate::settings::{Mode, VisionSettings};

/// 实际执行通道
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Channel {
    /// 桌面本地服务（Ollama）
    Local,
    /// 国内供应商
    Remote,
}

impl Channel {
    /// 线协议字符串
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Remote => "remote",
        }
    }
}

/// 选择通道
///
/// - `local_available` = 本地启用且端点已配置；
/// - `remote_configured` = 远端启用、端点非空且凭据已写；
/// - `auto`：本地可用 → local；否则远端已配置 → remote；否则显性失败。
pub fn choose_channel(
    settings: &VisionSettings,
    mode_override: Option<Mode>,
    local_available: bool,
    remote_configured: bool,
) -> Result<Channel> {
    let mode = mode_override.unwrap_or(settings.mode);
    match mode {
        Mode::LocalOnly => Ok(Channel::Local),
        Mode::RemoteOnly => Ok(Channel::Remote),
        Mode::Auto => {
            if settings.local.enabled && local_available {
                Ok(Channel::Local)
            } else if settings.remote.enabled && remote_configured {
                Ok(Channel::Remote)
            } else {
                Err(VisionError::NoChannel(
                    "no vision channel is ready: enable a local service or configure a domestic provider"
                        .to_string(),
                ))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::VisionSettings;

    fn remote_ready() -> VisionSettings {
        let mut settings = VisionSettings::default();
        settings.remote.enabled = true;
        settings.remote.endpoint = "https://api.example.com/vision".to_string();
        settings
    }

    #[test]
    fn auto_prefers_local_when_ready() {
        let settings = remote_ready();
        assert_eq!(
            choose_channel(&settings, None, true, true).unwrap(),
            Channel::Local
        );
    }

    #[test]
    fn auto_uses_remote_when_local_not_ready() {
        let settings = remote_ready();
        assert_eq!(
            choose_channel(&settings, None, false, true).unwrap(),
            Channel::Remote
        );
    }

    #[test]
    fn auto_fails_when_nothing_is_ready() {
        let settings = VisionSettings::default();
        assert_eq!(
            choose_channel(&settings, None, false, false)
                .unwrap_err()
                .kind(),
            "no-channel"
        );
    }

    #[test]
    fn local_only_selects_local_even_when_unavailable() {
        // 本地不可用时仍选本地：失败在本地调用入口显性上报，绝不静默改走云端
        let settings = remote_ready();
        assert_eq!(
            choose_channel(&settings, Some(Mode::LocalOnly), false, true).unwrap(),
            Channel::Local
        );
    }

    #[test]
    fn remote_only_ignores_local_availability() {
        let settings = remote_ready();
        assert_eq!(
            choose_channel(&settings, Some(Mode::RemoteOnly), true, false).unwrap(),
            Channel::Remote
        );
    }
}
