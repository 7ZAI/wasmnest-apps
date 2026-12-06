//! 符号索引的存储端口（插件私有库）
//!
//! 索引是**纯派生物**：可以整体清空重建、不参与备份/迁移、损坏时按未命中处理
//! （调用方重新解析并覆盖写），绝不让「索引读不出来」变成「大纲打不开」。
//!
//! 表结构与 spec 的差异（都是宿主能力逼出来的，不是顺手改口径）：
//! - 多一列 `project_id`：缓存键必须是「项目 + 相对路径」，否则两个项目里的
//!   `src/main.rs` 会互相覆盖；
//! - 用 `content_hash` 代替 `mtime_ms`：宿主 `stat` 不返回修改时间（见 issue 02
//!   的实测），用内容哈希判定失效，顺带把「同长度改写」也覆盖了——大纲跳错行
//!   比大纲慢一拍更糟。
//!
//! 索引结构版本写在共享的 `plugin_meta`（键 `code_index_version`）：版本不一致
//! 时先清空两张表再重建，避免升级后旧行以新语义被读出。

use super::model::Symbol;

/// 索引结构版本（改列/改符号语义时 +1）
pub const INDEX_VERSION: &str = "1";

/// 缓存命中内容
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedSymbols {
    pub content_hash: String,
    pub lang: String,
    pub symbols: Vec<Symbol>,
}

/// 符号索引存储端口
pub trait CodeIndex {
    /// 建表（幂等）；结构版本变化时清空重建
    fn ensure_schema(&self) -> Result<(), String>;
    /// 读缓存：`None` = 未索引；`Err` = 读失败（调用方按未命中处理并重写）
    fn read(&self, project_id: &str, path: &str) -> Result<Option<CachedSymbols>, String>;
    /// 覆盖写（先删该文件的行，再写符号行，最后写文件行）
    fn write(
        &self,
        project_id: &str,
        path: &str,
        content_hash: &str,
        lang: &str,
        size: u64,
        symbols: &[Symbol],
    ) -> Result<(), String>;
    /// 清空全部索引（结构升级 / 维护）
    fn clear_all(&self) -> Result<(), String>;
}

/// 建表语句（逐条执行）
pub const SCHEMA: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS code_files (\
     project_id TEXT NOT NULL, \
     path TEXT NOT NULL, \
     content_hash TEXT NOT NULL, \
     lang TEXT NOT NULL, \
     size INTEGER NOT NULL, \
     parsed_at TEXT NOT NULL, \
     PRIMARY KEY (project_id, path))",
    "CREATE TABLE IF NOT EXISTS code_symbols (\
     project_id TEXT NOT NULL, \
     file_path TEXT NOT NULL, \
     idx INTEGER NOT NULL, \
     name TEXT NOT NULL, \
     kind TEXT NOT NULL, \
     start_line INTEGER NOT NULL, \
     end_line INTEGER NOT NULL, \
     depth INTEGER NOT NULL, \
     parent_index INTEGER, \
     PRIMARY KEY (project_id, file_path, idx))",
    "CREATE TABLE IF NOT EXISTS plugin_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
];

// ==================== wasm：插件私有库实现 ====================

#[cfg(target_arch = "wasm32")]
mod wasm_impl {
    use super::*;
    use wasmnest_plugin_api::host::HostPluginDatabase;
    use wasmnest_plugin_api::sql_params;
    use wasmnest_plugin_api::wasm_host::WasmHost;

    fn rows(value: Option<serde_json::Value>) -> Vec<serde_json::Value> {
        value
            .unwrap_or_else(|| serde_json::json!([]))
            .as_array()
            .cloned()
            .unwrap_or_default()
    }

    fn text(row: &serde_json::Value, key: &str) -> String {
        row.get(key)
            .and_then(|value| value.as_str())
            .unwrap_or_default()
            .to_string()
    }

    fn int(row: &serde_json::Value, key: &str) -> i64 {
        row.get(key).and_then(|value| value.as_i64()).unwrap_or(0)
    }

    impl CodeIndex for WasmHost {
        fn ensure_schema(&self) -> Result<(), String> {
            for statement in SCHEMA {
                self.plugin_db_execute(statement)
                    .map_err(|e| format!("code index schema init failed: {}", e.message))?;
            }
            let stored = self
                .plugin_db_query_params(
                    "SELECT value FROM plugin_meta WHERE key = ?1",
                    &sql_params!["code_index_version"],
                )
                .map_err(|e| format!("code index version read failed: {}", e.message))?;
            let current = rows(stored)
                .first()
                .map(|row| text(row, "value"))
                .unwrap_or_default();
            if current == INDEX_VERSION {
                return Ok(());
            }
            // 版本不一致（或首次建库）：整体清空重建，不让旧行以新语义被读出来
            self.clear_all()?;
            self.plugin_db_execute_params(
                "INSERT OR REPLACE INTO plugin_meta (key, value) VALUES (?1, ?2)",
                &sql_params!["code_index_version", INDEX_VERSION],
            )
            .map_err(|e| format!("code index version write failed: {}", e.message))?;
            Ok(())
        }

