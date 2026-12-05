//! 会话域命令 id。
//!
//! 编排定时回调虽沿用 `session` 前缀，语义域属于编排，常量定义在
//! [`super::orchestration`]。

pub(crate) const SESSION_STATUS: &str = "session.status";
pub(crate) const SESSION_TRUST_LIST: &str = "session.trust.list";
pub(crate) const SESSION_TRUST_REVOKE: &str = "session.trust.revoke";
pub(crate) const SESSION_CONSENT_DECIDE: &str = "session.consent.decide";
pub(crate) const SESSION_CONFIG_LIST: &str = "session.config.list";
pub(crate) const SESSION_CONFIG_UPSERT: &str = "session.config.upsert";
pub(crate) const SESSION_CONFIG_DELETE: &str = "session.config.delete";
pub(crate) const SESSION_CREATE: &str = "session.create";
pub(crate) const SESSION_CLOSE: &str = "session.close";
pub(crate) const SESSION_LIST: &str = "session.list";
pub(crate) const SESSION_GET: &str = "session.get";
pub(crate) const SESSION_INPUT: &str = "session.input";
pub(crate) const SESSION_ENVIRONMENT_WSL_DISTROS: &str = "session.environment.wsl-distros";
pub(crate) const SESSION_ACTION_RESTART: &str = "session.action.restart";
pub(crate) const SESSION_ACTION_REMOVE: &str = "session.action.remove";
pub(crate) const SESSION_ACTION_RENAME: &str = "session.action.rename";
pub(crate) const SESSION_ACTION_RESIZE: &str = "session.action.resize";
pub(crate) const SESSION_OUTPUT_PULL: &str = "session.output.pull";
pub(crate) const SESSION_OUTPUT_ACK: &str = "session.output.ack";
pub(crate) const SESSION_OUTPUT_WATERMARKS: &str = "session.output.watermarks";
pub(crate) const SESSION_ANNOTATE: &str = "session.annotate";
pub(crate) const SESSION_VOICE_PROBE: &str = "session.voice.probe";
pub(crate) const SESSION_VOICE_START: &str = "session.voice.start";
pub(crate) const SESSION_VOICE_STOP: &str = "session.voice.stop";
pub(crate) const SESSION_VOICE_CANCEL: &str = "session.voice.cancel";
pub(crate) const SESSION_VOICE_STATUS: &str = "session.voice.status";
pub(crate) const SESSION_VOICE_PREVIEW: &str = "session.voice.preview";
pub(crate) const SESSION_VOICE_RETRY: &str = "session.voice.retry";
pub(crate) const SESSION_DEVICES_CONNECT_LIST: &str = "session.devices.connect-list";
pub(crate) const SESSION_DEVICES_PAIRED_LIST: &str = "session.devices.paired-list";
pub(crate) const SESSION_DEVICES_REVOKE: &str = "session.devices.revoke";
pub(crate) const SESSION_DEVICES_HISTORY_LIST: &str = "session.devices.history-list";
pub(crate) const SESSION_DEVICES_HISTORY_CLEAR: &str = "session.devices.history-clear";
pub(crate) const SESSION_PAIRING_GENERATE: &str = "session.pairing.generate";
pub(crate) const SESSION_PAIRING_STATUS: &str = "session.pairing.status";
pub(crate) const SESSION_PAIRING_CLEAR: &str = "session.pairing.clear";
pub(crate) const SESSION_QR_GENERATE: &str = "session.qr.generate";
pub(crate) const SESSION_QR_INFO: &str = "session.qr.info";
pub(crate) const SESSION_QR_CLEAR: &str = "session.qr.clear";
pub(crate) const SESSION_TUNNEL_PREPARE: &str = "session.tunnel.prepare";
pub(crate) const SESSION_TUNNEL_STATUS: &str = "session.tunnel.status";
pub(crate) const SESSION_TUNNEL_UNEXPOSE: &str = "session.tunnel.unexpose";
pub(crate) const SESSION_NETWORK_INFO: &str = "session.network.info";
pub(crate) const SESSION_SETTINGS_TTL_GET: &str = "session.settings.ttl.get";
pub(crate) const SESSION_SETTINGS_TTL_SET: &str = "session.settings.ttl.set";
pub(crate) const SESSION_AUTH_ROTATE_KEY: &str = "session.auth.rotate-key";
pub(crate) const SESSION_AUTH_CENTER_STATUS: &str = "session.auth.center-status";
pub(crate) const SESSION_RELAY_CONFIG: &str = "session.relay.config";
pub(crate) const SESSION_RELAY_MIGRATION: &str = "session.relay.migration";

/// WS 会话控制帧的内部转发入口。
pub(crate) const SESSION_WS_CONTROL: &str = "session.ws.control";
