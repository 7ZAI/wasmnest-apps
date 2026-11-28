//! 失败会话的临时 PCM 缓存：TTL、容量上限与显式清理。
//!
//! 缓存目录固定为宿主 home 下的私有子目录；首次写入或读取前通过宿主文件
//! 授权接口请求该目录，用户拒绝时不提供重试。每个缓存文件只以会话令牌命名，
//! 内容为 base64 文本；索引只记录令牌、原始字节数与最近访问时间，不记录
//! 识别文本、音频片段或凭据。

use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use wasmnest_plugin_api::host::{ConfigKey, HostConfig, HostFs};
use wasmnest_plugin_api::WasmHost;
use wasmnest_speech_core::{decode_base64, encode_base64};

const TTL_MS: u64 = 24 * 60 * 60 * 1_000;
const CAPACITY_BYTES: u64 = 64 * 1024 * 1024;
const INDEX_FILE: &str = "index.json";
const CACHE_SUBDIR: &str = ".wasmnest/speech/replay";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Entry {
    bytes: u64,
    last_access_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Index {
    entries: BTreeMap<String, Entry>,
}

/// 缓存所需的宿主文件原语；抽成 trait 以便 native 单测使用内存实现。
trait ReplayFs {
    fn read(&self, path: &str) -> Result<Option<String>, String>;
    fn write(&self, path: &str, data: &str) -> Result<(), String>;
    fn delete(&self, path: &str) -> Result<(), String>;
    fn request_auth(&self, dir: &str) -> Result<bool, String>;
}

struct HostReplayFs;

impl ReplayFs for HostReplayFs {
    fn read(&self, path: &str) -> Result<Option<String>, String> {
        WasmHost.fs_read(path).map_err(|error| error.to_string())
    }

    fn write(&self, path: &str, data: &str) -> Result<(), String> {
        WasmHost
            .fs_write(path, data)
            .map_err(|error| error.to_string())
    }

    fn delete(&self, path: &str) -> Result<(), String> {
        WasmHost.fs_delete(path).map_err(|error| error.to_string())
    }

    fn request_auth(&self, dir: &str) -> Result<bool, String> {
        WasmHost
            .fs_request_auth(&[dir.to_string()])
            .map_err(|error| error.to_string())
    }
}

struct ReplayCache<F: ReplayFs> {
    root: String,
    fs: F,
    index: Index,
}

impl<F: ReplayFs> ReplayCache<F> {
    fn new(root: impl Into<String>, fs: F) -> Self {
        Self {
            root: root.into(),
            fs,
            index: Index::default(),
        }
    }

    fn index_path(&self) -> String {
        format!("{}/{INDEX_FILE}", self.root)
    }

    fn file_path(&self, token: &str) -> String {
        format!("{}/{token}.pcm.b64", self.root)
    }

    fn load(&mut self) -> Result<(), String> {
        match self.fs.read(&self.index_path())? {
            None => {
                self.index = Index::default();
            }
            Some(raw) => {
                self.index = serde_json::from_str(&raw)
                    .map_err(|error| format!("replay-index-corrupt: {error}"))?;
            }
        }
        Ok(())
    }

    fn save(&self) -> Result<(), String> {
        let raw = serde_json::to_string(&self.index)
            .map_err(|error| format!("replay-index-serialize: {error}"))?;
        self.fs.write(&self.index_path(), &raw)
    }

    fn ensure_auth(&self) -> Result<(), String> {
        if self.fs.request_auth(&self.root)? {
            Ok(())
        } else {
            Err("replay-authorization-denied: replay directory was not authorized".to_string())
        }
    }

    fn validate_token(token: &str) -> Result<(), String> {
        if token.is_empty()
            || !token
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
        {
            return Err("replay-invalid-token: cache key must be a session token".to_string());
        }
        Ok(())
    }

    fn write_at(&mut self, token: &str, pcm: &[u8], now_ms: u64) -> Result<(), String> {
        Self::validate_token(token)?;
        if pcm.is_empty() {
            return Err("replay-empty-audio: no audio captured for replay".to_string());
        }
        self.ensure_auth()?;
        self.load()?;
        self.fs.write(&self.file_path(token), &encode_base64(pcm))?;
        self.index.entries.insert(
            token.to_string(),
            Entry {
                bytes: pcm.len() as u64,
                last_access_ms: now_ms,
            },
        );
        self.save()?;
        let _ = self.sweep_at(now_ms);
        Ok(())
    }

    fn open_at(&mut self, token: &str, now_ms: u64) -> Result<Option<Vec<u8>>, String> {
        Self::validate_token(token)?;
        self.ensure_auth()?;
        self.load()?;
        let Some(raw) = self.fs.read(&self.file_path(token))? else {
            if self.index.entries.remove(token).is_some() {
                self.save()?;
            }
            return Ok(None);
        };
        let pcm =
            decode_base64(&raw).map_err(|error| format!("replay-decode: {}", error.kind()))?;
        self.index.entries.insert(
            token.to_string(),
            Entry {
                bytes: pcm.len() as u64,
                last_access_ms: now_ms,
            },
        );
        self.save()?;
        Ok(Some(pcm))
    }

    fn clear_one_at(&mut self, token: &str) -> Result<bool, String> {
        Self::validate_token(token)?;
        self.load()?;
        self.fs.delete(&self.file_path(token))?;
        let removed = self.index.entries.remove(token).is_some();
        self.save()?;
        Ok(removed)
    }

    fn clear_all(&mut self) -> Result<(), String> {
        self.load()?;
        for token in self.index.entries.keys() {
            self.fs.delete(&self.file_path(token))?;
        }
        self.index.entries.clear();
        self.save()?;
        self.fs.delete(&self.index_path())?;
        Ok(())
    }

    fn sweep_at(&mut self, now_ms: u64) -> Result<u64, String> {
        self.load()?;
        let mut removed = 0u64;
        if now_ms > 0 {
            let expired: Vec<String> = self
                .index
                .entries
                .iter()
                .filter(|(_, entry)| now_ms.saturating_sub(entry.last_access_ms) > TTL_MS)
                .map(|(token, _)| token.clone())
                .collect();
            for token in expired {
                self.fs.delete(&self.file_path(&token))?;
                self.index.entries.remove(&token);
                removed += 1;
            }
        }
        while self.total_bytes() > CAPACITY_BYTES {
            let Some(oldest) = self
                .index
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_access_ms)
                .map(|(token, _)| token.clone())
            else {
                break;
            };
            self.fs.delete(&self.file_path(&oldest))?;
            self.index.entries.remove(&oldest);
            removed += 1;
        }
        self.save()?;
        Ok(removed)
    }

    fn total_bytes(&self) -> u64 {
        self.index.entries.values().map(|entry| entry.bytes).sum()
    }
}

