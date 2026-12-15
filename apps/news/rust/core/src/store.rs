//! 插件私有库（`plugin.db`）：表结构、迁移、读写语句。
//!
//! 约束来自宿主 `host-plugin-database`：`execute` 只执行**单条**语句、没有事务
//! 包装，因此这里不写多语句脚本、不依赖 `user_version`；迁移逐条 `CREATE … IF
//! NOT EXISTS`，重复执行幂等。写入一律走参数绑定（字符串拼接只用于 IN 列表）。

use crate::domain::{
    error_kind, Circle, ClearMode, ClearedStats, ContentBlock, CredentialSummary, FetchLogEntry,
    Item, Origin, QuotaSettings, ReaderState, ReaderStats, Settings, Source, SourceState,
    UNGROUPED_CIRCLE_ID,
};
use crate::hot::HotEntry;
use crate::ports::{PortError, Ports};
use crate::quota;
use crate::schedule;
use serde_json::{json, Value};

/// 当前 schema 版本（写入 `meta.schema_version`）。
pub const SCHEMA_VERSION: i64 = 4;
/// 条目保留天数（非收藏）。
pub const RETENTION_DAYS: i64 = 30;
/// 每源抓取日志保留行数。
pub const FETCH_LOG_PER_SOURCE: i64 = 200;

/// 建表 + 建索引 + 写 schema 版本。逐条执行，重复调用无副作用。
pub fn migrate(p: &Ports<'_>) -> Result<(), PortError> {
    for sql in SCHEMA {
        p.db.execute(sql)?;
    }
    ensure_column(
        p,
        "fetch_log",
        "quota_dropped",
        "ALTER TABLE fetch_log ADD COLUMN quota_dropped INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_column(
        p,
        "sources",
        "config_json",
        "ALTER TABLE sources ADD COLUMN config_json TEXT",
    )?;
    let version = meta_get(p, "schema_version")?.unwrap_or_default();
    if version != SCHEMA_VERSION.to_string() {
        meta_set(p, "schema_version", &SCHEMA_VERSION.to_string())?;
    }
    Ok(())
}

/// 旧库补列：`CREATE TABLE IF NOT EXISTS` 不会修改已存在的表。
///
/// 宿主 `execute` 只跑单条语句且无事务，因此逐列探测后单独 `ALTER`；重复调用
/// 幂等。探测失败只用于判定是否存在，`ALTER` 的真实失败会向上返回。
fn ensure_column(p: &Ports<'_>, table: &str, column: &str, ddl: &str) -> Result<(), PortError> {
    if column_exists(p, table, column)? {
        return Ok(());
    }
    p.db.execute(ddl)?;
    Ok(())
}

/// `PRAGMA table_info` 优先；宿主不支持时退化为 `SELECT ... LIMIT 0` 探测。
fn column_exists(p: &Ports<'_>, table: &str, column: &str) -> Result<bool, PortError> {
    if let Ok(rows) = p.db.query(&format!("PRAGMA table_info({table})")) {
        if !rows.is_empty() {
            return Ok(rows
                .iter()
                .any(|row| row.get("name").and_then(Value::as_str) == Some(column)));
        }
    }
    match p.db.query(&format!("SELECT {column} FROM {table} LIMIT 0")) {
        Ok(_) => Ok(true),
        Err(_) => Ok(false),
    }
}

/// 表结构与索引（顺序即建表顺序，全部幂等）。
const SCHEMA: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS circles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        circle_id TEXT,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        enabled INTEGER NOT NULL DEFAULT 1,
        auth_id TEXT,
        config_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS source_state (
        source_id TEXT PRIMARY KEY,
        last_fetch_at INTEGER,
        next_retry_at INTEGER,
        fail_count INTEGER NOT NULL DEFAULT 0,
        last_ok_at INTEGER,
        last_error_kind TEXT,
        last_error_detail TEXT,
        etag TEXT,
        last_modified TEXT
    )",
    "CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY,
        canonical_url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        summary TEXT,
        published_at INTEGER NOT NULL,
        first_seen_at INTEGER NOT NULL,
        lang TEXT,
        author TEXT,
        raw_url TEXT NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS item_origins (
        item_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        raw_url TEXT NOT NULL,
        source_title TEXT,
        published_at INTEGER,
        PRIMARY KEY (item_id, source_id, raw_url)
    )",
    "CREATE TABLE IF NOT EXISTS item_state (
        item_id TEXT PRIMARY KEY,
        read_at INTEGER,
        favorited_at INTEGER
    )",
    "CREATE TABLE IF NOT EXISTS credentials (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        secret_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS fetch_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        ok INTEGER NOT NULL,
        http_status INTEGER,
        error_kind TEXT,
        item_count INTEGER,
        quota_dropped INTEGER NOT NULL DEFAULT 0
    )",
    "CREATE INDEX IF NOT EXISTS idx_items_published ON items(published_at)",
    "CREATE INDEX IF NOT EXISTS idx_items_seen      ON items(first_seen_at)",
    "CREATE INDEX IF NOT EXISTS idx_origins_source  ON item_origins(source_id)",
    "CREATE INDEX IF NOT EXISTS idx_sources_circle  ON sources(circle_id)",
    "CREATE INDEX IF NOT EXISTS idx_fetchlog_source ON fetch_log(source_id, started_at)",
    "CREATE INDEX IF NOT EXISTS idx_fetchlog_started ON fetch_log(started_at)",
    "CREATE TABLE IF NOT EXISTS hot_board (
        provider TEXT PRIMARY KEY,
        entries_json TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        failed_at INTEGER,
        error_kind TEXT,
        error_detail TEXT
    )",
    "CREATE TABLE IF NOT EXISTS item_content (
        item_id TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        blocks_json TEXT,
        text_length INTEGER NOT NULL DEFAULT 0,
        bytes INTEGER NOT NULL DEFAULT 0,
        fetched_at INTEGER NOT NULL,
        last_attempt_at INTEGER NOT NULL,
        last_attempt_kind TEXT,
        error_kind TEXT,
        error_detail TEXT,
        truncated INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
    )",
    "CREATE INDEX IF NOT EXISTS idx_item_content_fetched  ON item_content(fetched_at)",
    "CREATE INDEX IF NOT EXISTS idx_item_content_archived ON item_content(archived, fetched_at)",
];

// ==================== 行映射 ====================

fn text(row: &Value, key: &str) -> Option<String> {
    row.get(key).and_then(|v| v.as_str()).map(|s| s.to_string())
}

fn int(row: &Value, key: &str) -> Option<i64> {
    row.get(key).and_then(|v| v.as_i64())
}

fn real(row: &Value, key: &str) -> Option<f64> {
    row.get(key).and_then(|v| v.as_f64())
}

fn flag(row: &Value, key: &str) -> bool {
    int(row, key).unwrap_or(0) != 0
}

// ==================== meta / settings ====================

/// 读 `meta` 键。
pub fn meta_get(p: &Ports<'_>, key: &str) -> Result<Option<String>, PortError> {
    let rows =
        p.db.query_params("SELECT value FROM meta WHERE key = ?1", &[json!(key)])?;
    Ok(rows.first().and_then(|row| text(row, "value")))
}

/// 写 `meta` 键（插入或覆盖）。
pub fn meta_set(p: &Ports<'_>, key: &str, value: &str) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        &[json!(key), json!(value)],
    )?;
    Ok(())
}

/// 读设置项（缺省 = 空）。
pub fn setting_get(p: &Ports<'_>, key: &str) -> Result<Option<String>, PortError> {
    let rows =
        p.db.query_params("SELECT value FROM settings WHERE key = ?1", &[json!(key)])?;
    Ok(rows.first().and_then(|row| text(row, "value")))
}

/// 写设置项。
pub fn setting_set(p: &Ports<'_>, key: &str, value: &str) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        &[json!(key), json!(value)],
    )?;
    Ok(())
}

/// 装载设置（AI 密钥只回掩码）。
pub fn load_settings(p: &Ports<'_>) -> Result<Settings, PortError> {
    let api_key = setting_get(p, "ai.apiKey")?;
    Ok(Settings {
        ai_enabled: setting_get(p, "ai.enabled")?
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false),
        ai_base_url: setting_get(p, "ai.baseUrl")?.unwrap_or_default(),
        ai_model: setting_get(p, "ai.model")?.unwrap_or_default(),
        ai_api_key_len: api_key
            .as_ref()
            .map(|key| key.chars().count() as u32)
            .unwrap_or(0),
        ai_api_key_tail: api_key.as_deref().map(tail_of).unwrap_or_default(),
        reader_enabled: parse_reader_enabled(setting_get(p, "reader.enabled")?)?,
        refresh_interval_minutes: parse_refresh_interval_minutes(setting_get(
            p,
            "refresh.intervalMinutes",
        )?)?,
        quota: parse_quota_settings(p)?,
    })
}

/// 解析配额设置：键缺失（首装 / 旧版本升级）按默认，非法或越界显性失败。
fn parse_quota_settings(p: &Ports<'_>) -> Result<QuotaSettings, PortError> {
    let default = QuotaSettings::default();
    Ok(QuotaSettings {
        ingest_daily_limit: parse_quota_limit(
            setting_get(p, "quota.ingestDailyLimit")?,
            "quota.ingestDailyLimit",
            quota::MIN_INGEST_DAILY_LIMIT,
            quota::MAX_INGEST_DAILY_LIMIT,
            default.ingest_daily_limit,
        )?,
        today_total_limit: parse_quota_limit(
            setting_get(p, "quota.todayTotalLimit")?,
            "quota.todayTotalLimit",
            quota::MIN_TODAY_TOTAL_LIMIT,
            quota::MAX_TODAY_TOTAL_LIMIT,
            default.today_total_limit,
        )?,
        per_circle_limit: parse_quota_limit(
            setting_get(p, "quota.perCircleLimit")?,
            "quota.perCircleLimit",
            quota::MIN_PER_CIRCLE_LIMIT,
            quota::MAX_PER_CIRCLE_LIMIT,
            default.per_circle_limit,
        )?,
        per_source_limit: parse_quota_limit(
            setting_get(p, "quota.perSourceLimit")?,
            "quota.perSourceLimit",
            quota::MIN_PER_SOURCE_LIMIT,
            quota::MAX_PER_SOURCE_LIMIT,
            default.per_source_limit,
        )?,

    })
}

fn parse_quota_limit(
    raw: Option<String>,
    key: &str,
    min: u32,
    max: u32,
    default: u32,
) -> Result<u32, PortError> {
    let Some(value) = raw else {
        return Ok(default);
    };
    let value = value.trim();
    let limit: u32 = value
        .parse()
        .map_err(|_| storage_failed(format!("{key} must be an integer")))?;
    if !(min..=max).contains(&limit) {
        return Err(storage_failed(format!(
            "{key} is outside the supported range {min}..={max}"
        )));
    }
    Ok(limit)
}

/// 解析正文阅读开关：键缺失（首装 / 旧版本升级）按开启，非法值显性失败。
fn parse_reader_enabled(raw: Option<String>) -> Result<bool, PortError> {
    let Some(value) = raw else {
        return Ok(true);
    };
    let value = value.trim();
    if value == "1" || value.eq_ignore_ascii_case("true") {
        return Ok(true);
    }
    if value == "0" || value.eq_ignore_ascii_case("false") {
        return Ok(false);
    }
    Err(storage_failed(
        "reader.enabled must be one of 1/0/true/false",
    ))
}

/// 解析自动抓取间隔：键缺失（首装 / 旧版本升级）按默认，非法或越界显性失败。
fn parse_refresh_interval_minutes(raw: Option<String>) -> Result<u32, PortError> {
    let Some(value) = raw else {
        return Ok(schedule::DEFAULT_REFRESH_INTERVAL_MINUTES);
    };
    let value = value.trim();
    let minutes: u32 = value
        .parse()
        .map_err(|_| storage_failed("refresh.intervalMinutes must be an integer"))?;
    if !(schedule::MIN_REFRESH_INTERVAL_MINUTES..=schedule::MAX_REFRESH_INTERVAL_MINUTES)
        .contains(&minutes)
    {
        return Err(storage_failed(
            "refresh.intervalMinutes is outside the supported range",
        ));
    }
    Ok(minutes)
}

/// 设置写入值；可选字段为 `None` 表示保持已保存值。
pub struct SettingsWrite<'a> {
    pub ai_enabled: bool,
    pub ai_base_url: &'a str,
    pub ai_model: &'a str,
    pub reader_enabled: Option<bool>,
    pub refresh_interval_minutes: Option<u32>,
    pub quota: Option<&'a QuotaSettings>,
    pub ai_api_key: Option<&'a str>,
}

