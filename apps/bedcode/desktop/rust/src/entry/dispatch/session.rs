//! 会话域命令分派（含内部 WS 控制帧入口）。
//!
//! 臂体只做路由与编排，业务实现在各自域模块。

use crate::contract::{session_get_view, session_input_write};
use crate::plugin::aux::auth_center_status_via_auth_center;
use crate::{
    actions, auth_center_client, config, consent, device_face, devices, environment, launch,
    output, relay_center, session, tunnel, ws_control,
};
pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let aux = name.starts_with("session.devices.")
        || name.starts_with("session.pairing.")
        || name.starts_with("session.qr.")
        || name.starts_with("session.tunnel.")
        || name.starts_with("session.relay.")
        || name.starts_with("session.settings.")
        || name.starts_with("session.auth.")
        || name == crate::command_surface::session::SESSION_NETWORK_INFO;
    if aux {
        dispatch_aux(name, args)
    } else {
        dispatch_core(name, args)
    }
}

fn dispatch_core(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match name {
        crate::command_surface::session::SESSION_TRUST_LIST => {
            auth_center_client::trust_list().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_TRUST_REVOKE => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("id required"))?;
            auth_center_client::trust_revoke(id).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_CONSENT_DECIDE => {
            let request: consent::model::ConsentRequest = serde_json::from_value(args)
                .map_err(|e| anyhow::anyhow!("invalid consent request: {}", e))?;
            let decision =
                auth_center_client::consent_decide(request).map_err(anyhow::Error::msg)?;
            serde_json::to_value(decision).map_err(|e| anyhow::anyhow!("decision serialize: {}", e))
        }
        crate::command_surface::session::SESSION_CONFIG_LIST => {
            config::list_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_CONFIG_UPSERT => {
            config::upsert_via_host(args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_CONFIG_DELETE => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("id required"))?;
            config::delete_via_host(id)
                .map(|removed| serde_json::json!({ "removed": removed }))
                .map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_CREATE => {
            launch::create_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_CLOSE => {
            actions::close_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_ENVIRONMENT_WSL_DISTROS => {
            environment::wsl_distros_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_ACTION_RESTART => {
            actions::restart_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_ACTION_REMOVE => {
            actions::remove_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_ACTION_RENAME => {
            actions::rename_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_ACTION_RESIZE => {
            actions::resize_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_LIST => {
            // `scope: "session"`：终端会话面只列无项目归属的会话。项目运行
            // （带 `project_id` 的行）仍照常落库，只是不从这条读面透出——用户
            // 2026-11-06 裁定两套入口不互相透出。互调 api `session-list` 不带
            // 该入参，关窗守卫与 hub 安装判据仍看全量。
            session::list_views_via_host(&serde_json::json!({ "scope": "session" }))
                .map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_GET => Ok(session_get_view(&args)
            .map_err(anyhow::Error::msg)?
            .unwrap_or(serde_json::Value::Null)),
        crate::command_surface::session::SESSION_INPUT => {
            session_input_write(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_WS_CONTROL => {
            ws_control::handle_command(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_OUTPUT_PULL => {
            output::pull_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_OUTPUT_ACK => {
            output::ack_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_OUTPUT_WATERMARKS => {
            output::watermarks_via_host(&args).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_ANNOTATE => {
            let session_id = args
                .get("sessionId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("sessionId required"))?;
            let key = args
                .get("key")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("key required"))?;
            let value = args.get("value").and_then(|v| v.as_str()).unwrap_or("");
            devices::annotate_via_host(session_id, key, value).map_err(anyhow::Error::msg)?;
            Ok(serde_json::json!({ "ok": true }))
        }
        crate::command_surface::session::SESSION_VOICE_PROBE => Ok(crate::voice::probe()),
        crate::command_surface::session::SESSION_VOICE_START => {
            Ok(crate::voice::capture_start(&args))
        }
        crate::command_surface::session::SESSION_VOICE_STOP => Ok(crate::voice::capture_stop()),
        crate::command_surface::session::SESSION_VOICE_CANCEL => Ok(crate::voice::capture_cancel()),
        crate::command_surface::session::SESSION_VOICE_STATUS => Ok(crate::voice::status()),
        crate::command_surface::session::SESSION_VOICE_PREVIEW => Ok(crate::voice::preview()),
        crate::command_surface::session::SESSION_VOICE_RETRY => Ok(crate::voice::retry()),
        other => Err(anyhow::anyhow!("Unknown command: {other}")),
    }
}

fn dispatch_aux(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match name {
        crate::command_surface::session::SESSION_DEVICES_CONNECT_LIST => {
            devices::connect_list_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_PAIRING_GENERATE => {
            device_face::pairing_generate_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_PAIRING_STATUS => {
            device_face::pairing_status_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_PAIRING_CLEAR => {
            device_face::pairing_clear_via_host().map_err(anyhow::Error::msg)?;
            Ok(serde_json::json!({ "cleared": true }))
        }
        crate::command_surface::session::SESSION_QR_GENERATE => {
            let host = args.get("host").and_then(|v| v.as_str());
            device_face::qr_generate_via_host(host).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_QR_INFO => {
            let host = args.get("host").and_then(|v| v.as_str());
            device_face::qr_info_via_host(host).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_QR_CLEAR => {
            device_face::qr_clear_via_host().map_err(anyhow::Error::msg)?;
            Ok(serde_json::json!({ "cleared": true }))
        }
        crate::command_surface::session::SESSION_TUNNEL_PREPARE => {
            let port = device_face::network_port_via_host().map_err(anyhow::Error::msg)?;
            // T18：地址由前端显式传入（它从 `session.relay.config` 取中心值）；
            // 未传时后端取中心（缓存兜底），两者都拿不到则按「仅 LAN」继续并
            // 把原因带回（LAN 入口不因中心故障失效，但界面必须能看见）。
            let (mut relay_addrs, mut relay_error) = match args.get("relayAddrs") {
                Some(value) => {
                    let list = value
                        .as_array()
                        .ok_or_else(|| anyhow::anyhow!("relayAddrs must be an array"))?;
                    let mut addrs = Vec::with_capacity(list.len());
                    for item in list {
                        addrs.push(
                            item.as_str()
                                .ok_or_else(|| anyhow::anyhow!("relayAddrs must contain strings"))?
                                .to_string(),
                        );
                    }
                    (
                        // 空数组 = 前端已确认「仅 LAN」（中心未配置 / 用户关掉外网）
                        tunnel::normalize_explicit_relay_addrs(&addrs)
                            .map_err(anyhow::Error::msg)?,
                        None,
                    )
                }
                None => match relay_center::resolve_relay_addrs_via_host() {
                    Ok(resolved) => (resolved.addrs, resolved.center_error),
                    Err(e) => (Vec::new(), Some(e)),
                },
            };
            // T18：业务 WAN 注册表逐应用裁决（默认 true；显式 false = 仅 LAN）。
            // `allowWan` 可显式传入（前端已从同一份中心回执取到）：显式值不再重复
            // 读中心，避免中心挂起时页面连续等两次 5s；未传时保持后端自行裁决。
            let (allow_wan, wan_error) = match args.get("allowWan") {
                Some(value) => (
                    value
                        .as_bool()
                        .ok_or_else(|| anyhow::anyhow!("allowWan must be a boolean"))?,
                    None,
                ),
                None => relay_center::allow_wan_via_host(),
            };
            if let Some(reason) = wan_error {
                relay_error = Some(match relay_error {
                    Some(existing) => format!("{existing}; {reason}"),
                    None => reason,
                });
            }
            if !allow_wan {
                relay_addrs.clear();
            }
            let mut view =
                tunnel::prepare_via_host(port, &relay_addrs).map_err(anyhow::Error::msg)?;
            if let Some(reason) = relay_error {
                view["relayError"] = serde_json::Value::String(reason);
            }
            if !allow_wan {
                view["wanDisabledByPolicy"] = serde_json::Value::Bool(true);
            }
            Ok(view)
        }
        crate::command_surface::session::SESSION_RELAY_CONFIG => {
            relay_center::relay_config_view_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_RELAY_MIGRATION => {
            relay_center::migration_status_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_TUNNEL_STATUS => {
            tunnel::status_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_TUNNEL_UNEXPOSE => {
            let removed = tunnel::unexpose_via_host().map_err(anyhow::Error::msg)?;
            Ok(serde_json::json!({ "removed": removed }))
        }
        crate::command_surface::session::SESSION_NETWORK_INFO => {
            device_face::network_info_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_DEVICES_PAIRED_LIST => {
            device_face::paired_list_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_DEVICES_REVOKE => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("id required"))?;
            auth_center_client::trust_revoke(id).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_DEVICES_HISTORY_LIST => {
            let device_id = args
                .get("deviceId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("deviceId required"))?;
            device_face::history_list_via_host(device_id).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_DEVICES_HISTORY_CLEAR => {
            let device_id = args
                .get("deviceId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("deviceId required"))?;
            device_face::history_clear_via_host(device_id).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_SETTINGS_TTL_GET => {
            device_face::ttl_get_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_SETTINGS_TTL_SET => {
            let key = args
                .get("key")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("key required"))?;
            let value = args
                .get("value")
                .and_then(|v| v.as_u64())
                .ok_or_else(|| anyhow::anyhow!("value required"))?;
            device_face::ttl_set_via_host(key, value).map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_AUTH_ROTATE_KEY => {
            auth_center_client::keys_rotate().map_err(anyhow::Error::msg)
        }
        crate::command_surface::session::SESSION_AUTH_CENTER_STATUS => {
            auth_center_status_via_auth_center()
        }
        other => Err(anyhow::anyhow!("Unknown command: {other}")),
    }
}
