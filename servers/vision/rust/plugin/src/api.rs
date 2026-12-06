//! 服务对外互调 API（`plugin.json.api`）+ 内部命令复用
//!
//! 互调与页面命令共用同一批内部函数，避免两套语义漂移；`#[plugin_api]` 在编译期
//! 比对 manifest 的 api 声明。

use serde_json::{json, Value};
use wasmnest_plugin_api::host::HostBus;
use wasmnest_plugin_api::plugin_api;

use wasmnest_vision_core::{
    choose_channel, parse_request, redact_secrets_in_text, CallTarget, Channel, Provider,
    RecordEntry, SettingsPatch, VisionError, VisionSettings,
};

use crate::jobs;
use crate::records;
use crate::remote;
use crate::settings as service_settings;
use crate::VisionPlugin;

fn err(error: VisionError) -> String {
    format!("{}: {}", error.kind(), redact_secrets_in_text(&error.to_string()))
}

/// 读取设置（凭据只回 has 标志）
pub fn settings_get() -> Result<Value, String> {
    let settings = service_settings::load()?;
    Ok(service_settings::view(&settings))
}

/// 合并设置补丁并写入（可选写入/清除凭据）
pub fn settings_set(patch: Value) -> Result<Value, String> {
    let patch: SettingsPatch =
        serde_json::from_value(patch).map_err(|error| format!("invalid-settings: {error}"))?;
    let base = service_settings::load()?;
    let next = patch.apply(&base).map_err(err)?;

    let local_key_name = service_settings::LOCAL_KEY;
    let old_remote_name = service_settings::remote_key_name(base.remote.provider);
    let new_remote_name = service_settings::remote_key_name(next.remote.provider);

    let local_snapshot = service_settings::key_snapshot(local_key_name)?;
    let old_remote_snapshot = service_settings::key_snapshot(&old_remote_name)?;
    let new_remote_snapshot = if new_remote_name == old_remote_name {
        old_remote_snapshot.clone()
    } else {
        service_settings::key_snapshot(&new_remote_name)?
    };

    let write = || -> Result<(), String> {
        service_settings::apply_key(local_key_name, patch.local_api_key())
            .map_err(|message| format!("auth-failed: {message}"))?;
        service_settings::apply_key(&new_remote_name, patch.api_key())
            .map_err(|message| format!("auth-failed: {message}"))?;
        service_settings::save(&next)
    };
    if let Err(error) = write() {
        let mut rollback_errors = Vec::new();
        for (name, snapshot) in [
            (local_key_name, &local_snapshot),
            (&new_remote_name, &new_remote_snapshot),
        ] {
            if let Err(rollback) = service_settings::apply_key(name, snapshot.as_deref()) {
                rollback_errors.push(format!("{name}: {rollback}"));
            }
        }
        if new_remote_name != old_remote_name {
            if let Err(rollback) =
                service_settings::apply_key(&old_remote_name, old_remote_snapshot.as_deref())
            {
                rollback_errors.push(format!("{old_remote_name}: {rollback}"));
            }
        }
        if rollback_errors.is_empty() {
            return Err(error);
        }
        return Err(format!("{error}; rollback failed: {}", rollback_errors.join("; ")));
    }
    Ok(service_settings::view(&next))
}

fn endpoint_valid(endpoint: &str) -> bool {
    let endpoint = endpoint.trim();
    endpoint.starts_with("http://") || endpoint.starts_with("https://")
}

fn local_ready(settings: &VisionSettings) -> bool {
    settings.local.enabled && endpoint_valid(settings.local.effective_endpoint())
}

fn remote_ready(settings: &VisionSettings) -> bool {
    settings.remote.enabled
        && endpoint_valid(settings.remote.effective_endpoint())
        && service_settings::has_remote_key(settings.remote.provider)
}