/// 保存设置并回读生效值。
pub fn save_settings(p: &Ports<'_>, write: &SettingsWrite<'_>) -> Result<Settings, PortError> {
    setting_set(
        p,
        "ai.enabled",
        if write.ai_enabled { "1" } else { "0" },
    )?;
    setting_set(p, "ai.baseUrl", write.ai_base_url.trim())?;
    setting_set(p, "ai.model", write.ai_model.trim())?;
    if let Some(reader_enabled) = write.reader_enabled {
        setting_set(p, "reader.enabled", if reader_enabled { "1" } else { "0" })?;
    }
    if let Some(minutes) = write.refresh_interval_minutes {
        setting_set(p, "refresh.intervalMinutes", &minutes.to_string())?;
    }
    if let Some(quota) = write.quota {
        setting_set(
            p,
            "quota.ingestDailyLimit",
            &quota.ingest_daily_limit.to_string(),
        )?;
        setting_set(
            p,
            "quota.todayTotalLimit",
            &quota.today_total_limit.to_string(),
        )?;
        setting_set(
            p,
            "quota.perCircleLimit",
            &quota.per_circle_limit.to_string(),
        )?;
        setting_set(
            p,
            "quota.perSourceLimit",
            &quota.per_source_limit.to_string(),
        )?;

    }
    if let Some(key) = write.ai_api_key {
        setting_set(p, "ai.apiKey", key.trim())?;
    }
    load_settings(p)
}

/// 读取 AI 密钥明文（**只允许用于构造请求头**）。
pub fn ai_api_key(p: &Ports<'_>) -> Result<Option<String>, PortError> {
    Ok(setting_get(p, "ai.apiKey")?.filter(|v| !v.trim().is_empty()))
}

fn tail_of(raw: &str) -> String {
    let chars: Vec<char> = raw.chars().collect();
    if chars.len() <= 4 {
        return String::new();
    }
    chars[chars.len() - 4..].iter().collect()
}

// ==================== 圈子 ====================

/// 全部圈子（含源计数）。
pub fn load_circles(p: &Ports<'_>) -> Result<Vec<Circle>, PortError> {
    let rows = p.db.query(
        "SELECT c.id, c.name, c.weight, c.sort_order, c.created_at,
                (SELECT COUNT(*) FROM sources s WHERE s.circle_id = c.id) AS source_count
         FROM circles c
         ORDER BY c.sort_order, c.created_at, c.id",
    )?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            Some(Circle {
                id: text(row, "id")?,
                name: text(row, "name")?,
                weight: real(row, "weight").unwrap_or(1.0),
                sort_order: int(row, "sort_order").unwrap_or(0),
                created_at: int(row, "created_at").unwrap_or(0),
                source_count: int(row, "source_count").unwrap_or(0) as u32,
            })
        })
        .collect())
}

/// 插入圈子。
pub fn insert_circle(
    p: &Ports<'_>,
    id: &str,
    name: &str,
    weight: f64,
    sort_order: i64,
    now_ms: i64,
) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT INTO circles (id, name, weight, sort_order, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        &[json!(id), json!(name), json!(weight), json!(sort_order), json!(now_ms)],
    )?;
    Ok(())
}

/// 更新圈子（仅权重 / 名称；`sort_order` 保持不变）。
pub fn update_circle(p: &Ports<'_>, id: &str, name: &str, weight: f64) -> Result<(), PortError> {
    p.db.execute_params(
        "UPDATE circles SET name = ?2, weight = ?3 WHERE id = ?1",
        &[json!(id), json!(name), json!(weight)],
    )?;
    Ok(())
}

/// 删除圈子：其下源回到「未分组」，条目保留。
pub fn delete_circle(p: &Ports<'_>, id: &str) -> Result<(), PortError> {
    p.db.execute_params(
        "UPDATE sources SET circle_id = NULL WHERE circle_id = ?1",
        &[json!(id)],
    )?;
    p.db.execute_params("DELETE FROM circles WHERE id = ?1", &[json!(id)])?;
    Ok(())
}

// ==================== 源 ====================

/// 全部源（含状态与凭据存在性）。
pub fn load_sources(p: &Ports<'_>) -> Result<Vec<Source>, PortError> {
    let rows = p.db.query(
        "SELECT s.id, s.name, s.kind, s.url, s.circle_id, s.weight, s.enabled, s.auth_id,
                st.last_fetch_at, st.last_ok_at, st.next_retry_at, st.fail_count,
                st.last_error_kind, st.last_error_detail, st.etag, st.last_modified
         FROM sources s
         LEFT JOIN source_state st ON st.source_id = s.id
         ORDER BY s.created_at, s.id",
    )?;
    let credential_ids = load_credential_ids(p)?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            let kind = text(row, "kind")?;
            let auth_id = text(row, "auth_id");
            Some(Source {
                id: text(row, "id")?,
                name: text(row, "name")?,
                experimental: crate::domain::SourceKind::parse(&kind)
                    .map(|k| k.is_experimental())
                    .unwrap_or(false),
                has_credential: auth_id
                    .as_ref()
                    .map(|id| credential_ids.contains(id))
                    .unwrap_or(false),
                auth_id,
                kind,
                url: text(row, "url")?,
                circle_id: text(row, "circle_id"),
                weight: real(row, "weight").unwrap_or(1.0),
                enabled: flag(row, "enabled"),
                state: SourceState {
                    last_fetch_at: int(row, "last_fetch_at"),
                    last_ok_at: int(row, "last_ok_at"),
                    next_retry_at: int(row, "next_retry_at"),
                    fail_count: int(row, "fail_count").unwrap_or(0) as u32,
                    last_error_kind: text(row, "last_error_kind"),
                    last_error_detail: text(row, "last_error_detail"),
                    etag: text(row, "etag"),
                    last_modified: text(row, "last_modified"),
                },
            })
        })
        .collect())
}

/// 单个源。
pub fn load_source(p: &Ports<'_>, id: &str) -> Result<Option<Source>, PortError> {
    Ok(load_sources(p)?.into_iter().find(|s| s.id == id))
}

/// 插入源（`auth_id` 可为空）。
pub fn insert_source(
    p: &Ports<'_>,
    id: &str,
    name: &str,
    kind: &str,
    url: &str,
    circle_id: Option<&str>,
    weight: f64,
    auth_id: Option<&str>,
    now_ms: i64,
) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT INTO sources (id, circle_id, kind, name, url, weight, enabled, auth_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?8)",
        &[
            json!(id),
            arg_opt(circle_id),
            json!(kind),
            json!(name),
            json!(url),
            json!(weight),
            arg_opt(auth_id),
            json!(now_ms),
        ],
    )?;
    Ok(())
}

/// 更新源（名称 / 地址 / 圈子 / 权重 / 启用 / 凭据）。
pub fn update_source(
    p: &Ports<'_>,
    id: &str,
    name: &str,
    url: &str,
    circle_id: Option<&str>,
    weight: f64,
    enabled: bool,
    auth_id: Option<&str>,
    now_ms: i64,
) -> Result<(), PortError> {
    p.db.execute_params(
        "UPDATE sources
            SET name = ?2, url = ?3, circle_id = ?4, weight = ?5, enabled = ?6,
                auth_id = ?7, updated_at = ?8
          WHERE id = ?1",
        &[
            json!(id),
            json!(name),
            json!(url),
            arg_opt(circle_id),
            json!(weight),
            json!(if enabled { 1 } else { 0 }),
            arg_opt(auth_id),
            json!(now_ms),
        ],
    )?;
    Ok(())
}

/// 删除源：其来源归属一并删除（条目本身保留，可能仍有其它来源）。
pub fn delete_source(p: &Ports<'_>, id: &str) -> Result<(), PortError> {
    p.db.execute_params(
        "DELETE FROM item_origins WHERE source_id = ?1",
        &[json!(id)],
    )?;
    p.db.execute_params(
        "DELETE FROM source_state WHERE source_id = ?1",
        &[json!(id)],
    )?;
    p.db.execute_params("DELETE FROM fetch_log WHERE source_id = ?1", &[json!(id)])?;
    p.db.execute_params("DELETE FROM sources WHERE id = ?1", &[json!(id)])?;
    Ok(())
}

/// 写抓取结果到 `source_state`。
#[allow(clippy::too_many_arguments)]
pub fn save_source_state(
    p: &Ports<'_>,
    source_id: &str,
    last_fetch_at: i64,
    last_ok_at: Option<i64>,
    next_retry_at: Option<i64>,
    fail_count: u32,
    error_kind: Option<&str>,
    error_detail: Option<&str>,
    etag: Option<&str>,
    last_modified: Option<&str>,
) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT INTO source_state
            (source_id, last_fetch_at, last_ok_at, next_retry_at, fail_count,
             last_error_kind, last_error_detail, etag, last_modified)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(source_id) DO UPDATE SET
            last_fetch_at = excluded.last_fetch_at,
            last_ok_at = COALESCE(excluded.last_ok_at, source_state.last_ok_at),
            next_retry_at = excluded.next_retry_at,
            fail_count = excluded.fail_count,
            last_error_kind = excluded.last_error_kind,
            last_error_detail = excluded.last_error_detail,
            etag = COALESCE(excluded.etag, source_state.etag),
            last_modified = COALESCE(excluded.last_modified, source_state.last_modified)",
        &[
            json!(source_id),
            json!(last_fetch_at),
            arg_opt_num(last_ok_at),
            arg_opt_num(next_retry_at),
            json!(fail_count),
            arg_opt(error_kind),
            arg_opt(error_detail),
            arg_opt(etag),
            arg_opt(last_modified),
        ],
    )?;
    Ok(())
}

// ==================== 抓取日志 ====================

/// 写一条抓取日志。
#[allow(clippy::too_many_arguments)]
pub fn insert_fetch_log(
    p: &Ports<'_>,
    source_id: &str,
    started_at: i64,
    duration_ms: i64,
    ok: bool,
    http_status: Option<u16>,
    kind: Option<&str>,
    item_count: u32,
    quota_dropped: u32,
) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT INTO fetch_log (source_id, started_at, duration_ms, ok, http_status, error_kind, item_count, quota_dropped)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        &[
            json!(source_id),
            json!(started_at),
            json!(duration_ms),
            json!(if ok { 1 } else { 0 }),
            arg_opt_num(http_status.map(i64::from)),
            arg_opt(kind),
            json!(item_count),
            json!(quota_dropped),
        ],
    )?;
    Ok(())
}

/// 最近抓取记录（含源名，按源过滤可选）。
pub fn load_fetch_log(
    p: &Ports<'_>,
    source_id: Option<&str>,
    limit: usize,
) -> Result<Vec<FetchLogEntry>, PortError> {
    let limit = limit.clamp(1, FETCH_LOG_PER_SOURCE as usize);
    let rows = match source_id {
        Some(id) => p.db.query_params(
            &format!(
                "SELECT f.id, f.source_id, COALESCE(s.name, f.source_id) AS source_name,
                        f.started_at, f.duration_ms, f.ok, f.http_status, f.error_kind, f.item_count,
                        f.quota_dropped
                   FROM fetch_log f LEFT JOIN sources s ON s.id = f.source_id
                  WHERE f.source_id = ?1
                  ORDER BY f.id DESC LIMIT {limit}"
            ),
            &[json!(id)],
        )?,
        None => p.db.query(&format!(
            "SELECT f.id, f.source_id, COALESCE(s.name, f.source_id) AS source_name,
                    f.started_at, f.duration_ms, f.ok, f.http_status, f.error_kind, f.item_count,
                    f.quota_dropped
               FROM fetch_log f LEFT JOIN sources s ON s.id = f.source_id
              ORDER BY f.id DESC LIMIT {limit}"
        ))?,
    };
    Ok(rows
        .iter()
        .filter_map(|row| {
            Some(FetchLogEntry {
                id: int(row, "id")?,
                source_id: text(row, "source_id")?,
                source_name: text(row, "source_name").unwrap_or_default(),
                started_at: int(row, "started_at").unwrap_or(0),
                duration_ms: int(row, "duration_ms").unwrap_or(0),
                ok: flag(row, "ok"),
                http_status: int(row, "http_status").map(|v| v as u16),
                error_kind: text(row, "error_kind"),
                item_count: int(row, "item_count").map(|v| v as u32),
                quota_dropped: int(row, "quota_dropped").unwrap_or(0).max(0) as u32,
            })
        })
        .collect())
}

// ==================== 条目 ====================

/// 窗口内新增条目数（按首次抓到时间；走 `idx_items_seen`）。
pub fn count_new_since(p: &Ports<'_>, since_ms: i64) -> Result<u32, PortError> {
    let rows = p.db.query_params(
        "SELECT COUNT(*) AS total FROM items WHERE first_seen_at >= ?1",
        &[json!(since_ms)],
    )?;
    Ok(rows
        .first()
        .and_then(|row| int(row, "total"))
        .unwrap_or(0)
        .max(0) as u32)
}