        fn read(&self, project_id: &str, path: &str) -> Result<Option<CachedSymbols>, String> {
            let file_rows = self
                .plugin_db_query_params(
                    "SELECT content_hash, lang FROM code_files WHERE project_id = ?1 AND path = ?2",
                    &sql_params![project_id, path],
                )
                .map_err(|e| format!("code_files read failed: {}", e.message))?;
            let Some(file_row) = rows(file_rows).into_iter().next() else {
                return Ok(None);
            };
            let symbol_rows = self
                .plugin_db_query_params(
                    "SELECT name, kind, start_line, end_line, depth, parent_index \
                     FROM code_symbols WHERE project_id = ?1 AND file_path = ?2 ORDER BY idx",
                    &sql_params![project_id, path],
                )
                .map_err(|e| format!("code_symbols read failed: {}", e.message))?;
            let symbols = rows(symbol_rows)
                .iter()
                .map(|row| {
                    let parent = row.get("parent_index").and_then(|value| value.as_i64());
                    Symbol::new(
                        text(row, "name"),
                        &text(row, "kind"),
                        int(row, "start_line").max(1) as u32,
                        int(row, "end_line").max(1) as u32,
                        int(row, "depth").max(0) as u32,
                        parent.map(|value| value.max(0) as u32),
                    )
                })
                .collect();
            Ok(Some(CachedSymbols {
                content_hash: text(&file_row, "content_hash"),
                lang: text(&file_row, "lang"),
                symbols,
            }))
        }

        fn write(
            &self,
            project_id: &str,
            path: &str,
            content_hash: &str,
            lang: &str,
            size: u64,
            symbols: &[Symbol],
        ) -> Result<(), String> {
            self.plugin_db_execute_params(
                "DELETE FROM code_symbols WHERE project_id = ?1 AND file_path = ?2",
                &sql_params![project_id, path],
            )
            .map_err(|e| format!("code_symbols delete failed: {}", e.message))?;
            self.plugin_db_execute_params(
                "DELETE FROM code_files WHERE project_id = ?1 AND path = ?2",
                &sql_params![project_id, path],
            )
            .map_err(|e| format!("code_files delete failed: {}", e.message))?;
            // 先写符号行，最后写文件行：`code_files` 是缓存命中的唯一判据，只有
            // 符号集完整落库后才写它。中途失败时符号行可能残留，这里顺手清掉，
            // 避免下一次读取把「文件行存在、符号不完整」当成有效缓存。
            let write_symbols = (|| -> Result<(), String> {
                for (index, symbol) in symbols.iter().enumerate() {
                    self.plugin_db_execute_params(
                        "INSERT INTO code_symbols \
                         (project_id, file_path, idx, name, kind, start_line, end_line, depth, parent_index) \
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                        &sql_params![
                            project_id,
                            path,
                            index as i64,
                            symbol.name.clone(),
                            symbol.kind.clone(),
                            symbol.start_line as i64,
                            symbol.end_line as i64,
                            symbol.depth as i64,
                            symbol.parent_index.map(|value| value as i64)
                        ],
                    )
                    .map_err(|e| format!("code_symbols insert failed: {}", e.message))?;
                }
                Ok(())
            })();
            if let Err(error) = write_symbols {
                let _ = self.plugin_db_execute_params(
                    "DELETE FROM code_symbols WHERE project_id = ?1 AND file_path = ?2",
                    &sql_params![project_id, path],
                );
                return Err(error);
            }
            self.plugin_db_execute_params(
                "INSERT INTO code_files (project_id, path, content_hash, lang, size, parsed_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                &sql_params![
                    project_id,
                    path,
                    content_hash,
                    lang,
                    size as i64,
                    crate::config::model::now_rfc3339()
                ],
            )
            .map_err(|e| format!("code_files insert failed: {}", e.message))?;
            Ok(())
        }

        fn clear_all(&self) -> Result<(), String> {
            for table in ["code_symbols", "code_files"] {
                self.plugin_db_execute(&format!("DELETE FROM {table}"))
                    .map_err(|e| format!("code index clear ({table}) failed: {}", e.message))?;
            }
            Ok(())
        }
    }
}

// ==================== Tests：内存实现 ====================

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    /// 一个文件的缓存行：(内容哈希, 语言, 符号列表)
    pub type CacheRow = (String, String, Vec<Symbol>);
    /// 缓存键：(项目 id, 相对路径)
    pub type CacheKey = (String, String);

    /// 内存索引（native 单测注入）
    #[derive(Default)]
    pub struct MemoryIndex {
        pub files: RefCell<HashMap<CacheKey, CacheRow>>,
        /// 注入读失败（模拟索引损坏）
        pub broken: RefCell<bool>,
        /// 注入写失败（模拟私有库不可用）
        pub reject_write: RefCell<bool>,
    }

    impl MemoryIndex {
        pub fn new() -> Self {
            Self::default()
        }

        pub fn broken() -> Self {
            let index = Self::default();
            *index.broken.borrow_mut() = true;
            index
        }
    }

    impl CodeIndex for MemoryIndex {
        fn ensure_schema(&self) -> Result<(), String> {
            Ok(())
        }

        fn read(&self, project_id: &str, path: &str) -> Result<Option<CachedSymbols>, String> {
            if *self.broken.borrow() {
                return Err("code index corrupted".to_string());
            }
            Ok(self
                .files
                .borrow()
                .get(&(project_id.to_string(), path.to_string()))
                .map(|(hash, lang, symbols)| CachedSymbols {
                    content_hash: hash.clone(),
                    lang: lang.clone(),
                    symbols: symbols.clone(),
                }))
        }

        fn write(
            &self,
            project_id: &str,
            path: &str,
            content_hash: &str,
            lang: &str,
            _size: u64,
            symbols: &[Symbol],
        ) -> Result<(), String> {
            if *self.reject_write.borrow() {
                return Err("private storage unavailable".to_string());
            }
            self.files.borrow_mut().insert(
                (project_id.to_string(), path.to_string()),
                (content_hash.to_string(), lang.to_string(), symbols.to_vec()),
            );
            Ok(())
        }

        fn clear_all(&self) -> Result<(), String> {
            self.files.borrow_mut().clear();
            Ok(())
        }
    }
}