static CACHE: OnceLock<Mutex<Option<ReplayCache<HostReplayFs>>>> = OnceLock::new();

fn cache() -> &'static Mutex<Option<ReplayCache<HostReplayFs>>> {
    CACHE.get_or_init(|| Mutex::new(None))
}

fn with_cache<R>(
    action: impl FnOnce(&mut ReplayCache<HostReplayFs>) -> Result<R, String>,
) -> Result<R, String> {
    let mut guard = cache().lock().unwrap_or_else(|error| error.into_inner());
    if guard.is_none() {
        let home = WasmHost
            .config_get(ConfigKey::HomeDir)
            .map_err(|error| format!("replay-home-dir: {error}"))?
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| "replay-home-dir: host home directory is unavailable".to_string())?;
        let root = format!("{}/{}", home.trim_end_matches(['/', '\\']), CACHE_SUBDIR);
        *guard = Some(ReplayCache::new(root, HostReplayFs));
    }
    action(guard.as_mut().expect("cache initialized above"))
}

fn host_now_ms() -> u64 {
    WasmHost
        .config_get(ConfigKey::CurrentTimeMs)
        .ok()
        .flatten()
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0)
}

/// 写入一次失败会话的 PCM；返回是否写入成功。
pub fn write(token: &str, pcm: &[u8]) -> Result<(), String> {
    with_cache(|cache| cache.write_at(token, pcm, host_now_ms()))
}

