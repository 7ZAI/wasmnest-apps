//! 插件私有存储：设置、凭据密文与识别记录
//!
//! 所有键都在插件私有 KV 中；设置与记录为明文 JSON（不含敏感字段），
//! 供应商 Key 只以密文保存，并按供应商分键。

use serde_json::Value;
use wasmnest_vision_core::{trim_records, Provider, RecordEntry, VisionSettings};

use crate::crypto;
use crate::port::ServiceHost;

/// 设置键
pub const SETTINGS_KEY: &str = "vision.settings";
/// 记录键
pub const RECORDS_KEY: &str = "vision.records";

/// 供应商凭据密文键
pub fn credential_key(provider: Provider) -> String {
    format!("vision.credential.{}", provider.as_str())
}

/// 读取设置；损坏或宿主失败必须显性报错，避免后续保存覆盖真实数据
pub fn load_settings(host: &dyn ServiceHost) -> Result<VisionSettings, String> {
    match host.storage_get(SETTINGS_KEY) {
        Ok(Some(value)) => serde_json::from_value::<VisionSettings>(value)
            .map_err(|error| format!("settings-unreadable: {error}")),
        Ok(None) => Ok(VisionSettings::default()),
        Err(error) => Err(format!("settings-read-failed: {error}")),
    }
}

/// 保存设置
pub fn save_settings(host: &dyn ServiceHost, settings: &VisionSettings) -> Result<(), String> {
    let value =
        serde_json::to_value(settings).map_err(|error| format!("serialize settings: {error}"))?;
    host.storage_set(SETTINGS_KEY, &value)
        .map_err(|error| format!("save settings: {error}"))
}

/// 读取记录；损坏或宿主失败必须显性报错
pub fn load_records(host: &dyn ServiceHost) -> Result<Vec<RecordEntry>, String> {
    match host.storage_get(RECORDS_KEY) {
        Ok(Some(value)) => {
            serde_json::from_value(value).map_err(|error| format!("records-unreadable: {error}"))
        }
        Ok(None) => Ok(Vec::new()),
        Err(error) => Err(format!("records-read-failed: {error}")),
    }
}

/// 保存记录并按 FIFO 裁剪
pub fn save_records(host: &dyn ServiceHost, records: &mut Vec<RecordEntry>) -> Result<(), String> {
    trim_records(records);
    let value =
        serde_json::to_value(&*records).map_err(|error| format!("serialize records: {error}"))?;
    host.storage_set(RECORDS_KEY, &value)
        .map_err(|error| format!("save records: {error}"))
}

/// 凭据状态（只表达存在性与可解性）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CredentialState {
    /// 已写入且可解密
    Set,
    /// 未写入
    Unset,
    /// 已写入但无法解密（密钥丢失或密文损坏）
    Unreadable,
}

impl CredentialState {
    /// 线协议字符串
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Set => "set",
            Self::Unset => "unset",
            Self::Unreadable => "unreadable",
        }
    }
}

/// 初始化会话密钥；每次激活都由前端传入新的随机密钥
pub fn init_key(hex_key: &str) -> Result<bool, String> {
    let key = crypto::parse_key(hex_key)?;
    crypto::set_session_key(key);
    Ok(true)
}

/// 凭据状态
pub fn credential_state(host: &dyn ServiceHost, provider: Provider) -> CredentialState {
    match host.storage_get(&credential_key(provider)) {
        Ok(None) => CredentialState::Unset,
        Ok(Some(value)) => {
            let Some(blob) = value.as_str() else {
                return CredentialState::Unreadable;
            };
            match crypto::decrypt_with_session(blob) {
                Ok(_) => CredentialState::Set,
                Err(_) => CredentialState::Unreadable,
            }
        }
        Err(_) => CredentialState::Unreadable,
    }
}

/// 凭据读取错误
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CredentialError {
    /// 未写入
    Unset,
    /// 无法解密
    Unreadable(String),
    /// 存储读取失败
    Store(String),
}