/// 窗口内因配额丢弃的条目数（按抓取轮次累计）。
pub fn sum_dropped_since(p: &Ports<'_>, since_ms: i64) -> Result<u32, PortError> {
    let rows = p.db.query_params(
        "SELECT COALESCE(SUM(quota_dropped), 0) AS total FROM fetch_log WHERE started_at >= ?1",
        &[json!(since_ms)],
    )?;
    Ok(rows
        .first()
        .and_then(|row| int(row, "total"))
        .unwrap_or(0)
        .max(0) as u32)
}

/// 视图取数用的条目行（未算权重）。
pub struct ItemRow {
    pub item: Item,
    pub favorited_at: Option<i64>,
}

/// 读窗口内的条目（含已读 / 收藏态）。
pub fn load_items(
    p: &Ports<'_>,
    since_ms: Option<i64>,
    favorite_only: bool,
) -> Result<Vec<ItemRow>, PortError> {
    let sql = if favorite_only {
        "SELECT i.id, i.canonical_url, i.title, i.summary, i.published_at, i.first_seen_at,
                i.lang, i.author, i.raw_url,
                st.read_at, st.favorited_at
           FROM items i
           JOIN item_state st ON st.item_id = i.id
          WHERE st.favorited_at IS NOT NULL
          ORDER BY st.favorited_at DESC
          LIMIT 500"
            .to_string()
    } else {
        let since = since_ms.unwrap_or(0);
        format!(
            "SELECT i.id, i.canonical_url, i.title, i.summary, i.published_at, i.first_seen_at,
                    i.lang, i.author, i.raw_url,
                    st.read_at, st.favorited_at
               FROM items i
               LEFT JOIN item_state st ON st.item_id = i.id
              WHERE i.first_seen_at >= {since}
              ORDER BY i.first_seen_at DESC
              LIMIT 500"
        )
    };
    let rows = p.db.query(&sql)?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            Some(ItemRow {
                item: Item {
                    id: text(row, "id")?,
                    title: text(row, "title")?,
                    url: text(row, "canonical_url")?,
                    summary: text(row, "summary"),
                    published_at: int(row, "published_at").unwrap_or(0),
                    first_seen_at: int(row, "first_seen_at").unwrap_or(0),
                    lang: text(row, "lang"),
                    author: text(row, "author"),
                    source_id: String::new(),
                    source_name: String::new(),
                    circle_id: None,
                    circle_name: String::new(),
                    read: int(row, "read_at").is_some(),
                    favorite: int(row, "favorited_at").is_some(),
                    favorited_at: int(row, "favorited_at"),
                    origin_count: 0,
                    score: 0.0,
                    origins: Vec::new(),
                },
                favorited_at: int(row, "favorited_at"),
            })
        })
        .collect())
}

/// 按条目 id 列表读来源归属。
pub fn load_origins(p: &Ports<'_>, item_ids: &[String]) -> Result<Vec<Origin>, PortError> {
    Ok(load_origins_grouped(p, item_ids)?
        .into_iter()
        .map(|(_, origin)| origin)
        .collect())
}

/// 按条目 id 列表读来源归属，并按条目分组。
pub fn load_origins_grouped(
    p: &Ports<'_>,
    item_ids: &[String],
) -> Result<Vec<(String, Origin)>, PortError> {
    if item_ids.is_empty() {
        return Ok(Vec::new());
    }
    let list = item_ids
        .iter()
        .map(|id| lit(id))
        .collect::<Vec<_>>()
        .join(", ");
    let rows = p.db.query(&format!(
        "SELECT o.item_id, o.source_id, o.raw_url, o.source_title, o.published_at,
                COALESCE(s.name, o.source_id) AS source_name
           FROM item_origins o
           LEFT JOIN sources s ON s.id = o.source_id
          WHERE o.item_id IN ({list})
          ORDER BY o.item_id, o.rowid"
    ))?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            Some((
                text(row, "item_id")?,
                Origin {
                    source_id: text(row, "source_id")?,
                    source_name: text(row, "source_name").unwrap_or_default(),
                    raw_url: text(row, "raw_url")?,
                    source_title: text(row, "source_title"),
                    published_at: int(row, "published_at"),
                },
            ))
        })
        .collect())
}

/// 单条信息条（含全部来源归属）。
pub fn load_item(p: &Ports<'_>, item_id: &str) -> Result<Option<(Item, Vec<Origin>)>, PortError> {
    let rows = p.db.query_params(
        "SELECT i.id, i.canonical_url, i.title, i.summary, i.published_at, i.first_seen_at,
                i.lang, i.author, st.read_at, st.favorited_at
           FROM items i LEFT JOIN item_state st ON st.item_id = i.id
          WHERE i.id = ?1",
        &[json!(item_id)],
    )?;
    let Some(row) = rows.first() else {
        return Ok(None);
    };
    let origins = load_origins(p, &[item_id.to_string()])?;
    let primary = origins.first();
    let item = Item {
        id: text(row, "id").unwrap_or_default(),
        title: text(row, "title").unwrap_or_default(),
        url: text(row, "canonical_url").unwrap_or_default(),
        summary: text(row, "summary"),
        published_at: int(row, "published_at").unwrap_or(0),
        first_seen_at: int(row, "first_seen_at").unwrap_or(0),
        lang: text(row, "lang"),
        author: text(row, "author"),
        source_id: primary.map(|o| o.source_id.clone()).unwrap_or_default(),
        source_name: primary.map(|o| o.source_name.clone()).unwrap_or_default(),
        circle_id: None,
        circle_name: String::new(),
        read: int(row, "read_at").is_some(),
        favorite: int(row, "favorited_at").is_some(),
        favorited_at: int(row, "favorited_at"),
        origin_count: origins.len() as u32,
        score: 0.0,
        origins,
    };
    let origins = item.origins.clone();
    Ok(Some((item, origins)))
}

/// 插入信息条。
pub fn insert_item(p: &Ports<'_>, item: &Item, raw_url: &str) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT OR IGNORE INTO items
            (id, canonical_url, title, summary, published_at, first_seen_at, lang, author, raw_url)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        &[
            json!(item.id),
            json!(item.url),
            json!(item.title),
            arg_opt(item.summary.as_deref()),
            json!(item.published_at),
            json!(item.first_seen_at),
            arg_opt(item.lang.as_deref()),
            arg_opt(item.author.as_deref()),
            json!(raw_url),
        ],
    )?;
    Ok(())
}

/// 追加来源归属（`raw_url` 原样保存，用于详情页「各来源原始链接」）。
pub fn insert_origin(
    p: &Ports<'_>,
    item_id: &str,
    source_id: &str,
    raw_url: &str,
    source_title: Option<&str>,
    published_at: Option<i64>,
) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT OR IGNORE INTO item_origins (item_id, source_id, raw_url, source_title, published_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        &[
            json!(item_id),
            json!(source_id),
            json!(raw_url),
            arg_opt(source_title),
            arg_opt_num(published_at),
        ],
    )?;
    Ok(())
}

/// 同源最近条目（标题指纹去重与来源归属存在性检查用）。
pub fn load_source_recent(
    p: &Ports<'_>,
    source_id: &str,
    since_ms: i64,
) -> Result<Vec<(String, String, String)>, PortError> {
    let rows = p.db.query_params(
        &format!(
            "SELECT i.id, i.title, o.raw_url
               FROM items i JOIN item_origins o ON o.item_id = i.id
              WHERE o.source_id = ?1 AND i.first_seen_at >= {since_ms}
              ORDER BY i.first_seen_at DESC LIMIT 200"
        ),
        &[json!(source_id)],
    )?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            Some((
                text(row, "id")?,
                text(row, "title")?,
                text(row, "raw_url").unwrap_or_default(),
            ))
        })
        .collect())
}

/// 批量查询已存在的条目 id（id 由归一化地址派生，命中即同地址）。
pub fn existing_item_ids(p: &Ports<'_>, ids: &[String]) -> Result<Vec<String>, PortError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let list = ids.iter().map(|id| lit(id)).collect::<Vec<_>>().join(", ");
    let rows =
        p.db.query(&format!("SELECT id FROM items WHERE id IN ({list})"))?;
    Ok(rows.iter().filter_map(|row| text(row, "id")).collect())
}

/// 已读 / 未读。
pub fn set_read(p: &Ports<'_>, item_id: &str, read: bool, now_ms: i64) -> Result<(), PortError> {
    if read {
        p.db.execute_params(
            "INSERT INTO item_state (item_id, read_at) VALUES (?1, ?2)
             ON CONFLICT(item_id) DO UPDATE SET read_at = COALESCE(item_state.read_at, excluded.read_at)",
            &[json!(item_id), json!(now_ms)],
        )?;
    } else {
        p.db.execute_params(
            "INSERT INTO item_state (item_id, read_at) VALUES (?1, NULL)
             ON CONFLICT(item_id) DO UPDATE SET read_at = NULL",
            &[json!(item_id)],
        )?;
    }
    Ok(())
}

/// 收藏 / 取消收藏。
pub fn set_favorite(
    p: &Ports<'_>,
    item_id: &str,
    favorite: bool,
    now_ms: i64,
) -> Result<(), PortError> {
    if favorite {
        p.db.execute_params(
            "INSERT INTO item_state (item_id, favorited_at) VALUES (?1, ?2)
             ON CONFLICT(item_id) DO UPDATE SET favorited_at = COALESCE(item_state.favorited_at, excluded.favorited_at)",
            &[json!(item_id), json!(now_ms)],
        )?;
    } else {
        p.db.execute_params(
            "INSERT INTO item_state (item_id, favorited_at) VALUES (?1, NULL)
             ON CONFLICT(item_id) DO UPDATE SET favorited_at = NULL",
            &[json!(item_id)],
        )?;
    }
    // 收藏状态是权威，归档是派生标记；派生写失败可被下次阅读校正。
    mark_archived(p, item_id, favorite)?;
    Ok(())
}

/// 写 AI 摘要（只补空，不覆盖更好的原文摘要由调用方决定）。
pub fn save_item_summary(p: &Ports<'_>, item_id: &str, summary: &str) -> Result<(), PortError> {
    p.db.execute_params(
        "UPDATE items SET summary = ?2 WHERE id = ?1",
        &[json!(item_id), json!(summary)],
    )?;
    Ok(())
}

/// 搜索（标题 / 摘要 LIKE，最近优先）。
pub fn search_items(
    p: &Ports<'_>,
    keyword: &str,
    limit: usize,
) -> Result<Vec<(Item, Vec<Origin>)>, PortError> {
    let pattern = format!("%{}%", keyword.replace('%', "").replace('\'', ""));
    let limit = limit.clamp(1, 50);
    let rows = p.db.query_params(
        &format!(
            "SELECT i.id, i.canonical_url, i.title, i.summary, i.published_at, i.first_seen_at,
                    i.lang, i.author, st.read_at, st.favorited_at
               FROM items i LEFT JOIN item_state st ON st.item_id = i.id
              WHERE i.title LIKE ?1 OR COALESCE(i.summary, '') LIKE ?1
              ORDER BY i.published_at DESC LIMIT {limit}"
        ),
        &[json!(pattern)],
    )?;
    let mut out = Vec::new();
    for row in rows {
        let Some(id) = text(&row, "id") else { continue };
        let origins = load_origins(p, &[id.clone()])?;
        let primary = origins.first();
        out.push((
            Item {
                id,
                title: text(&row, "title").unwrap_or_default(),
                url: text(&row, "canonical_url").unwrap_or_default(),
                summary: text(&row, "summary"),
                published_at: int(&row, "published_at").unwrap_or(0),
                first_seen_at: int(&row, "first_seen_at").unwrap_or(0),
                lang: text(&row, "lang"),
                author: text(&row, "author"),
                source_id: primary.map(|o| o.source_id.clone()).unwrap_or_default(),
                source_name: primary.map(|o| o.source_name.clone()).unwrap_or_default(),
                circle_id: None,
                circle_name: String::new(),
                read: int(&row, "read_at").is_some(),
                favorite: int(&row, "favorited_at").is_some(),
                favorited_at: int(&row, "favorited_at"),
                origin_count: origins.len() as u32,
                score: 0.0,
                origins,
            },
            Vec::new(),
        ));
    }
    Ok(out)
}

/// 已读条目 id 清单（导出用）。
pub fn load_read_flags(p: &Ports<'_>) -> Result<Vec<String>, PortError> {
    let rows =
        p.db.query("SELECT item_id FROM item_state WHERE read_at IS NOT NULL ORDER BY item_id")?;
    Ok(rows.iter().filter_map(|row| text(row, "item_id")).collect())
}

/// 收藏条目 id 清单（导出用）。
pub fn load_favorite_flags(p: &Ports<'_>) -> Result<Vec<String>, PortError> {
    let rows = p
        .db
        .query("SELECT item_id FROM item_state WHERE favorited_at IS NOT NULL ORDER BY item_id")?;
    Ok(rows.iter().filter_map(|row| text(row, "item_id")).collect())
}

