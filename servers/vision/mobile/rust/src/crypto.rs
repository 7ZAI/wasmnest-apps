//! 凭据加密：进程内会话密钥 + XChaCha20-Poly1305 AEAD
//!
//! 移动宿主没有 secret-store，供应商 Key 必须以应用自持密钥加密后存插件私有 KV。
//! 密钥与 nonce 都由前端 `crypto.getRandomValues` 生成后传入，wasm guest 不引入
//! 随机源。密文落库形态为 `v1:hex(nonce ‖ 密文+tag)`。

use std::sync::Mutex;

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};

/// 密钥长度
pub const KEY_LEN: usize = 32;
/// nonce 长度
pub const NONCE_LEN: usize = 24;

/// 凭据密文前缀
pub const CIPHER_PREFIX: &str = "v1:";

/// 凭据 AAD：绑定用途，防止密文被挪作他用
const CREDENTIAL_AAD: &[u8] = b"wasmnest:vision:credential";

/// 进程内会话密钥
static SESSION: Mutex<Option<[u8; KEY_LEN]>> = Mutex::new(None);

/// 取当前会话密钥；尚未载入时显性报错
pub fn session_key() -> Result<[u8; KEY_LEN], String> {
    SESSION
        .lock()
        .map_err(|_| "credential key session lock poisoned".to_string())?
        .ok_or_else(|| "credential key is not initialized".to_string())
}

/// 写入会话密钥
pub fn set_session_key(key: [u8; KEY_LEN]) {
    if let Ok(mut guard) = SESSION.lock() {
        *guard = Some(key);
    }
}

/// 清空会话密钥（插件停用）
pub fn clear_session() {
    if let Ok(mut guard) = SESSION.lock() {
        *guard = None;
    }
}

/// 解析 hex 密钥并校验长度
pub fn parse_key(hex_key: &str) -> Result<[u8; KEY_LEN], String> {
    let bytes =
        hex::decode(hex_key.trim()).map_err(|error| format!("key is not valid hex: {error}"))?;
    let len = bytes.len();
    bytes
        .try_into()
        .map_err(|_| format!("key must be {KEY_LEN} bytes, got {len}"))
}

/// 解析 hex nonce 并校验长度
pub fn parse_nonce(hex_nonce: &str) -> Result<Vec<u8>, String> {
    let bytes = hex::decode(hex_nonce.trim())
        .map_err(|error| format!("nonce is not valid hex: {error}"))?;
    if bytes.len() != NONCE_LEN {
        return Err(format!(
            "nonce must be {NONCE_LEN} bytes, got {}",
            bytes.len()
        ));
    }
    Ok(bytes)
}

/// 加密凭据，返回 `v1:hex(nonce ‖ 密文+tag)`
pub fn encrypt_credential(
    key: &[u8; KEY_LEN],
    nonce_hex: &str,
    plaintext: &[u8],
) -> Result<String, String> {
    let nonce_bytes = parse_nonce(nonce_hex)?;
    let cipher =
        XChaCha20Poly1305::new_from_slice(key).map_err(|error| format!("invalid key: {error}"))?;
    let nonce = XNonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad: CREDENTIAL_AAD,
            },
        )
        .map_err(|error| format!("credential encryption failed: {error}"))?;
    let mut blob = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    blob.extend_from_slice(&nonce_bytes);
    blob.extend_from_slice(&ciphertext);
    Ok(format!("{CIPHER_PREFIX}{}", hex::encode(blob)))
}

/// 解密凭据
pub fn decrypt_credential(key: &[u8; KEY_LEN], stored: &str) -> Result<Vec<u8>, String> {
    let stored = stored.trim();
    let blob_hex = stored
        .strip_prefix(CIPHER_PREFIX)
        .ok_or_else(|| "credential entry has no known cipher prefix".to_string())?;
    let blob = hex::decode(blob_hex).map_err(|error| format!("ciphertext is not hex: {error}"))?;
    if blob.len() <= NONCE_LEN {
        return Err("ciphertext is shorter than the nonce".to_string());
    }
    let (nonce_bytes, ciphertext) = blob.split_at(NONCE_LEN);
    let cipher =
        XChaCha20Poly1305::new_from_slice(key).map_err(|error| format!("invalid key: {error}"))?;
    cipher
        .decrypt(
            XNonce::from_slice(nonce_bytes),
            Payload {
                msg: ciphertext,
                aad: CREDENTIAL_AAD,
            },
        )
        .map_err(|error| format!("credential decryption failed: {error}"))
}

/// 生成一次凭据密文：调用方必须已经初始化会话密钥
pub fn encrypt_with_session(nonce_hex: &str, plaintext: &[u8]) -> Result<String, String> {
    let key = session_key()?;
    encrypt_credential(&key, nonce_hex, plaintext)
}

/// 用会话密钥解密
pub fn decrypt_with_session(stored: &str) -> Result<Vec<u8>, String> {
    let key = session_key()?;
    decrypt_credential(&key, stored)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NONCE: &str = "000102030405060708090a0b0c0d0e0f1011121314151617";

    #[test]
    fn roundtrip_preserves_plaintext() {
        let key = [7u8; KEY_LEN];
        let blob = encrypt_credential(&key, NONCE, b"sk-test-key").unwrap();
        assert!(blob.starts_with(CIPHER_PREFIX));
        assert_eq!(decrypt_credential(&key, &blob).unwrap(), b"sk-test-key");
    }

    #[test]
    fn wrong_key_fails_authentication() {
        let blob = encrypt_credential(&[7u8; KEY_LEN], NONCE, b"secret").unwrap();
        assert!(decrypt_credential(&[8u8; KEY_LEN], &blob).is_err());
    }

    #[test]
    fn tampered_ciphertext_fails() {
        let blob = encrypt_credential(&[7u8; KEY_LEN], NONCE, b"secret").unwrap();
        let mut chars: Vec<char> = blob.chars().collect();
        let last = chars.len() - 1;
        chars[last] = if chars[last] == 'a' { 'b' } else { 'a' };
        let tampered: String = chars.into_iter().collect();
        assert!(decrypt_credential(&[7u8; KEY_LEN], &tampered).is_err());
    }

    #[test]
    fn rejects_missing_prefix_and_bad_nonce() {
        let key = [1u8; KEY_LEN];
        assert!(decrypt_credential(&key, "deadbeef").is_err());
        assert!(encrypt_credential(&key, "00", b"x").is_err());
    }

    #[test]
    fn session_key_must_be_initialized() {
        clear_session();
        assert!(session_key().is_err());
        set_session_key([2u8; KEY_LEN]);
        assert_eq!(session_key().unwrap(), [2u8; KEY_LEN]);
        clear_session();
    }
}