/// 通道可用性（不发真实请求，避免页面打开就触网）
pub fn channels_probe() -> Result<Value, String> {
    let settings = service_settings::load()?;
    let local_ok = local_ready(&settings);
    let remote_ok = remote_ready(&settings);
    let remote_readiness = if !settings.remote.enabled {
        "not-enabled"
    } else if !endpoint_valid(settings.remote.effective_endpoint()) {
        "not-configured"
    } else if !service_settings::has_remote_key(settings.remote.provider) {
        "missing-credentials"
    } else {
        "ready"
    };
    Ok(json!({
        "mode": settings.mode.as_str(),
        "channels": [
            {
                "channel": "local",
                "available": local_ok,
                "reason": if local_ok { Value::Null } else {
                    Value::String(if settings.local.enabled {
                        "local endpoint is invalid".to_string()
                    } else {
                        "local channel disabled".to_string()
                    })
                },
                "endpoint": settings.local.effective_endpoint(),
                "model": settings.local.effective_model(),
                "hasKey": service_settings::has_local_key(),
            },
            {
                "channel": "remote",
                "available": remote_ok,
                "reason": if remote_ok { Value::Null } else {
                    Value::String(remote_readiness.to_string())
                },
                "readiness": remote_readiness,
                "provider": settings.remote.provider.as_str(),
                "endpoint": settings.remote.effective_endpoint(),
                "model": settings.remote.effective_model(),
                "hasKey": service_settings::has_remote_key(settings.remote.provider),
            },
        ],
    }))
}

/// 记录列表
pub fn records_list(limit: Option<Value>) -> Vec<Value> {
    let limit = limit
        .and_then(|value| {
            value
                .as_u64()
                .or_else(|| value.get("limit").and_then(|inner| inner.as_u64()))
        })
        .unwrap_or(50)
        .min(records::max_records() as u64) as usize;
    records::list(limit)
}

/// 提交识别任务
pub fn submit(request: Value) -> Result<Value, String> {
    let input = parse_request(&request).map_err(err)?;
    let settings = service_settings::load()?;
    let channel = choose_channel(
        &settings,
        input.mode_override,
        local_ready(&settings),
        remote_ready(&settings),
    )
    .map_err(err)?;
    let image_bytes = input.image.decoded_len() as u64;
    let max_tokens = input.max_tokens.unwrap_or(settings.remote.max_tokens);
    let (channel_label, provider, model, api_key) = match channel {
        Channel::Local => {
            if !settings.local.enabled {
                return Err(err(VisionError::ProviderNotConfigured(
                    "local channel is disabled".to_string(),
                )));
            }
            if !endpoint_valid(settings.local.effective_endpoint()) {
                return Err(err(VisionError::ProviderNotConfigured(
                    "local endpoint is invalid".to_string(),
                )));
            }
            (
                "local",
                None,
                settings.local.effective_model().to_string(),
                service_settings::local_key(),
            )
        }
        Channel::Remote => {
            if !settings.remote.enabled {
                return Err(err(VisionError::ProviderNotConfigured(
                    "remote channel is disabled".to_string(),
                )));
            }
            let key = service_settings::remote_key(settings.remote.provider).ok_or_else(|| {
                err(VisionError::ProviderNotConfigured(format!(
                    "{} api key is not set",
                    settings.remote.provider.display_name()
                )))
            })?;
            (
                "remote",
                Some(settings.remote.provider),
                settings.remote.effective_model().to_string(),
                Some(key),
            )
        }
    };

    let target = CallTarget {
        provider,
        endpoint: match channel {
            Channel::Local => settings.local.effective_endpoint(),
            Channel::Remote => settings.remote.effective_endpoint(),
        },
        model: &model,
        api_key: api_key.as_deref(),
        max_tokens,
    };

    let job_id = match remote::recognize(&target, &input.image, input.effective_prompt()) {
        Ok(outcome) => {
            let text_chars = outcome.text.chars().count() as u64;
            let job = jobs::insert_completed(
                channel_label,
                provider.map(Provider::as_str),
                &outcome.model,
                outcome.text,
                outcome.elapsed_ms,
                image_bytes,
                input.caller_tag.clone(),
            );
            records::append(RecordEntry {
                id: job.clone(),
                created_at: records::now_ms(),
                channel: channel_label.to_string(),
                provider: provider.map(|provider| provider.as_str().to_string()),
                model_id: outcome.model,
                image_bytes,
                text_chars,
                elapsed_ms: outcome.elapsed_ms,
                error_kind: None,
                caller_tag: input.caller_tag.clone(),
            });
            job
        }
        Err(error) => {
            let job = jobs::insert_failed(
                channel_label,
                provider.map(Provider::as_str),
                &model,
                &error,
                image_bytes,
                input.caller_tag.clone(),
            );
            records::append(RecordEntry {
                id: job.clone(),
                created_at: records::now_ms(),
                channel: channel_label.to_string(),
                provider: provider.map(|provider| provider.as_str().to_string()),
                model_id: model,
                image_bytes,
                text_chars: 0,
                elapsed_ms: 0,
                error_kind: Some(error.kind().to_string()),
                caller_tag: input.caller_tag.clone(),
            });
            job
        }
    };
    jobs::status(&job_id)
}