/// 单条是否已收藏（订阅流正文落库时决定是否直接归档）。
pub fn is_favorite(p: &Ports<'_>, item_id: &str) -> Result<bool, PortError> {
    let rows = p.db.query_params(
        "SELECT 1 AS hit FROM item_state WHERE item_id = ?1 AND favorited_at IS NOT NULL",
        &[json!(item_id)],
    )?;
    Ok(!rows.is_empty())
}

// ==================== 正文副本 ====================

/// `item_content` 的一行（`blocks` 已解析；失败行 blocks 为空）。
#[derive(Debug, Clone, PartialEq)]
pub struct ContentRow {
    pub item_id: String,
    pub state: ReaderState,
    pub blocks: Vec<ContentBlock>,
    pub text_length: u32,
    pub bytes: u64,
    pub fetched_at: i64,
    pub last_attempt_at: i64,
    pub last_attempt_kind: Option<String>,
    pub error_kind: Option<String>,
    pub error_detail: Option<String>,
    pub truncated: bool,
    pub archived: bool,
}

fn storage_failed(detail: impl Into<String>) -> PortError {
    PortError::with_detail(error_kind::STORAGE_FAILED, detail)
}

/// 读一条正文副本。非法状态或损坏的 blocks JSON 一律显性失败，不回落为空正文。
pub fn load_content(p: &Ports<'_>, item_id: &str) -> Result<Option<ContentRow>, PortError> {
    let rows = p.db.query_params(
        "SELECT item_id, state, blocks_json, text_length, bytes, fetched_at,
                last_attempt_at, last_attempt_kind, error_kind, error_detail,
                truncated, archived
           FROM item_content WHERE item_id = ?1",
        &[json!(item_id)],
    )?;
    let Some(row) = rows.first() else {
        return Ok(None);
    };
    let state = match text(row, "state").as_deref() {
        Some("ready") => ReaderState::Ready,
        Some("failed") => ReaderState::Failed,
        other => {
            return Err(storage_failed(format!(
                "item_content has invalid state: {other:?}"
            )))
        }
    };
    let blocks = if state == ReaderState::Ready {
        let raw = text(row, "blocks_json")
            .ok_or_else(|| storage_failed("ready content has no blocks_json"))?;
        serde_json::from_str::<Vec<ContentBlock>>(&raw)
            .map_err(|e| storage_failed(format!("invalid blocks_json: {e}")))?
    } else {
        Vec::new()
    };
    Ok(Some(ContentRow {
        item_id: text(row, "item_id").unwrap_or_else(|| item_id.to_string()),
        state,
        blocks,
        text_length: int(row, "text_length").unwrap_or(0).max(0) as u32,
        bytes: int(row, "bytes").unwrap_or(0).max(0) as u64,
        fetched_at: int(row, "fetched_at").unwrap_or(0),
        last_attempt_at: int(row, "last_attempt_at").unwrap_or(0),
        last_attempt_kind: text(row, "last_attempt_kind"),
        error_kind: text(row, "error_kind"),
        error_detail: text(row, "error_detail"),
        truncated: flag(row, "truncated"),
        archived: flag(row, "archived"),
    }))
}

/// 正文成功写入 SQL。
///
/// 宿主 execute 会拒绝首 / 末 token 是事务控制词的语句；`CASE … END` 必须留在
/// 语句中间，末尾保留普通赋值，否则会被误判为裸 `END`。
const SAVE_READY_CONTENT_SQL: &str = "INSERT INTO item_content
        (item_id, state, blocks_json, text_length, bytes, fetched_at,
         last_attempt_at, last_attempt_kind, error_kind, error_detail,
         truncated, archived)
     VALUES (?1, 'ready', ?2, ?3, ?4, ?5, ?5, NULL, NULL, NULL, ?6, ?7)
     ON CONFLICT(item_id) DO UPDATE SET
        archived = CASE
            WHEN item_content.archived = 1 OR excluded.archived = 1 THEN 1
            ELSE 0
        END,
        state = 'ready',
        blocks_json = excluded.blocks_json,
        text_length = excluded.text_length,
        bytes = excluded.bytes,
        fetched_at = excluded.fetched_at,
        last_attempt_at = excluded.last_attempt_at,
        last_attempt_kind = NULL,
        error_kind = NULL,
        error_detail = NULL,
        truncated = excluded.truncated";

/// 正文失败写入 SQL（末尾同样是普通赋值）。
const SAVE_FAILED_CONTENT_SQL: &str = "INSERT INTO item_content
        (item_id, state, blocks_json, text_length, bytes, fetched_at,
         last_attempt_at, last_attempt_kind, error_kind, error_detail,
         truncated, archived)
     VALUES (?1, 'failed', NULL, 0, 0, ?2, ?2, ?3, ?3, ?4, 0, 0)
     ON CONFLICT(item_id) DO UPDATE SET
        fetched_at = CASE
            WHEN item_content.state = 'failed' THEN excluded.fetched_at
            ELSE item_content.fetched_at
        END,
        error_kind = CASE
            WHEN item_content.state = 'failed' THEN excluded.error_kind
            ELSE item_content.error_kind
        END,
        error_detail = CASE
            WHEN item_content.state = 'failed' THEN excluded.error_detail
            ELSE item_content.error_detail
        END,
        last_attempt_at = excluded.last_attempt_at,
        last_attempt_kind = excluded.last_attempt_kind";

/// 写一条成功的正文副本；`bytes` 与 `text_length` 由块序列计算，返回写入字节数。
pub fn save_ready_content(
    p: &Ports<'_>,
    item_id: &str,
    blocks: &[ContentBlock],
    fetched_at: i64,
    truncated: bool,
    archived: bool,
) -> Result<u64, PortError> {
    let blocks_json = serde_json::to_string(blocks)
        .map_err(|e| storage_failed(format!("serialize content blocks: {e}")))?;
    let bytes = blocks_json.len() as u64;
    let text_length: u32 = blocks
        .iter()
        .map(|block| block.text.chars().count())
        .sum::<usize>()
        .min(u32::MAX as usize) as u32;
    p.db.execute_params(
        SAVE_READY_CONTENT_SQL,
        &[
            json!(item_id),
            json!(blocks_json),
            json!(text_length),
            json!(bytes),
            json!(fetched_at),
            json!(if truncated { 1 } else { 0 }),
            json!(if archived { 1 } else { 0 }),
        ],
    )?;
    Ok(bytes)
}

/// 记录一次失败尝试。已有 `ready` 正文时只更新尝试信息，保留旧正文与 `archived`。
pub fn save_failed_content(
    p: &Ports<'_>,
    item_id: &str,
    kind: &str,
    detail: Option<&str>,
    attempt_at: i64,
) -> Result<(), PortError> {
    p.db.execute_params(
        SAVE_FAILED_CONTENT_SQL,
        &[
            json!(item_id),
            json!(attempt_at),
            json!(kind),
            arg_opt(detail),
        ],
    )?;
    Ok(())
}

/// 设置归档标记；无正文行时是 no-op。
pub fn mark_archived(p: &Ports<'_>, item_id: &str, archived: bool) -> Result<(), PortError> {
    p.db.execute_params(
        "UPDATE item_content SET archived = ?2 WHERE item_id = ?1",
        &[json!(item_id), json!(if archived { 1 } else { 0 })],
    )?;
    Ok(())
}

/// 一次聚合返回四数：非归档条数 / 字节，归档条数 / 字节。
pub fn reader_stats(p: &Ports<'_>) -> Result<ReaderStats, PortError> {
    let rows = p.db.query(
        "SELECT
            COALESCE(SUM(CASE WHEN archived = 0 THEN 1 ELSE 0 END), 0) AS cached_count,
            COALESCE(SUM(CASE WHEN archived = 0 THEN bytes ELSE 0 END), 0) AS cached_bytes,
            COALESCE(SUM(CASE WHEN archived = 1 THEN 1 ELSE 0 END), 0) AS archived_count,
            COALESCE(SUM(CASE WHEN archived = 1 THEN bytes ELSE 0 END), 0) AS archived_bytes
           FROM item_content",
    )?;
    let row = rows.first();
    Ok(ReaderStats {
        cached_count: row
            .and_then(|value| int(value, "cached_count"))
            .unwrap_or(0)
            .max(0) as u32,
        cached_bytes: row
            .and_then(|value| int(value, "cached_bytes"))
            .unwrap_or(0)
            .max(0) as u64,
        archived_count: row
            .and_then(|value| int(value, "archived_count"))
            .unwrap_or(0)
            .max(0) as u32,
        archived_bytes: row
            .and_then(|value| int(value, "archived_bytes"))
            .unwrap_or(0)
            .max(0) as u64,
    })
}

/// 全部正文的字节总量。
pub fn sum_content_bytes(p: &Ports<'_>) -> Result<u64, PortError> {
    let rows =
        p.db.query("SELECT COALESCE(SUM(bytes), 0) AS total FROM item_content")?;
    Ok(rows
        .first()
        .and_then(|row| int(row, "total"))
        .unwrap_or(0)
        .max(0) as u64)
}

/// 清除正文；统计与删除使用同一过滤条件。
pub fn clear_content(p: &Ports<'_>, mode: ClearMode) -> Result<ClearedStats, PortError> {
    let filter = mode.where_clause();
    let rows = p.db.query(&format!(
        "SELECT COUNT(*) AS removed, COALESCE(SUM(bytes), 0) AS bytes
           FROM item_content WHERE {filter}"
    ))?;
    let removed = rows
        .first()
        .and_then(|row| int(row, "removed"))
        .unwrap_or(0)
        .max(0) as u32;
    let bytes = rows
        .first()
        .and_then(|row| int(row, "bytes"))
        .unwrap_or(0)
        .max(0) as u64;
    p.db.execute(&format!("DELETE FROM item_content WHERE {filter}"))?;
    Ok(ClearedStats { removed, bytes })
}

/// 按 `fetched_at` 从旧到新删除非归档正文，直到总量不超过软上限。
///
/// 归档正文永不自动删除；达到上限时返回剩余总量，由调用方决定拒绝新写入。
pub fn evict_oldest_unarchived(p: &Ports<'_>, limit_bytes: u64) -> Result<u64, PortError> {
    evict_oldest_unarchived_except(p, limit_bytes, None)
}

/// 同上，但保留指定条目的正文（用于「本次要覆盖的旧正文」）。
pub fn evict_oldest_unarchived_except(
    p: &Ports<'_>,
    limit_bytes: u64,
    keep_item_id: Option<&str>,
) -> Result<u64, PortError> {
    let mut total = sum_content_bytes(p)?;
    if total <= limit_bytes {
        return Ok(total);
    }
    let rows = p.db.query(
        "SELECT item_id, bytes FROM item_content
          WHERE archived = 0
          ORDER BY fetched_at ASC, item_id ASC",
    )?;
    for row in rows {
        if total <= limit_bytes {
            break;
        }
        let Some(item_id) = text(&row, "item_id") else {
            continue;
        };
        if keep_item_id == Some(item_id.as_str()) {
            continue;
        }
        let bytes = int(&row, "bytes").unwrap_or(0).max(0) as u64;
        p.db.execute_params(
            "DELETE FROM item_content WHERE item_id = ?1 AND archived = 0",
            &[json!(item_id)],
        )?;
        total = total.saturating_sub(bytes);
    }
    sum_content_bytes(p)
}

// ==================== 清理 ====================

/// 30 天清理：非收藏条目、孤儿来源归属、过期抓取日志、每源日志上限。
pub fn cleanup(p: &Ports<'_>, now_ms: i64) -> Result<u32, PortError> {
    let cutoff = now_ms - RETENTION_DAYS * 86_400_000;

    p.db.execute_params(
        "DELETE FROM item_content
          WHERE item_id IN (
              SELECT id FROM items
               WHERE first_seen_at < ?1
                 AND id NOT IN (SELECT item_id FROM item_state WHERE favorited_at IS NOT NULL)
          )",
        &[json!(cutoff)],
    )?;
    let removed = p.db.execute_params(
        "DELETE FROM items
          WHERE first_seen_at < ?1
            AND id NOT IN (SELECT item_id FROM item_state WHERE favorited_at IS NOT NULL)",
        &[json!(cutoff)],
    )?;
    p.db.execute("DELETE FROM item_origins WHERE item_id NOT IN (SELECT id FROM items)")?;
    p.db.execute("DELETE FROM item_content WHERE item_id NOT IN (SELECT id FROM items)")?;
    p.db.execute_params(
        "DELETE FROM fetch_log WHERE started_at < ?1",
        &[json!(cutoff)],
    )?;
    for source in load_sources(p)? {
        trim_fetch_log(p, &source.id)?;
    }
    Ok(removed.max(0) as u32)
}