/// 读取一次失败会话的 PCM。
pub fn open(token: &str) -> Result<Option<Vec<u8>>, String> {
    with_cache(|cache| cache.open_at(token, host_now_ms()))
}

/// 删除单个会话的缓存；不存在视为成功。
pub fn clear_one(token: &str) -> Result<bool, String> {
    with_cache(|cache| cache.clear_one_at(token))
}

/// 删除全部缓存。
pub fn clear_all() -> Result<(), String> {
    with_cache(ReplayCache::clear_all)
}

/// 按 TTL 与容量上限清理；返回删除的条目数。
pub fn sweep() -> Result<u64, String> {
    with_cache(|cache| cache.sweep_at(host_now_ms()))
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::collections::HashMap;

    use super::{ReplayCache, ReplayFs, TTL_MS};

    #[derive(Default)]
    struct MemoryFs {
        files: RefCell<HashMap<String, String>>,
        authorized: RefCell<bool>,
        denied: RefCell<bool>,
    }

    impl ReplayFs for MemoryFs {
        fn read(&self, path: &str) -> Result<Option<String>, String> {
            Ok(self.files.borrow().get(path).cloned())
        }

        fn write(&self, path: &str, data: &str) -> Result<(), String> {
            self.files
                .borrow_mut()
                .insert(path.to_string(), data.to_string());
            Ok(())
        }

        fn delete(&self, path: &str) -> Result<(), String> {
            self.files.borrow_mut().remove(path);
            Ok(())
        }

        fn request_auth(&self, _dir: &str) -> Result<bool, String> {
            if *self.denied.borrow() {
                return Ok(false);
            }
            *self.authorized.borrow_mut() = true;
            Ok(true)
        }
    }

    fn cache() -> ReplayCache<MemoryFs> {
        ReplayCache::new("/replay", MemoryFs::default())
    }

    #[test]
    fn write_then_open_round_trips_pcm_and_index_has_no_text() {
        let mut cache = cache();
        cache.write_at("cap-1", &[1u8, 2, 3], 1_000).expect("write");
        let pcm = cache
            .open_at("cap-1", 1_100)
            .expect("open")
            .expect("cached");
        assert_eq!(pcm, vec![1u8, 2, 3]);
        let index = cache
            .fs
            .read(&cache.index_path())
            .unwrap()
            .expect("index exists");
        assert!(index.contains("cap-1"));
        assert!(!index.contains("今天"));
    }

    #[test]
    fn denied_authorization_blocks_write_and_open() {
        let mut cache = cache();
        *cache.fs.denied.borrow_mut() = true;
        let error = cache
            .write_at("cap-1", &[1u8], 1_000)
            .expect_err("must fail");
        assert!(error.starts_with("replay-authorization-denied"));
        let error = cache.open_at("cap-1", 1_100).expect_err("must fail");
        assert!(error.starts_with("replay-authorization-denied"));
    }

    #[test]
    fn sweep_removes_expired_entries() {
        let mut cache = cache();
        cache.write_at("cap-1", &[1u8], 1_000).expect("write");
        assert_eq!(cache.sweep_at(1_000 + TTL_MS + 1).expect("sweep"), 1);
        assert!(cache
            .open_at("cap-1", 1_000 + TTL_MS + 2)
            .unwrap()
            .is_none());
    }

    #[test]
    fn clear_one_and_clear_all_are_idempotent() {
        let mut cache = cache();
        cache.write_at("cap-1", &[1u8], 1_000).expect("write");
        cache.write_at("cap-2", &[2u8], 1_000).expect("write");
        assert!(cache.clear_one_at("cap-1").expect("clear"));
        assert!(!cache.clear_one_at("cap-1").expect("clear again"));
        cache.clear_all().expect("clear all");
        assert_eq!(cache.total_bytes(), 0);
        cache.clear_all().expect("clear all again");
    }

    #[test]
    fn invalid_token_is_rejected_before_touching_files() {
        let mut cache = cache();
        let error = cache
            .write_at("../escape", &[1u8], 1_000)
            .expect_err("must fail");
        assert!(error.starts_with("replay-invalid-token"));
    }
}