/// 查询任务
pub fn result(job_id: &str) -> Result<Value, String> {
    jobs::result(job_id)
}

/// 取消任务
pub fn cancel(job_id: &str) -> Result<Value, String> {
    jobs::cancel(job_id)
}

/// 对外互调契约（callee 侧声明；`#[plugin_api]` 编译期比对 manifest）
#[plugin_api(manifest = "../../desktop/plugin.json")]
pub trait VisionApi {
    /// 提交识别任务
    #[api("recognize-submit")]
    fn recognize_submit(request: Value) -> Result<Value, String>;

    /// 查询任务
    #[api("recognize-result")]
    fn recognize_result(job_id: String) -> Result<Value, String>;

    /// 取消任务
    #[api("recognize-cancel")]
    fn recognize_cancel(job_id: String) -> Result<Value, String>;

    /// 读取设置
    #[api("settings-get")]
    fn settings_get() -> Result<Value, String>;

    /// 写入设置
    #[api("settings-set")]
    fn settings_set(patch: Value) -> Result<Value, String>;

    /// 通道探测
    #[api("channels-probe")]
    fn channels_probe() -> Result<Value, String>;

    /// 记录列表
    #[api("records-list")]
    fn records_list(limit: Value) -> Result<Value, String>;
}

impl VisionApi for VisionPlugin {
    fn recognize_submit(request: Value) -> Result<Value, String> {
        submit(request)
    }

    fn recognize_result(job_id: String) -> Result<Value, String> {
        result(&job_id)
    }

    fn recognize_cancel(job_id: String) -> Result<Value, String> {
        cancel(&job_id)
    }

    fn settings_get() -> Result<Value, String> {
        settings_get()
    }

    fn settings_set(patch: Value) -> Result<Value, String> {
        settings_set(patch)
    }

    fn channels_probe() -> Result<Value, String> {
        channels_probe()
    }

    fn records_list(limit: Value) -> Result<Value, String> {
        Ok(Value::Array(records_list(Some(limit))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_is_reported_in_probe_shape() {
        // 纯形状断言：不触碰宿主存储（native 下宿主调用会失败），只验证常量映射
        assert_eq!(wasmnest_vision_core::Mode::Auto.as_str(), "auto");
        assert_eq!(Channel::Local.as_str(), "local");
    }

    #[test]
    fn endpoint_validation_rejects_missing_scheme() {
        assert!(!endpoint_valid("127.0.0.1:11434/api/chat"));
        assert!(endpoint_valid("http://127.0.0.1:11434/api/chat"));
        assert!(endpoint_valid("https://example.com/v1"));
    }
}