/// 每源抓取日志裁剪到 200 行。
pub fn trim_fetch_log(p: &Ports<'_>, source_id: &str) -> Result<(), PortError> {
    p.db.execute_params(
        &format!(
            "DELETE FROM fetch_log
              WHERE source_id = ?1
                AND id NOT IN (SELECT id FROM fetch_log WHERE source_id = ?1
                                ORDER BY id DESC LIMIT {FETCH_LOG_PER_SOURCE})"
        ),
        &[json!(source_id)],
    )?;
    Ok(())
}

// ==================== 凭据 ====================

/// 凭据清单（只有掩码）。
pub fn list_credentials(p: &Ports<'_>) -> Result<Vec<CredentialSummary>, PortError> {
    let rows = p.db.query(
        "SELECT id, kind, label, secret_json, created_at, updated_at FROM credentials ORDER BY created_at",
    )?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            let secret_json = text(row, "secret_json").unwrap_or_default();
            let secret: crate::adapters::AuthSecret =
                serde_json::from_str(&secret_json).unwrap_or_default();
            let raw = secret
                .cookie
                .as_deref()
                .or(secret.bearer.as_deref())
                .unwrap_or("");
            Some(CredentialSummary {
                id: text(row, "id")?,
                kind: text(row, "kind").unwrap_or_default(),
                label: text(row, "label").unwrap_or_default(),
                tail: tail_of(raw),
                len: raw.chars().count() as u32,
                created_at: int(row, "created_at").unwrap_or(0),
                updated_at: int(row, "updated_at").unwrap_or(0),
            })
        })
        .collect())
}

fn load_credential_ids(p: &Ports<'_>) -> Result<Vec<String>, PortError> {
    let rows = p.db.query("SELECT id FROM credentials")?;
    Ok(rows.iter().filter_map(|row| text(row, "id")).collect())
}

/// 读取凭据明文（**只允许适配器构造请求头使用**）。
pub fn load_credential_secret(
    p: &Ports<'_>,
    id: &str,
) -> Result<Option<crate::adapters::AuthSecret>, PortError> {
    let rows = p.db.query_params(
        "SELECT secret_json FROM credentials WHERE id = ?1",
        &[json!(id)],
    )?;
    let Some(row) = rows.first() else {
        return Ok(None);
    };
    let raw = text(row, "secret_json").unwrap_or_default();
    Ok(Some(serde_json::from_str(&raw).unwrap_or_default()))
}

/// 已保存凭据的 kind 集合（热榜平台据此判断「是否配置过登录态」）。
pub fn credential_kinds(p: &Ports<'_>) -> Result<Vec<String>, PortError> {
    let rows = p.db.query("SELECT DISTINCT kind FROM credentials ORDER BY kind")?;
    Ok(rows.iter().filter_map(|row| text(row, "kind")).collect())
}

/// 按 kind 取最近更新的凭据明文（热榜平台不绑定具体 source）。
pub fn load_credential_secret_by_kind(
    p: &Ports<'_>,
    kind: &str,
) -> Result<Option<crate::adapters::AuthSecret>, PortError> {
    let rows = p.db.query_params(
        "SELECT secret_json FROM credentials WHERE kind = ?1
         ORDER BY updated_at DESC, id DESC LIMIT 1",
        &[json!(kind)],
    )?;
    let Some(row) = rows.first() else {
        return Ok(None);
    };
    let raw = text(row, "secret_json").unwrap_or_default();
    Ok(Some(serde_json::from_str(&raw).unwrap_or_default()))
}

/// 保存凭据（插入或覆盖）。
pub fn save_credential(
    p: &Ports<'_>,
    id: &str,
    kind: &str,
    label: &str,
    secret_json: &str,
    now_ms: i64,
) -> Result<(), PortError> {
    p.db.execute_params(
        "INSERT INTO credentials (id, kind, label, secret_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(id) DO UPDATE SET
            kind = excluded.kind, label = excluded.label,
            secret_json = excluded.secret_json, updated_at = excluded.updated_at",
        &[
            json!(id),
            json!(kind),
            json!(label),
            json!(secret_json),
            json!(now_ms),
        ],
    )?;
    Ok(())
}

/// 删除凭据（引用它的源把 `auth_id` 清空，抓取会显性报「缺凭据」）。
pub fn delete_credential(p: &Ports<'_>, id: &str, now_ms: i64) -> Result<(), PortError> {
    p.db.execute_params(
        "UPDATE sources SET auth_id = NULL, updated_at = ?2 WHERE auth_id = ?1",
        &[json!(id), json!(now_ms)],
    )?;
    p.db.execute_params("DELETE FROM credentials WHERE id = ?1", &[json!(id)])?;
    Ok(())
}

// ==================== 热榜快照 ====================

/// 一个平台的最近快照与失败状态。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HotBoardRow {
    pub provider: String,
    pub entries: Vec<HotEntry>,
    pub fetched_at: i64,
    pub failed_at: Option<i64>,
    pub error_kind: Option<String>,
    pub error_detail: Option<String>,
}

/// 读取平台快照；无记录返回 `None`。
pub fn load_hot_board(p: &Ports<'_>, provider: &str) -> Result<Option<HotBoardRow>, PortError> {
    let rows = p.db.query_params(
        "SELECT provider, entries_json, fetched_at, failed_at, error_kind, error_detail
         FROM hot_board WHERE provider = ?1",
        &[json!(provider)],
    )?;
    let Some(row) = rows.into_iter().next() else {
        return Ok(None);
    };
    let raw = text(&row, "entries_json").unwrap_or_else(|| "[]".to_string());
    let entries: Vec<HotEntry> = serde_json::from_str(&raw).map_err(|error| {
        PortError::with_detail(
            error_kind::STORAGE_FAILED,
            format!("hot board {provider} entries are not valid JSON: {error}"),
        )
    })?;
    Ok(Some(HotBoardRow {
        provider: text(&row, "provider").unwrap_or_else(|| provider.to_string()),
        entries,
        fetched_at: int(&row, "fetched_at").unwrap_or(0),
        failed_at: int(&row, "failed_at"),
        error_kind: text(&row, "error_kind").filter(|value| !value.is_empty()),
        error_detail: text(&row, "error_detail").filter(|value| !value.is_empty()),
    }))
}

/// 覆盖平台快照并清除失败状态。
pub fn save_hot_board_success(
    p: &Ports<'_>,
    provider: &str,
    entries: &[HotEntry],
    now_ms: i64,
) -> Result<(), PortError> {
    let raw = serde_json::to_string(entries).map_err(|error| {
        PortError::with_detail(
            error_kind::STORAGE_FAILED,
            format!("hot board {provider} entries serialize failed: {error}"),
        )
    })?;
    p.db.execute_params(
        "INSERT OR REPLACE INTO hot_board
            (provider, entries_json, fetched_at, failed_at, error_kind, error_detail)
         VALUES (?1, ?2, ?3, NULL, NULL, NULL)",
        &[json!(provider), json!(raw), json!(now_ms)],
    )?;
    Ok(())
}

/// 记录一次失败；保留旧快照，只更新失败状态。
pub fn save_hot_board_failure(
    p: &Ports<'_>,
    provider: &str,
    now_ms: i64,
    kind: &str,
    detail: &str,
) -> Result<(), PortError> {
    let updated = p.db.execute_params(
        "UPDATE hot_board SET failed_at = ?2, error_kind = ?3, error_detail = ?4
         WHERE provider = ?1",
        &[json!(provider), json!(now_ms), json!(kind), json!(detail)],
    )?;
    if updated == 0 {
        p.db.execute_params(
            "INSERT INTO hot_board
                (provider, entries_json, fetched_at, failed_at, error_kind, error_detail)
             VALUES (?1, '[]', 0, ?2, ?3, ?4)",
            &[json!(provider), json!(now_ms), json!(kind), json!(detail)],
        )?;
    }
    Ok(())
}

// ==================== 默认数据 ====================

/// 默认数据版本；新增内置圈子或源时递增。
const SEED_VERSION: i64 = 4;

/// 版本 2 新增的内置圈子与源：升级时只补这些，不复活用户删掉的旧默认项。
const SEED_V2_CIRCLES: [&str; 1] = ["circle-china"];
const SEED_V2_SOURCES: [&str; 4] = ["src-chinanews", "src-jiemian", "src-ithome", "src-sspai"];

/// 版本 3 新增的中文源；只补当前仍在更新的订阅流。
const SEED_V3_SOURCES: [&str; 5] = [
    "src-36kr",
    "src-tmtpost",
    "src-ifanr",
    "src-qbitai",
    "src-infoq-cn",
];

/// 版本 4 新增的网页列表源：用 HTTP 抓取服务端渲染的新闻列表。
const SEED_V4_SOURCES: [&str; 2] = ["src-thepaper", "src-people"];

fn seed_version(p: &Ports<'_>) -> Result<i64, PortError> {
    Ok(meta_get(p, "seeded")?
        .and_then(|raw| raw.parse::<i64>().ok())
        .unwrap_or(0))
}

/// 是否已经播种到当前版本。
pub fn defaults_seeded(p: &Ports<'_>) -> Result<bool, PortError> {
    Ok(seed_version(p)? >= SEED_VERSION)
}

/// 播种默认圈子与内置源：首次激活全量播种，版本升级只补新增项。
pub fn seed_defaults(p: &Ports<'_>, now_ms: i64) -> Result<bool, PortError> {
    let version = seed_version(p)?;
    if version >= SEED_VERSION {
        return Ok(false);
    }
    let circles = default_circles();
    if version == 0 {
        for (order, (id, name)) in circles.iter().enumerate() {
            insert_circle(p, id, name, 1.0, order as i64, now_ms)?;
        }
        for source in default_sources() {
            insert_source(
                p,
                source.id,
                source.name,
                source.kind,
                source.url,
                default_circle_id(source.circle),
                source.weight,
                None,
                now_ms,
            )?;
        }
    } else {
        let add_v2 = version < 2;
        let add_v3 = version < 3;
        let add_v4 = version < 4;
        if add_v2 {
            for (order, (id, name)) in circles.iter().enumerate() {
                if SEED_V2_CIRCLES.contains(id) && !circle_exists(p, id)? {
                    insert_circle(p, id, name, 1.0, order as i64, now_ms)?;
                }
            }
        }
        for source in default_sources() {
            let is_v2 = SEED_V2_SOURCES.contains(&source.id);
            let is_v3 = SEED_V3_SOURCES.contains(&source.id);
            let is_v4 = SEED_V4_SOURCES.contains(&source.id);
            if !((is_v2 && add_v2) || (is_v3 && add_v3) || (is_v4 && add_v4)) {
                continue;
            }
            if source_exists(p, source.id)? || source_url_exists(p, source.url)? {
                continue;
            }
            insert_source(
                p,
                source.id,
                source.name,
                source.kind,
                source.url,
                default_circle_id(source.circle),
                source.weight,
                None,
                now_ms,
            )?;
        }
    }
    meta_set(p, "seeded", &SEED_VERSION.to_string())?;
    Ok(true)
}

/// 圈子键 → 内置圈子 id。
fn default_circle_id(key: &str) -> Option<&'static str> {
    match key {
        "tech" => Some("circle-tech"),
        "world" => Some("circle-world"),
        "china" => Some("circle-china"),
        _ => None,
    }
}

fn circle_exists(p: &Ports<'_>, id: &str) -> Result<bool, PortError> {
    Ok(!p
        .db
        .query_params("SELECT id FROM circles WHERE id = ?1", &[json!(id)])?
        .is_empty())
}

fn source_exists(p: &Ports<'_>, id: &str) -> Result<bool, PortError> {
    Ok(!p
        .db
        .query_params("SELECT id FROM sources WHERE id = ?1", &[json!(id)])?
        .is_empty())
}

/// 地址已存在（用户手动加过同一订阅流）时不再补种。
fn source_url_exists(p: &Ports<'_>, url: &str) -> Result<bool, PortError> {
    Ok(!p
        .db
        .query_params("SELECT id FROM sources WHERE url = ?1", &[json!(url)])?
        .is_empty())
}

/// 默认圈子（id, 名称）。
pub fn default_circles() -> Vec<(&'static str, &'static str)> {
    // 国内优先：新装用户的圈子筛选顺序与「中文为主」的默认内容一致。
    vec![
        ("circle-china", "国内"),
        ("circle-tech", "科技"),
        ("circle-world", "国际"),
    ]
}

/// 内置源定义。
#[derive(Debug, Clone, Copy)]
pub struct DefaultSource {
    pub id: &'static str,
    pub name: &'static str,
    pub kind: &'static str,
    /// 圈子键（`tech` / `world` / `china`），不是圈子 id。
    pub circle: &'static str,
    pub url: &'static str,
    /// 首次播种权重。中文源高于国际源，让新装的「今日」以中文内容为主；
    /// 升级只影响新增源，不改变用户已经调过的权重。
    pub weight: f64,
}