/// 读取并解密供应商 Key（不落日志）
pub fn read_credential(
    host: &dyn ServiceHost,
    provider: Provider,
) -> Result<String, CredentialError> {
    let value = host
        .storage_get(&credential_key(provider))
        .map_err(CredentialError::Store)?;
    let Some(value) = value else {
        return Err(CredentialError::Unset);
    };
    let Some(blob) = value.as_str() else {
        return Err(CredentialError::Unreadable(
            "credential entry is not a string".to_string(),
        ));
    };
    let plaintext = crypto::decrypt_with_session(blob).map_err(CredentialError::Unreadable)?;
    String::from_utf8(plaintext).map_err(|error| {
        CredentialError::Unreadable(format!("credential is not valid utf-8: {error}"))
    })
}

/// 加密并写入供应商 Key
pub fn write_credential(
    host: &dyn ServiceHost,
    provider: Provider,
    api_key: &str,
    nonce_hex: &str,
) -> Result<(), String> {
    let blob = crypto::encrypt_with_session(nonce_hex, api_key.as_bytes())?;
    host.storage_set(&credential_key(provider), &Value::String(blob))
        .map_err(|error| format!("save credential: {error}"))
}

/// 删除供应商 Key
pub fn delete_credential(host: &dyn ServiceHost, provider: Provider) -> Result<(), String> {
    host.storage_delete(&credential_key(provider))
        .map_err(|error| format!("delete credential: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    struct MockHost {
        storage: RefCell<HashMap<String, Value>>,
    }

    impl MockHost {
        fn new() -> Self {
            Self {
                storage: RefCell::new(HashMap::new()),
            }
        }
    }

    impl ServiceHost for MockHost {
        fn storage_get(&self, key: &str) -> Result<Option<Value>, String> {
            Ok(self.storage.borrow().get(key).cloned())
        }
        fn storage_set(&self, key: &str, value: &Value) -> Result<(), String> {
            self.storage.borrow_mut().insert(key.to_string(), value.clone());
            Ok(())
        }
        fn storage_delete(&self, key: &str) -> Result<(), String> {
            self.storage.borrow_mut().remove(key);
            Ok(())
        }
        fn http_fetch(&self, _request: &Value) -> Result<Option<Value>, String> {
            Ok(None)
        }
        fn log_info(&self, _message: &str) {}
        fn log_warn(&self, _message: &str) {}
        fn now_ms(&self) -> u64 {
            0
        }
    }

    const NONCE: &str = "000102030405060708090a0b0c0d0e0f1011121314151617";

    #[test]
    fn settings_default_and_roundtrip() {
        let _guard = crate::test_lock::serial();
        let host = MockHost::new();
        let settings = load_settings(&host).unwrap();
        assert_eq!(settings.remote.provider, Provider::Qwen);
        save_settings(&host, &settings).unwrap();
        assert_eq!(load_settings(&host).unwrap(), settings);
    }

    #[test]
    fn credentials_are_scoped_per_provider() {
        let _guard = crate::test_lock::serial();
        init_key(&"11".repeat(32)).unwrap();
        let host = MockHost::new();
        assert_eq!(
            credential_state(&host, Provider::Qwen),
            CredentialState::Unset
        );
        write_credential(&host, Provider::Qwen, "key-a", NONCE).unwrap();
        assert_eq!(credential_state(&host, Provider::Qwen), CredentialState::Set);
        assert_eq!(
            credential_state(&host, Provider::Zhipu),
            CredentialState::Unset
        );
        assert_eq!(
            read_credential(&host, Provider::Qwen).unwrap(),
            "key-a".to_string()
        );
    }

    #[test]
    fn unreadable_credential_is_reported() {
        let _guard = crate::test_lock::serial();
        init_key(&"22".repeat(32)).unwrap();
        let host = MockHost::new();
        host.storage_set(&credential_key(Provider::Doubao), &Value::String("junk".to_string()))
            .unwrap();
        assert_eq!(
            credential_state(&host, Provider::Doubao),
            CredentialState::Unreadable
        );
        assert!(matches!(
            read_credential(&host, Provider::Doubao),
            Err(CredentialError::Unreadable(_))
        ));
    }

}