/// 默认源列表。
///
/// 只预置当前仍在更新的原生订阅流。中文源权重高于国际源，且 36氪 / 钛媒体 /
/// 爱范儿在订阅流里自带较长正文，`content:encoded` 或长 HTML 描述会直接落成
/// 本机正文；其余中文源仍可按需抓原文。
pub fn default_sources() -> Vec<DefaultSource> {
    vec![
        DefaultSource {
            id: "src-hn-top",
            name: "Hacker News Top",
            kind: "hn",
            circle: "tech",
            url: "https://hacker-news.firebaseio.com/v0/topstories.json",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-github-trending",
            name: "GitHub Trending",
            kind: "github-trending",
            circle: "tech",
            url: "https://github.com/trending",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-reddit-worldnews",
            name: "Reddit r/worldnews",
            kind: "reddit",
            circle: "world",
            url: "https://www.reddit.com/r/worldnews/hot.json",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-bbc-world",
            name: "BBC World",
            kind: "rss",
            circle: "world",
            url: "https://feeds.bbci.co.uk/news/world/rss.xml",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-verge",
            name: "The Verge",
            kind: "rss",
            circle: "tech",
            url: "https://www.theverge.com/rss/index.xml",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-guardian-world",
            name: "The Guardian World",
            kind: "rss",
            circle: "world",
            url: "https://www.theguardian.com/world/rss",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-yt-kurzgesagt",
            name: "Kurzgesagt",
            kind: "youtube-rss",
            circle: "tech",
            url: "https://www.youtube.com/channel/UCsXVk37bltHxD1rDPwtNM8Q",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-yt-veritasium",
            name: "Veritasium",
            kind: "youtube-rss",
            circle: "tech",
            url: "https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-yt-ted",
            name: "TED",
            kind: "youtube-rss",
            circle: "tech",
            url: "https://www.youtube.com/channel/UCAuUUnT6oDeKwE6v1NGQxug",
            weight: 1.0,
        },
        DefaultSource {
            id: "src-chinanews",
            name: "中国新闻网",
            kind: "rss",
            circle: "china",
            url: "https://www.chinanews.com.cn/rss/scroll-news.xml",
            weight: 1.3,
        },
        DefaultSource {
            id: "src-jiemian",
            name: "界面新闻",
            kind: "rss",
            circle: "china",
            url: "https://a.jiemian.com/index.php?m=article&a=rss",
            weight: 1.2,
        },
        DefaultSource {
            id: "src-people",
            name: "人民网",
            kind: "html-list",
            circle: "china",
            url: "https://www.people.com.cn/",
            weight: 1.4,
        },
        DefaultSource {
            id: "src-thepaper",
            name: "澎湃新闻·时事",
            kind: "html-list",
            circle: "china",
            url: "https://www.thepaper.cn/channel_25950",
            weight: 1.35,
        },
        DefaultSource {
            id: "src-ithome",
            name: "IT之家",
            kind: "rss",
            circle: "tech",
            url: "https://www.ithome.com/rss/",
            weight: 1.2,
        },
        DefaultSource {
            id: "src-sspai",
            name: "少数派",
            kind: "rss",
            circle: "tech",
            url: "https://sspai.com/feed",
            weight: 1.2,
        },
        DefaultSource {
            id: "src-36kr",
            name: "36氪",
            kind: "rss",
            circle: "tech",
            url: "https://www.36kr.com/feed",
            weight: 1.2,
        },
        DefaultSource {
            id: "src-tmtpost",
            name: "钛媒体",
            kind: "rss",
            circle: "tech",
            url: "https://www.tmtpost.com/rss.xml",
            weight: 1.2,
        },
        DefaultSource {
            id: "src-ifanr",
            name: "爱范儿",
            kind: "rss",
            circle: "tech",
            url: "https://www.ifanr.com/feed",
            weight: 1.2,
        },
        DefaultSource {
            id: "src-qbitai",
            name: "量子位",
            kind: "rss",
            circle: "tech",
            url: "https://www.qbitai.com/feed",
            weight: 1.2,
        },
        DefaultSource {
            id: "src-infoq-cn",
            name: "InfoQ 中国",
            kind: "rss",
            circle: "tech",
            url: "https://www.infoq.cn/feed",
            weight: 1.1,
        },
    ]
}

// ==================== 工具 ====================

/// SQL 字符串字面量（IN 列表用；单引号翻倍）。
pub fn lit(raw: &str) -> String {
    format!("'{}'", raw.replace('\'', "''"))
}

/// `Option<&str>` → 参数（None = NULL）。
fn arg_opt(value: Option<&str>) -> Value {
    match value {
        Some(v) => json!(v),
        None => Value::Null,
    }
}

fn arg_opt_num(value: Option<i64>) -> Value {
    match value {
        Some(v) => json!(v),
        None => Value::Null,
    }
}

/// 「未分组」伪圈子的展示名。
pub fn ungrouped_name() -> &'static str {
    "未分组"
}

/// 伪圈子 id（前端沿用同一常量）。
pub fn ungrouped_id() -> &'static str {
    UNGROUPED_CIRCLE_ID
}

/// 参数错误（供上层构造一致的错误码）。
pub fn invalid(detail: impl Into<String>) -> PortError {
    PortError::with_detail(error_kind::INVALID_ARGUMENT, detail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sql_literal_escapes_quotes() {
        assert_eq!(lit("a'b"), "'a''b'");
    }

    #[test]
    fn schema_covers_every_documented_table() {
        let joined = SCHEMA.join("\n");
        for table in [
            "meta",
            "circles",
            "sources",
            "source_state",
            "items",
            "item_origins",
            "item_state",
            "credentials",
            "settings",
            "fetch_log",
            "item_content",
            "hot_board",
        ] {
            assert!(
                joined.contains(&format!("CREATE TABLE IF NOT EXISTS {table}")),
                "缺表 {table}"
            );
        }
        assert!(joined.contains("CREATE INDEX IF NOT EXISTS idx_items_published"));
        assert!(joined.contains("CREATE INDEX IF NOT EXISTS idx_fetchlog_source"));
        assert!(joined.contains("CREATE INDEX IF NOT EXISTS idx_fetchlog_started"));
        assert!(joined.contains("CREATE INDEX IF NOT EXISTS idx_item_content_fetched"));
        assert!(joined.contains("CREATE INDEX IF NOT EXISTS idx_item_content_archived"));
        assert!(joined.contains("config_json TEXT"));
        assert!(joined.contains("quota_dropped INTEGER NOT NULL DEFAULT 0"));
    }

    mod schema_tests {
        use super::*;

        use crate::test_support::TestPorts;
        use serde_json::json;

        fn migrated(now_ms: i64) -> TestPorts {
            let test = TestPorts::new(now_ms);
            migrate(&test.ports()).expect("schema migrates");
            test
        }

        fn columns(p: &Ports<'_>, table: &str) -> Vec<String> {
            p.db.query(&format!("PRAGMA table_info({table})"))
                .expect("table info reads")
                .iter()
                .filter_map(|row| row.get("name").and_then(Value::as_str).map(str::to_string))
                .collect()
        }

        #[test]
        fn migration_creates_new_columns_and_index() {
            let test = migrated(0);
            let p = test.ports();
            assert!(columns(&p, "fetch_log").contains(&"quota_dropped".to_string()));
            assert!(columns(&p, "sources").contains(&"config_json".to_string()));
            let indexes =
                p.db.query("PRAGMA index_list(fetch_log)")
                    .expect("index list reads");
            assert!(
                indexes
                    .iter()
                    .any(|row| row.get("name").and_then(Value::as_str)
                        == Some("idx_fetchlog_started"))
            );
        }

        #[test]
        fn old_database_without_quota_columns_upgrades_idempotently() {
            let test = TestPorts::new(0);
            let p = test.ports();
            p.db.execute(
                "CREATE TABLE sources (id TEXT PRIMARY KEY, circle_id TEXT, kind TEXT NOT NULL,
                     name TEXT NOT NULL, url TEXT NOT NULL, weight REAL NOT NULL DEFAULT 1.0,
                     enabled INTEGER NOT NULL DEFAULT 1, auth_id TEXT,
                     created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
            )
            .expect("old sources table creates");
            p.db.execute(
                "CREATE TABLE fetch_log (id INTEGER PRIMARY KEY AUTOINCREMENT,
                     source_id TEXT NOT NULL, started_at INTEGER NOT NULL,
                     duration_ms INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL,
                     http_status INTEGER, error_kind TEXT, item_count INTEGER)",
            )
            .expect("old fetch_log table creates");
            migrate(&p).expect("upgrade runs");
            migrate(&p).expect("upgrade is idempotent");
            assert!(columns(&p, "fetch_log").contains(&"quota_dropped".to_string()));
            assert!(columns(&p, "sources").contains(&"config_json".to_string()));

            p.db.execute_params(
                "INSERT INTO fetch_log (source_id, started_at, ok, item_count)
                     VALUES (?1, ?2, 1, 3)",
                &[json!("src-old"), json!(1_000)],
            )
            .expect("old row inserts");
            assert_eq!(sum_dropped_since(&p, 0).expect("sum reads"), 0);
        }

        #[test]
        fn load_origins_grouped_follows_insertion_order() {
            let test = migrated(0);
            let p = test.ports();
            for (index, source) in ["s-third", "s-first", "s-second"].iter().enumerate() {
                insert_origin(
                    &p,
                    "item-1",
                    source,
                    &format!("https://example.com/{source}/{index}"),
                    None,
                    None,
                )
                .expect("origin inserts");
            }

            let first = load_origins_grouped(&p, &["item-1".to_string()]).expect("origins load");
            let second = load_origins_grouped(&p, &["item-1".to_string()]).expect("origins load");
            let order = |rows: &[(String, Origin)]| {
                rows.iter()
                    .map(|(_, origin)| origin.source_id.clone())
                    .collect::<Vec<_>>()
            };
            assert_eq!(
                order(&first),
                vec![
                    "s-third".to_string(),
                    "s-first".to_string(),
                    "s-second".to_string()
                ],
                "归属顺序必须等于插入顺序"
            );
            assert_eq!(order(&first), order(&second), "两次查询顺序逐字一致");
        }

        #[test]
        fn count_new_since_counts_window_and_empty_table_is_zero() {
            let test = migrated(0);
            let p = test.ports();
            assert_eq!(count_new_since(&p, 0).expect("empty table"), 0);
            for (id, seen) in [("a", 100), ("b", 200), ("c", 300)] {
                p.db.execute_params(
                    "INSERT INTO items
                            (id, canonical_url, title, published_at, first_seen_at, raw_url)
                         VALUES (?1, ?2, ?1, ?3, ?3, ?2)",
                    &[
                        json!(id),
                        json!(format!("https://example.com/{id}")),
                        json!(seen),
                    ],
                )
                .expect("item inserts");
            }
            assert_eq!(count_new_since(&p, 200).expect("inclusive window"), 2);
            assert_eq!(count_new_since(&p, 301).expect("after window"), 0);
        }

        #[test]
        fn sum_dropped_since_respects_window_and_defaults_to_zero() {
            let test = migrated(0);
            let p = test.ports();
            assert_eq!(sum_dropped_since(&p, 0).expect("empty table"), 0);
            insert_fetch_log(&p, "src-a", 100, 10, true, None, None, 1, 5).expect("log a");
            insert_fetch_log(&p, "src-a", 200, 10, true, None, None, 1, 7).expect("log b");
            assert_eq!(sum_dropped_since(&p, 0).expect("all"), 12);
            assert_eq!(sum_dropped_since(&p, 150).expect("window"), 7);
            assert_eq!(sum_dropped_since(&p, 201).expect("after"), 0);
        }

        #[test]
        fn fetch_log_round_trips_quota_dropped() {
            let test = migrated(0);
            let p = test.ports();
            insert_fetch_log(&p, "src-a", 100, 10, true, None, None, 4, 9).expect("log writes");
            let entries = load_fetch_log(&p, None, 10).expect("log loads");
            assert_eq!(entries.len(), 1);
            assert_eq!(entries[0].quota_dropped, 9);
            assert_eq!(entries[0].item_count, Some(4));
        }
    }

    #[test]
    fn schema_is_single_statement_per_entry() {
        // 宿主 execute 只执行单条语句：分号只允许出现在结尾，且没有跨表脚本
        for sql in SCHEMA {
            let trimmed = sql.trim();
            let semicolons = trimmed.matches(';').count();
            assert!(semicolons == 0, "不要写分号结尾以外的多语句: {trimmed}");
        }
    }

    #[test]
    fn content_upserts_do_not_trip_host_transaction_guard() {
        // 宿主按首 / 末 token 拒绝裸事务控制；CASE … END 不能落在语句末尾。
        for sql in [SAVE_READY_CONTENT_SQL, SAVE_FAILED_CONTENT_SQL] {
            let first = sql
                .split_whitespace()
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();
            let last = sql
                .split_whitespace()
                .next_back()
                .unwrap_or("")
                .to_ascii_lowercase();
            for token in [first, last] {
                assert!(
                    !["begin", "commit", "end", "rollback", "savepoint", "release"]
                        .contains(&token.as_str()),
                    "SQL 首 / 末 token 不能是事务控制词：{token}"
                );
            }
        }
    }

    #[test]
    fn default_sources_cover_all_documented_kinds_except_experimental() {
        let kinds: Vec<&str> = default_sources().iter().map(|s| s.kind).collect();
        for kind in ["hn", "reddit", "github-trending", "rss", "youtube-rss", "html-list"] {
            assert!(kinds.contains(&kind), "缺默认源种类 {kind}");
        }
        assert!(
            !kinds.contains(&"x-graphql"),
            "实验性源不预置（需要用户自备凭据）"
        );
    }

    #[test]
    fn default_circles_have_stable_ids() {
        let ids: Vec<&str> = default_circles().iter().map(|c| c.0).collect();
        assert_eq!(ids, vec!["circle-china", "circle-tech", "circle-world"]);
    }

    #[test]
    fn fresh_seed_includes_chinese_sources_and_domestic_circle() {
        let test = crate::test_support::TestPorts::new(0);
        let p = test.ports();
        migrate(&p).expect("schema migrates");
        assert!(seed_defaults(&p, 1_000).expect("seeds"));

        let sources = load_sources(&p).expect("sources load");
        for id in SEED_V2_SOURCES
            .iter()
            .chain(SEED_V3_SOURCES.iter())
            .chain(SEED_V4_SOURCES.iter())
        {
            assert!(
                sources.iter().any(|source| source.id == *id),
                "缺中文默认源 {id}"
            );
        }
        let chinanews = sources
            .iter()
            .find(|source| source.id == "src-chinanews")
            .expect("chinanews seeded");
        let bbc = sources
            .iter()
            .find(|source| source.id == "src-bbc-world")
            .expect("bbc seeded");
        assert!(
            chinanews.weight > bbc.weight,
            "新装默认权重应让中文源排在国际源之前"
        );
        let domestic = load_circles(&p)
            .expect("circles load")
            .into_iter()
            .find(|circle| circle.id == "circle-china")
            .expect("domestic circle exists");
        assert_eq!(domestic.name, "国内");
        assert!(defaults_seeded(&p).expect("version check"));
        assert!(
            !seed_defaults(&p, 2_000).expect("idempotent"),
            "已到当前版本不再播种"
        );
    }

    #[test]
    fn version_one_upgrade_adds_only_new_defaults() {
        let test = crate::test_support::TestPorts::new(0);
        let p = test.ports();
        migrate(&p).expect("schema migrates");
        insert_circle(&p, "circle-tech", "科技", 1.0, 0, 0).expect("old circle");
        insert_source(
            &p,
            "src-bbc-world",
            "BBC World",
            "rss",
            "https://feeds.bbci.co.uk/news/world/rss.xml",
            None,
            1.0,
            None,
            0,
        )
        .expect("old source");
        meta_set(&p, "seeded", "1").expect("old version");

        assert!(seed_defaults(&p, 1_000).expect("upgrade seeds"));

        let sources = load_sources(&p).expect("sources load");
        assert!(sources.iter().any(|source| source.id == "src-chinanews"));
        assert!(sources.iter().any(|source| source.id == "src-jiemian"));
        for id in SEED_V3_SOURCES.iter().chain(SEED_V4_SOURCES.iter()) {
            assert!(
                sources.iter().any(|source| source.id == *id),
                "v1 直升当前版本应补齐中文源 {id}"
            );
        }
        assert!(
            !sources.iter().any(|source| source.id == "src-verge"),
            "升级不复活用户已删除的旧默认源"
        );
        assert!(load_circles(&p)
            .expect("circles load")
            .iter()
            .any(|circle| circle.id == "circle-china"));
        assert!(defaults_seeded(&p).expect("version check"));
    }

    #[test]
    fn version_two_upgrade_adds_only_v3_and_v4_sources() {
        let test = crate::test_support::TestPorts::new(0);
        let p = test.ports();
        migrate(&p).expect("schema migrates");
        insert_circle(&p, "circle-china", "国内", 1.0, 0, 0).expect("old circle");
        meta_set(&p, "seeded", "2").expect("v2 version");

        assert!(seed_defaults(&p, 1_000).expect("upgrade seeds"));

        let sources = load_sources(&p).expect("sources load");
        for id in SEED_V3_SOURCES.iter().chain(SEED_V4_SOURCES.iter()) {
            assert!(
                sources.iter().any(|source| source.id == *id),
                "v2 升当前版本缺中文源 {id}"
            );
        }
        assert!(
            !sources.iter().any(|source| source.id == "src-hn-top"),
            "升级不得复活 v1 默认源"
        );
        assert!(defaults_seeded(&p).expect("version check"));
    }

    #[test]
    fn version_three_upgrade_adds_only_v4_sources() {
        let test = crate::test_support::TestPorts::new(0);
        let p = test.ports();
        migrate(&p).expect("schema migrates");
        insert_circle(&p, "circle-china", "国内", 1.0, 0, 0).expect("old circle");
        meta_set(&p, "seeded", "3").expect("v3 version");

        assert!(seed_defaults(&p, 1_000).expect("upgrade seeds"));

        let sources = load_sources(&p).expect("sources load");
        for id in SEED_V4_SOURCES {
            assert!(
                sources.iter().any(|source| source.id == id),
                "v3 升 v4 缺网页列表源 {id}"
            );
        }
        assert!(
            !sources.iter().any(|source| source.id == "src-36kr"),
            "升级不得复活 v3 默认源"
        );
        assert!(defaults_seeded(&p).expect("version check"));
    }

    #[test]
    fn default_web_list_sources_use_builtin_html_list_kind() {
        let sources = default_sources();
        let people = sources
            .iter()
            .find(|source| source.id == "src-people")
            .expect("people seeded");
        assert_eq!(people.kind, "html-list");
        assert_eq!(people.circle, "china");
        assert_eq!(people.url, "https://www.people.com.cn/");
        let thepaper = sources
            .iter()
            .find(|source| source.id == "src-thepaper")
            .expect("thepaper seeded");
        assert_eq!(thepaper.kind, "html-list");
        assert_eq!(thepaper.circle, "china");
        assert_eq!(thepaper.url, "https://www.thepaper.cn/channel_25950");
    }

    #[test]
    fn upgrade_skips_chinese_source_when_url_already_present() {
        let test = crate::test_support::TestPorts::new(0);
        let p = test.ports();
        migrate(&p).expect("schema migrates");
        insert_circle(&p, "circle-tech", "科技", 1.0, 0, 0).expect("old circle");
        insert_source(
            &p,
            "src-user-sspai",
            "我订阅的少数派",
            "rss",
            "https://sspai.com/feed",
            None,
            1.0,
            None,
            0,
        )
        .expect("user source");
        meta_set(&p, "seeded", "1").expect("old version");

        assert!(seed_defaults(&p, 1_000).expect("upgrade seeds"));

        let sources = load_sources(&p).expect("sources load");
        assert_eq!(
            sources
                .iter()
                .filter(|source| source.url == "https://sspai.com/feed")
                .count(),
            1,
            "同一订阅流不重复补种"
        );
        assert!(
            sources.iter().any(|source| source.id == "src-ithome"),
            "其它中文源仍补齐"
        );
    }

    #[test]
    fn tail_of_returns_last_four_chars_only() {
        assert_eq!(tail_of("abcdefgh"), "efgh");
        assert_eq!(tail_of("abc"), "");
        assert_eq!(tail_of(""), "");
    }

    mod content_tests {
        use super::*;
        use crate::domain::{
            error_kind, BlockKind, ClearMode, ContentBlock, ReaderState, SettingsPatch,
        };
        use crate::engine;
        use crate::ports::DbPort;
        use crate::test_support::TestPorts;
        use serde_json::json;

        fn ports(now_ms: i64) -> TestPorts {
            let test = TestPorts::new(now_ms);
            migrate(&test.ports()).expect("schema migrates");
            test
        }

        fn paragraph(text: &str) -> ContentBlock {
            ContentBlock {
                kind: BlockKind::Paragraph,
                level: None,
                text: text.to_string(),
            }
        }

        fn insert_item_row(test: &TestPorts, id: &str, first_seen_at: i64) {
            test.db
                .execute_params(
                    "INSERT INTO items (id, canonical_url, title, published_at, first_seen_at, raw_url)
                     VALUES (?1, ?2, ?3, ?4, ?4, ?2)",
                    &[
                        json!(id),
                        json!(format!("https://example.com/{id}")),
                        json!(format!("title {id}")),
                        json!(first_seen_at),
                    ],
                )
                .expect("item inserts");
        }

        fn favorite(test: &TestPorts, item_id: &str, at: i64) {
            test.db
                .execute_params(
                    "INSERT INTO item_state (item_id, favorited_at) VALUES (?1, ?2)",
                    &[json!(item_id), json!(at)],
                )
                .expect("favorite inserts");
        }

        #[test]
        fn migration_runs_twice_and_records_current_version() {
            let test = ports(0);
            let p = test.ports();
            migrate(&p).expect("second migrate is idempotent");
            assert_eq!(
                meta_get(&p, "schema_version")
                    .expect("version reads")
                    .as_deref(),
                Some("4")
            );
        }

        #[test]
        fn ready_content_round_trips_bytes_and_text_length() {
            let test = ports(1_000);
            let p = test.ports();
            let blocks = vec![
                ContentBlock {
                    kind: BlockKind::Heading,
                    level: Some(2),
                    text: "标题".into(),
                },
                paragraph("第一段中文内容"),
            ];
            let saved = save_ready_content(&p, "item-1", &blocks, 1_000, false, false)
                .expect("content saves");
            let expected = serde_json::to_string(&blocks).expect("blocks serialize");
            assert_eq!(saved, expected.len() as u64);

            let row = load_content(&p, "item-1")
                .expect("content loads")
                .expect("row exists");
            assert_eq!(row.state, ReaderState::Ready);
            assert_eq!(row.blocks, blocks);
            assert_eq!(row.text_length, "标题第一段中文内容".chars().count() as u32);
            assert_eq!(row.fetched_at, 1_000);
            assert_eq!(row.last_attempt_at, 1_000);
            assert!(!row.archived);
            assert!(!row.truncated);
        }

        #[test]
        fn failed_attempt_keeps_existing_ready_content() {
            let test = ports(1_000);
            let p = test.ports();
            let blocks = vec![paragraph("可读正文")];
            save_ready_content(&p, "item-1", &blocks, 1_000, false, true).expect("ready saves");
            save_failed_content(&p, "item-1", error_kind::NET_FAILED, Some("timeout"), 2_000)
                .expect("failure records");

            let row = load_content(&p, "item-1")
                .expect("content loads")
                .expect("row exists");
            assert_eq!(row.state, ReaderState::Ready);
            assert_eq!(row.blocks, blocks);
            assert_eq!(row.fetched_at, 1_000);
            assert_eq!(row.last_attempt_at, 2_000);
            assert_eq!(
                row.last_attempt_kind.as_deref(),
                Some(error_kind::NET_FAILED)
            );
            assert_eq!(row.error_kind, None);
            assert!(row.archived);
        }

        #[test]
        fn failed_without_ready_writes_failed_row() {
            let test = ports(1_000);
            let p = test.ports();
            save_failed_content(
                &p,
                "item-1",
                error_kind::EXTRACT_NO_CONTENT,
                Some("no article"),
                3_000,
            )
            .expect("failure saves");

            let row = load_content(&p, "item-1")
                .expect("content loads")
                .expect("row exists");
            assert_eq!(row.state, ReaderState::Failed);
            assert!(row.blocks.is_empty());
            assert_eq!(row.fetched_at, 3_000);
            assert_eq!(row.last_attempt_at, 3_000);
            assert_eq!(
                row.error_kind.as_deref(),
                Some(error_kind::EXTRACT_NO_CONTENT)
            );
            assert_eq!(row.error_detail.as_deref(), Some("no article"));
        }

        #[test]
        fn invalid_blocks_json_is_a_storage_failure() {
            let test = ports(1_000);
            let p = test.ports();
            save_ready_content(&p, "item-1", &[paragraph("正文")], 1_000, false, false)
                .expect("ready saves");
            test.db
                .execute_params(
                    "UPDATE item_content SET blocks_json = ?1 WHERE item_id = ?2",
                    &[json!("not-json"), json!("item-1")],
                )
                .expect("corrupts row");

            let error = load_content(&p, "item-1").expect_err("corruption must fail");
            assert_eq!(error.code(), error_kind::STORAGE_FAILED);
        }

        #[test]
        fn stats_and_clear_use_the_same_scope() {
            let test = ports(1_000);
            let p = test.ports();
            save_ready_content(&p, "cached", &[paragraph("abc")], 1_000, false, false)
                .expect("cached saves");
            save_ready_content(&p, "archived", &[paragraph("de")], 1_000, false, true)
                .expect("archived saves");

            let stats = reader_stats(&p).expect("stats read");
            assert_eq!(stats.cached_count, 1);
            assert_eq!(stats.archived_count, 1);
            assert!(stats.cached_bytes > 0);
            assert!(stats.archived_bytes > 0);

            let cleared = clear_content(&p, ClearMode::Unarchived).expect("cache clears");
            assert_eq!(cleared.removed, stats.cached_count);
            assert_eq!(cleared.bytes, stats.cached_bytes);
            assert!(load_content(&p, "cached").expect("loads").is_none());
            assert!(load_content(&p, "archived").expect("loads").is_some());

            let stats = reader_stats(&p).expect("stats read");
            assert_eq!(stats.cached_count, 0);
            assert_eq!(stats.archived_count, 1);
        }

        #[test]
        fn clearing_all_content_does_not_touch_favorites() {
            let test = ports(1_000);
            let p = test.ports();
            insert_item_row(&test, "item-1", 1_000);
            favorite(&test, "item-1", 1_000);
            save_ready_content(&p, "item-1", &[paragraph("正文")], 1_000, false, true)
                .expect("ready saves");

            let cleared = clear_content(&p, ClearMode::All).expect("all clears");
            assert_eq!(cleared.removed, 1);
            assert!(load_content(&p, "item-1").expect("loads").is_none());
            assert_eq!(
                load_favorite_flags(&p).expect("favorites read"),
                vec!["item-1".to_string()]
            );
        }

        #[test]
        fn favorite_links_archive_and_unfavorite_keeps_content() {
            let test = ports(1_000);
            let p = test.ports();
            insert_item_row(&test, "item-1", 1_000);
            save_ready_content(&p, "item-1", &[paragraph("正文")], 1_000, false, false)
                .expect("ready saves");

            set_favorite(&p, "item-1", true, 2_000).expect("favorite");
            let row = load_content(&p, "item-1")
                .expect("loads")
                .expect("row exists");
            assert!(row.archived);
            assert_eq!(test.fetch.calls(), 0, "收藏不得触发抓取");

            set_favorite(&p, "item-1", false, 3_000).expect("unfavorite");
            let row = load_content(&p, "item-1")
                .expect("loads")
                .expect("row exists");
            assert!(!row.archived);
            assert_eq!(row.state, ReaderState::Ready);
            assert_eq!(row.blocks, vec![paragraph("正文")]);
        }

        #[test]
        fn cleanup_deletes_content_with_expired_items_and_keeps_favorites() {
            let now = 1_000_000_000_000;
            let old = now - (RETENTION_DAYS + 1) * 86_400_000;
            let test = ports(now);
            let p = test.ports();
            insert_item_row(&test, "old-free", old);
            insert_item_row(&test, "old-favorite", old);
            insert_item_row(&test, "fresh", now);
            favorite(&test, "old-favorite", old);
            for id in ["old-free", "old-favorite", "fresh"] {
                save_ready_content(
                    &p,
                    id,
                    &[paragraph("正文")],
                    old,
                    false,
                    id == "old-favorite",
                )
                .expect("content saves");
            }

            cleanup(&p, now).expect("cleanup runs");

            assert!(load_content(&p, "old-free").expect("loads").is_none());
            assert!(load_content(&p, "old-favorite").expect("loads").is_some());
            assert!(load_content(&p, "fresh").expect("loads").is_some());
            let orphans = test
                .db
                .query(
                    "SELECT item_id FROM item_content
                      WHERE item_id NOT IN (SELECT id FROM items)",
                )
                .expect("orphans query");
            assert!(orphans.is_empty(), "不得残留孤儿正文: {orphans:?}");
        }

        #[test]
        fn cleanup_deletes_content_before_items_even_if_item_delete_fails() {
            let now = 1_000_000_000_000;
            let old = now - (RETENTION_DAYS + 1) * 86_400_000;
            let test = ports(now);
            let p = test.ports();
            insert_item_row(&test, "old-free", old);
            save_ready_content(&p, "old-free", &[paragraph("正文")], old, false, false)
                .expect("content saves");

            test.db.fail_on("DELETE FROM items");
            let error = cleanup(&p, now).expect_err("item deletion fails");
            assert_eq!(error.code(), error_kind::STORAGE_FAILED);
            assert!(
                load_content(&p, "old-free").expect("loads").is_none(),
                "正文必须先于条目删除"
            );
        }

        #[test]
        fn eviction_only_removes_unarchived_content() {
            let test = ports(1_000);
            let p = test.ports();
            save_ready_content(&p, "cached", &[paragraph("aaa")], 1_000, false, false)
                .expect("cached saves");
            save_ready_content(&p, "archived", &[paragraph("bbb")], 1_000, false, true)
                .expect("archived saves");

            let remaining = evict_oldest_unarchived(&p, 0).expect("eviction runs");
            assert!(load_content(&p, "cached").expect("loads").is_none());
            let archived = load_content(&p, "archived")
                .expect("loads")
                .expect("row exists");
            assert!(archived.archived);
            assert_eq!(remaining, archived.bytes);
        }

        #[test]
        fn reader_setting_defaults_on_and_round_trips_without_touching_ai_fields() {
            let test = ports(1_000);
            let p = test.ports();
            assert!(load_settings(&p).expect("settings load").reader_enabled);

            let patch = SettingsPatch {
                ai_model: Some("gpt-test".into()),
                reader_enabled: Some(false),
                ..Default::default()
            };
            let saved = engine::save_settings(&p, &patch).expect("settings save");
            assert!(!saved.reader_enabled);
            assert_eq!(saved.ai_model, "gpt-test");

            let patch = SettingsPatch {
                reader_enabled: Some(true),
                ..Default::default()
            };
            let saved = engine::save_settings(&p, &patch).expect("settings save");
            assert!(saved.reader_enabled);
            assert_eq!(saved.ai_model, "gpt-test");
        }

        #[test]
        fn reader_setting_parses_boolean_spellings() {
            let test = ports(1_000);
            let p = test.ports();
            for value in ["1", "true", "TRUE"] {
                setting_set(&p, "reader.enabled", value).expect("setting writes");
                assert!(
                    load_settings(&p).expect("settings load").reader_enabled,
                    "value {value:?} must read as true"
                );
            }
            for value in ["0", "false", "False"] {
                setting_set(&p, "reader.enabled", value).expect("setting writes");
                assert!(
                    !load_settings(&p).expect("settings load").reader_enabled,
                    "value {value:?} must read as false"
                );
            }
        }

        #[test]
        fn invalid_reader_setting_is_a_storage_failure() {
            let test = ports(1_000);
            let p = test.ports();
            for value in ["yes", "", "  "] {
                setting_set(&p, "reader.enabled", value).expect("setting writes");
                let err = load_settings(&p).expect_err("invalid value must fail");
                assert_eq!(err.code(), error_kind::STORAGE_FAILED, "value {value:?}");
            }

            setting_set(&p, "reader.enabled", "1").expect("setting writes");
            test.db.fail_on("SELECT value FROM settings");
            let err = load_settings(&p).expect_err("query failure must fail");
            assert_eq!(err.code(), error_kind::STORAGE_FAILED);
        }

        #[test]
        fn refresh_interval_defaults_and_round_trips() {
            let test = ports(1_000);
            let p = test.ports();
            assert_eq!(
                load_settings(&p)
                    .expect("settings load")
                    .refresh_interval_minutes,
                schedule::DEFAULT_REFRESH_INTERVAL_MINUTES
            );

            let patch = SettingsPatch {
                refresh_interval_minutes: Some(60),
                ..Default::default()
            };
            let saved = engine::save_settings(&p, &patch).expect("settings save");
            assert_eq!(saved.refresh_interval_minutes, 60);

            let patch = SettingsPatch {
                ai_model: Some("gpt-test".into()),
                ..Default::default()
            };
            let saved = engine::save_settings(&p, &patch).expect("settings save");
            assert_eq!(
                saved.refresh_interval_minutes, 60,
                "不带间隔字段的保存不得重置已存值"
            );
        }

        #[test]
        fn invalid_refresh_interval_is_rejected() {
            let test = ports(1_000);
            let p = test.ports();
            for minutes in [
                0,
                schedule::MIN_REFRESH_INTERVAL_MINUTES - 1,
                schedule::MAX_REFRESH_INTERVAL_MINUTES + 1,
            ] {
                let patch = SettingsPatch {
                    refresh_interval_minutes: Some(minutes),
                    ..Default::default()
                };
                let err = engine::save_settings(&p, &patch).expect_err("越界间隔必须拒绝");
                assert_eq!(
                    err.code(),
                    error_kind::INVALID_ARGUMENT,
                    "minutes {minutes}"
                );
            }

            setting_set(&p, "refresh.intervalMinutes", "abc").expect("setting writes");
            let err = load_settings(&p).expect_err("非法存值必须显性失败");
            assert_eq!(err.code(), error_kind::STORAGE_FAILED);

            setting_set(&p, "refresh.intervalMinutes", "60").expect("setting writes");
            assert_eq!(
                load_settings(&p)
                    .expect("settings load")
                    .refresh_interval_minutes,
                60
            );
        }

        #[test]
        fn quota_settings_default_and_round_trip() {
            let test = ports(1_000);
            let p = test.ports();
            assert_eq!(
                load_settings(&p).expect("settings load").quota,
                QuotaSettings::default()
            );

            let custom = QuotaSettings {
                ingest_daily_limit: 500,
                today_total_limit: 80,
                per_circle_limit: 30,
                per_source_limit: 8,

            };
            let patch = SettingsPatch {
                quota: Some(custom),
                ..Default::default()
            };
            let saved = engine::save_settings(&p, &patch).expect("quota saves");
            assert_eq!(saved.quota, custom);

            let patch = SettingsPatch {
                ai_model: Some("gpt-test".into()),
                ..Default::default()
            };
            let saved = engine::save_settings(&p, &patch).expect("settings save");
            assert_eq!(saved.quota, custom, "不带配额的保存不得重置已存值");
        }

        #[test]
        fn invalid_quota_setting_is_rejected() {
            let test = ports(1_000);
            let p = test.ports();
            let out_of_range = [
                QuotaSettings {
                    ingest_daily_limit: quota::MAX_INGEST_DAILY_LIMIT + 1,
                    ..QuotaSettings::default()
                },
                QuotaSettings {
                    per_source_limit: quota::MIN_PER_SOURCE_LIMIT - 1,
                    ..QuotaSettings::default()
                },
            ];
            for quota in out_of_range {
                let patch = SettingsPatch {
                    quota: Some(quota),
                    ..Default::default()
                };
                let err = engine::save_settings(&p, &patch).expect_err("越界配额必须拒绝");
                assert_eq!(err.code(), error_kind::INVALID_ARGUMENT, "quota {quota:?}");
            }

            setting_set(&p, "quota.ingestDailyLimit", "abc").expect("setting writes");
            let err = load_settings(&p).expect_err("非法存值必须显性失败");
            assert_eq!(err.code(), error_kind::STORAGE_FAILED);

            setting_set(&p, "quota.ingestDailyLimit", "999999").expect("setting writes");
            let err = load_settings(&p).expect_err("越界存值必须显性失败");
            assert_eq!(err.code(), error_kind::STORAGE_FAILED);

            setting_set(&p, "quota.ingestDailyLimit", "300").expect("setting writes");
            assert_eq!(
                load_settings(&p)
                    .expect("settings load")
                    .quota
                    .ingest_daily_limit,
                300
            );
        }

        #[test]
        fn saving_settings_without_reader_field_keeps_key_absent() {
            let test = ports(1_000);
            let p = test.ports();
            let patch = SettingsPatch {
                ai_model: Some("gpt-test".into()),
                ..Default::default()
            };
            engine::save_settings(&p, &patch).expect("settings save");
            let rows = test
                .db
                .query_params(
                    "SELECT value FROM settings WHERE key = ?1",
                    &[json!("reader.enabled")],
                )
                .expect("query runs");
            assert!(rows.is_empty(), "未显式携带 readerEnabled 时不得固化键");
        }

        #[test]
        fn explicit_reader_field_is_persisted() {
            let test = ports(1_000);
            let p = test.ports();
            let patch = SettingsPatch {
                reader_enabled: Some(false),
                ..Default::default()
            };
            engine::save_settings(&p, &patch).expect("settings save");
            let rows = test
                .db
                .query_params(
                    "SELECT value FROM settings WHERE key = ?1",
                    &[json!("reader.enabled")],
                )
                .expect("query runs");
            assert_eq!(
                rows.first().and_then(|row| text(row, "value")),
                Some("0".to_string())
            );
        }
    }
}
