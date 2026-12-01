//! 热榜：按平台抓取公开榜单，保留最近一份点时刻快照。
//!
//! 热榜与信息条（`items`）分离：排名不适合混进 24 小时信息流，也不参与跨源
//! 去重和每日入库配额。每次成功抓取覆盖该平台的上一份快照；失败时保留上次
//! 快照并在返回值里标记 `stale`，界面据此显性提示，而不是显示空榜。
//!
//! 出网只经 [`crate::ports::FetchPort`]；下面的解析函数都是纯函数，native 单测
//! 用固定 fixture 覆盖字段映射与结构变化。

use crate::adapters::{AdapterError, AuthSecret, DEFAULT_USER_AGENT};
use crate::domain::error_kind;
use crate::ports::{FetchRequest, PortError, Ports};
use crate::store;
use crate::urlutil;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 成功快照的有效期。
pub const CACHE_TTL_MS: i64 = 10 * 60_000;
/// 失败记录的复用窗口；窗口内不重复出网。
pub const FAILURE_TTL_MS: i64 = 2 * 60_000;
/// 单榜最多保留条数。
pub const MAX_ENTRIES: usize = 30;
/// 条目简介的字符上限。
pub const MAX_SUMMARY_CHARS: usize = 160;

/// 支持的公开榜单平台。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    Weibo,
    Douyin,
    Xiaohongshu,
    Zhihu,
    Bilibili,
    Baidu,
    Toutiao,
    V2ex,
    Juejin,
    ThePaper,
    Sspai,
    X,
    Instagram,
    Youtube,
}

impl Provider {
    /// 全部平台（界面按此顺序展示，公开榜在前、登录态榜在后）。
    pub const ALL: [Provider; 14] = [
        Provider::Zhihu,
        Provider::Bilibili,
        Provider::Baidu,
        Provider::Toutiao,
        Provider::V2ex,
        Provider::Juejin,
        Provider::ThePaper,
        Provider::Sspai,
        Provider::Weibo,
        Provider::Douyin,
        Provider::Xiaohongshu,
        Provider::X,
        Provider::Instagram,
        Provider::Youtube,
    ];

    /// 落库与 wire 标识。
    pub fn id(self) -> &'static str {
        match self {
            Provider::Weibo => "weibo",
            Provider::Douyin => "douyin",
            Provider::Xiaohongshu => "xiaohongshu",
            Provider::Zhihu => "zhihu",
            Provider::Bilibili => "bilibili",
            Provider::Baidu => "baidu",
            Provider::Toutiao => "toutiao",
            Provider::V2ex => "v2ex",
            Provider::Juejin => "juejin",
            Provider::ThePaper => "thepaper",
            Provider::Sspai => "sspai",
            Provider::X => "x",
            Provider::Instagram => "instagram",
            Provider::Youtube => "youtube",
        }
    }

    /// 未知标识返回 `None`（调用方显性报错，不猜默认平台）。
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "weibo" => Some(Provider::Weibo),
            "douyin" => Some(Provider::Douyin),
            "xiaohongshu" => Some(Provider::Xiaohongshu),
            "zhihu" => Some(Provider::Zhihu),
            "bilibili" => Some(Provider::Bilibili),
            "baidu" => Some(Provider::Baidu),
            "toutiao" => Some(Provider::Toutiao),
            "v2ex" => Some(Provider::V2ex),
            "juejin" => Some(Provider::Juejin),
            "thepaper" => Some(Provider::ThePaper),
            "sspai" => Some(Provider::Sspai),
            "x" => Some(Provider::X),
            "instagram" => Some(Provider::Instagram),
            "youtube" => Some(Provider::Youtube),
            _ => None,
        }
    }

    /// 是否需要用户登录态。公开榜不读取凭据。
    pub fn requires_auth(self) -> bool {
        matches!(
            self,
            Provider::Weibo
                | Provider::Douyin
                | Provider::Xiaohongshu
                | Provider::X
                | Provider::Instagram
                | Provider::Youtube
        )
    }

    /// 凭据 kind（与设置页「凭据」的 kind 对齐）。
    pub fn auth_kind(self) -> Option<&'static str> {
        match self {
            Provider::Weibo => Some("weibo"),
            Provider::Douyin => Some("douyin"),
            Provider::Xiaohongshu => Some("xiaohongshu"),
            Provider::X => Some("x-graphql"),
            Provider::Instagram => Some("ig-graphql"),
            Provider::Youtube => Some("youtube"),
            _ => None,
        }
    }

    /// 榜单端点。
    fn endpoint(self) -> &'static str {
        match self {
            Provider::Weibo => "https://weibo.com/ajax/side/hotSearch",
            Provider::Douyin => {
                "https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&detail_list=1"
            }
            Provider::Xiaohongshu => "https://www.xiaohongshu.com/explore",
            Provider::Zhihu => {
                "https://www.zhihu.com/api/v3/feed/topstory/hot-list-web?limit=30&desktop=true"
            }
            Provider::Bilibili => "https://s.search.bilibili.com/main/hotword?limit=30",
            Provider::Baidu => "https://top.baidu.com/api/board?platform=wise&tab=realtime",
            Provider::Toutiao => "https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc",
            Provider::V2ex => "https://www.v2ex.com/api/topics/hot.json",
            Provider::Juejin => {
                "https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot&spider=0"
            }
            Provider::ThePaper => "https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar",
            Provider::Sspai => "https://sspai.com/api/v1/article/tag/page/get?limit=20&offset=0&tag=%E7%83%AD%E9%97%A8%E6%96%87%E7%AB%A0&released=false",
            Provider::X => "https://x.com/i/api/1.1/trends/place.json?id=1",
            Provider::Instagram => "https://www.instagram.com/explore/",
            Provider::Youtube => "https://www.youtube.com/feed/trending?gl=US&hl=en",
        }
    }

    /// 构造请求。公开榜使用应用 UA；登录态榜使用浏览器 UA 并附带用户凭据。
    pub fn build_request(self, auth: Option<&AuthSecret>) -> Result<FetchRequest, AdapterError> {
        if !self.requires_auth() {
            return Ok(FetchRequest {
                method: "GET".to_string(),
                url: self.endpoint().to_string(),
                headers: vec![
                    (
                        "Accept".to_string(),
                        "application/json, text/plain, */*".to_string(),
                    ),
                    ("User-Agent".to_string(), DEFAULT_USER_AGENT.to_string()),
                ],
                body: None,
            });
        }

        let auth = require_cookie(auth, self.id())?;
        let mut headers = vec![
            (
                "Accept".to_string(),
                if matches!(self, Provider::Weibo | Provider::Douyin | Provider::X) {
                    "application/json, text/plain, */*".to_string()
                } else {
                    "text/html, application/xhtml+xml;q=0.9, */*;q=0.8".to_string()
                },
            ),
            (
                "User-Agent".to_string(),
                auth.user_agent
                    .clone()
                    .unwrap_or_else(|| SOCIAL_USER_AGENT.to_string()),
            ),
            (
                "Cookie".to_string(),
                auth.cookie.clone().unwrap_or_default(),
            ),
        ];

        match self {
            Provider::Weibo => {
                headers.push(("Referer".to_string(), "https://weibo.com/".to_string()))
            }
            Provider::Douyin => {
                headers.push(("Referer".to_string(), "https://www.douyin.com/".to_string()))
            }
            Provider::Xiaohongshu => headers.push((
                "Referer".to_string(),
                "https://www.xiaohongshu.com/explore".to_string(),
            )),
            Provider::X => {
                let bearer = auth
                    .bearer
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .ok_or_else(|| {
                        AdapterError::auth_required(
                            "X hot list needs a bearer token; add it in settings",
                        )
                    })?;
                let csrf = auth
                    .csrf_token
                    .clone()
                    .or_else(|| cookie_value(auth.cookie.as_deref(), "ct0"))
                    .ok_or_else(|| {
                        AdapterError::auth_required(
                            "X hot list needs a ct0 cookie or csrf token; add it in settings",
                        )
                    })?;
                headers.push(("Authorization".to_string(), format!("Bearer {bearer}")));
                headers.push(("x-csrf-token".to_string(), csrf));
                headers.push(("x-twitter-active-user".to_string(), "yes".to_string()));
                headers.push((
                    "x-twitter-auth-type".to_string(),
                    "OAuth2Session".to_string(),
                ));
                headers.push((
                    "Referer".to_string(),
                    "https://x.com/explore/tabs/trending".to_string(),
                ));
            }
            Provider::Instagram => {
                headers.push(("x-ig-app-id".to_string(), IG_APP_ID.to_string()));
                headers.push((
                    "Referer".to_string(),
                    "https://www.instagram.com/explore/".to_string(),
                ));
            }
            Provider::Youtube => headers.push((
                "Referer".to_string(),
                "https://www.youtube.com/".to_string(),
            )),
            _ => {}
        }

        Ok(FetchRequest {
            method: "GET".to_string(),
            url: self.endpoint().to_string(),
            headers,
            body: None,
        })
    }

    /// 解析响应体。结构变化一律返回 `parse.unexpected_shape`，不返回空榜冒充成功。
    pub fn parse_body(self, body: &str) -> Result<Vec<HotEntry>, AdapterError> {
        match self {
            Provider::Weibo => parse_weibo(body),
            Provider::Douyin => parse_douyin(body),
            Provider::Xiaohongshu => parse_xiaohongshu(body),
            Provider::Zhihu => parse_zhihu(body),
            Provider::Bilibili => parse_bilibili(body),
            Provider::Baidu => parse_baidu(body),
            Provider::Toutiao => parse_toutiao(body),
            Provider::V2ex => parse_v2ex(body),
            Provider::Juejin => parse_juejin(body),
            Provider::ThePaper => parse_thepaper(body),
            Provider::Sspai => parse_sspai(body),
            Provider::X => parse_x_trends(body),
            Provider::Instagram => parse_instagram_explore(body),
            Provider::Youtube => parse_youtube_trending(body),
        }
    }
}

/// 登录态平台使用的浏览器 UA（部分站点拒绝非浏览器 UA）。
const SOCIAL_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) \
Chrome/128.0 Safari/537.36";
/// Instagram 网页接口要求的公开 app id（非用户凭据）。
const IG_APP_ID: &str = "936619743392459";

fn require_cookie<'a>(
    auth: Option<&'a AuthSecret>,
    label: &str,
) -> Result<&'a AuthSecret, AdapterError> {
    match auth {
        Some(secret)
            if secret
                .cookie
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .is_some() =>
        {
            Ok(secret)
        }
        _ => Err(AdapterError::auth_required(format!(
            "{label} hot list needs a login cookie; add it in settings"
        ))),
    }
}

/// 从 `a=1; b=2` 形状的 Cookie 里取一个键。
fn cookie_value(cookie: Option<&str>, key: &str) -> Option<String> {
    cookie?
        .split(';')
        .filter_map(|part| part.trim().split_once('='))
        .find(|(name, _)| name.trim() == key)
        .map(|(_, value)| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

/// 平台清单项。显示名由前端按 `id` 取文案；这里只回能力位。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotProviderInfo {
    pub id: &'static str,
    pub requires_auth: bool,
    /// 需要登录态时，是否已有对应 kind 的凭据。
    pub available: bool,
}

/// 平台清单（顺序即界面展示顺序）。
pub fn providers(p: &Ports<'_>) -> Result<Vec<HotProviderInfo>, PortError> {
    let kinds = store::credential_kinds(p)?;
    Ok(Provider::ALL
        .iter()
        .map(|provider| {
            let auth_kind = provider.auth_kind();
            HotProviderInfo {
                id: provider.id(),
                requires_auth: provider.requires_auth(),
                available: !provider.requires_auth()
                    || auth_kind
                        .map(|kind| kinds.iter().any(|saved| saved == kind))
                        .unwrap_or(false),
            }
        })
        .collect())
}

/// 榜单中的一条。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotEntry {
    pub rank: u32,
    pub title: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metric: Option<String>,
}

/// 榜单视图状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HotBoardState {
    Ready,
    Failed,
}

/// 一次榜单读取的 wire 形状。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotBoard {
    pub provider: String,
    pub state: HotBoardState,
    pub entries: Vec<HotEntry>,
    pub fetched_at: i64,
    /// 有旧快照但本次刷新失败。
    pub stale: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_detail: Option<String>,
}

/// 读取一个平台的榜单。
///
/// 先看缓存：成功快照在有效期内涵盖「有值 + 近期失败」两种状态；失败且没有
/// 快照时按失败窗口复用，避免重复出网。`force` 只由界面的显式刷新传入。
pub fn board(
    p: &Ports<'_>,
    provider_id: &str,
    force: bool,
    now_ms: i64,
) -> Result<HotBoard, PortError> {
    let provider = Provider::parse(provider_id).ok_or_else(|| {
        PortError::with_detail(
            error_kind::INVALID_ARGUMENT,
            format!("unknown hot provider '{provider_id}'"),
        )
    })?;
    let auth = match provider.auth_kind() {
        Some(kind) => store::load_credential_secret_by_kind(p, kind)?,
        None => None,
    };
    if provider.requires_auth() {
        let has_cookie = auth
            .as_ref()
            .and_then(|secret| secret.cookie.as_deref())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .is_some();
        if !has_cookie {
            return Ok(auth_failure(
                provider,
                error_kind::AUTH_REQUIRED,
                format!(
                    "add a {} credential in settings",
                    provider.auth_kind().unwrap_or("platform")
                ),
            ));
        }
    }
    let cached = store::load_hot_board(p, provider.id())?;

    if !force {
        if let Some(row) = &cached {
            if !row.entries.is_empty() && now_ms.saturating_sub(row.fetched_at) < CACHE_TTL_MS {
                let recent_failure = row
                    .failed_at
                    .map(|failed_at| now_ms.saturating_sub(failed_at) < FAILURE_TTL_MS)
                    .unwrap_or(false);
                return Ok(cached_view(provider, row, recent_failure));
            }
            // 失败窗口内且已有旧快照：直接返回 stale，不重复出网。
            if !row.entries.is_empty() {
                if let Some(failed_at) = row.failed_at {
                    if now_ms.saturating_sub(failed_at) < FAILURE_TTL_MS {
                        return Ok(cached_view(provider, row, true));
                    }
                }
            }
            if row.entries.is_empty() {
                if let Some(failed_at) = row.failed_at {
                    if now_ms.saturating_sub(failed_at) < FAILURE_TTL_MS {
                        return Ok(failed_view(provider, row));
                    }
                }
            }
        }
    }

    fetch_board(p, provider, cached, auth.as_ref(), now_ms)
}

fn fetch_board(
    p: &Ports<'_>,
    provider: Provider,
    cached: Option<store::HotBoardRow>,
    auth: Option<&AuthSecret>,
    now_ms: i64,
) -> Result<HotBoard, PortError> {
    let request = match provider.build_request(auth) {
        Ok(request) => request,
        Err(error) => {
            return record_failure(p, provider, cached, now_ms, error.kind(), error.detail())
        }
    };
    if p.lifecycle.shutdown_requested() {
        return Err(PortError::with_detail(
            error_kind::SHUTTING_DOWN,
            format!("hot board {} fetch skipped during shutdown", provider.id()),
        ));
    }
    let response = match p.fetch.fetch(request) {
        Ok(response) => response,
        Err(error) => {
            return record_failure(p, provider, cached, now_ms, error.code(), error.detail())
        }
    };
    if !(200..300).contains(&response.status) {
        let kind = status_kind(response.status);
        return record_failure(
            p,
            provider,
            cached,
            now_ms,
            kind,
            &format!("hot board returned HTTP {}", response.status),
        );
    }
    match provider.parse_body(&response.body) {
        Ok(entries) => {
            store::save_hot_board_success(p, provider.id(), &entries, now_ms)?;
            p.log.log_info(&format!(
                "news: hot board {} refreshed ({} entries)",
                provider.id(),
                entries.len()
            ));
            Ok(HotBoard {
                provider: provider.id().to_string(),
                state: HotBoardState::Ready,
                entries,
                fetched_at: now_ms,
                stale: false,
                error_kind: None,
                error_detail: None,
            })
        }
        Err(error) => record_failure(p, provider, cached, now_ms, error.kind(), error.detail()),
    }
}

fn auth_failure(provider: Provider, kind: &str, detail: impl Into<String>) -> HotBoard {
    HotBoard {
        provider: provider.id().to_string(),
        state: HotBoardState::Failed,
        entries: Vec::new(),
        fetched_at: 0,
        stale: false,
        error_kind: Some(kind.to_string()),
        error_detail: Some(detail.into()),
    }
}

fn record_failure(
    p: &Ports<'_>,
    provider: Provider,
    cached: Option<store::HotBoardRow>,
    now_ms: i64,
    kind: &str,
    detail: &str,
) -> Result<HotBoard, PortError> {
    store::save_hot_board_failure(p, provider.id(), now_ms, kind, detail)?;
    p.log.log_warn(&format!(
        "news: hot board {} failed: {kind}: {detail}",
        provider.id()
    ));
    let error_detail = optional_text(detail);
    match cached {
        Some(row) if !row.entries.is_empty() => Ok(HotBoard {
            provider: provider.id().to_string(),
            state: HotBoardState::Ready,
            entries: row.entries,
            fetched_at: row.fetched_at,
            stale: true,
            error_kind: Some(kind.to_string()),
            error_detail,
        }),
        _ => Ok(HotBoard {
            provider: provider.id().to_string(),
            state: HotBoardState::Failed,
            entries: Vec::new(),
            fetched_at: 0,
            stale: false,
            error_kind: Some(kind.to_string()),
            error_detail,
        }),
    }
}

fn cached_view(provider: Provider, row: &store::HotBoardRow, stale: bool) -> HotBoard {
    // 快照仍新鲜时不携带旧的失败信息：failed_at 超出失败窗口后，
    // 界面应回到正常榜单，而不是在更新时间正常的榜单上挂错误横幅。
    let (error_kind, error_detail) = if stale {
        (row.error_kind.clone(), row.error_detail.clone())
    } else {
        (None, None)
    };
    HotBoard {
        provider: provider.id().to_string(),
        state: HotBoardState::Ready,
        entries: row.entries.clone(),
        fetched_at: row.fetched_at,
        stale,
        error_kind,
        error_detail,
    }
}

fn failed_view(provider: Provider, row: &store::HotBoardRow) -> HotBoard {
    HotBoard {
        provider: provider.id().to_string(),
        state: HotBoardState::Failed,
        entries: Vec::new(),
        fetched_at: 0,
        stale: false,
        error_kind: row.error_kind.clone(),
        error_detail: row.error_detail.clone(),
    }
}

fn status_kind(status: u16) -> &'static str {
    match status {
        401 | 403 => error_kind::AUTH_EXPIRED,
        429 => error_kind::RATE_LIMITED,
        _ => error_kind::HTTP_STATUS,
    }
}

fn optional_text(raw: &str) -> Option<String> {
    (!raw.is_empty()).then(|| raw.to_string())
}

// ==================== 解析 ====================

fn parse_zhihu(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    let data = array_at(&value, "/data", "zhihu hot list")?;
    let mut entries = Vec::new();
    for item in data {
        let Some(title) = str_at(item, "/target/title_area/text") else {
            continue;
        };
        let Some(url) = str_at(item, "/target/link/url") else {
            continue;
        };
        let summary = str_at(item, "/target/excerpt_area/text")
            .and_then(|raw| clean_text(raw, MAX_SUMMARY_CHARS));
        let metric = str_at(item, "/target/metrics_area/text")
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string);
        push_entry(&mut entries, title, url, summary, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "zhihu hot list")
}

fn parse_bilibili(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    let data = array_at(&value, "/list", "bilibili hot search")?;
    let mut entries = Vec::new();
    for item in data {
        let keyword = item.get("keyword").and_then(Value::as_str);
        let title = item.get("show_name").and_then(Value::as_str).or(keyword);
        let Some(title) = title else {
            continue;
        };
        let Some(keyword) = keyword else {
            continue;
        };
        let url = format!(
            "https://search.bilibili.com/all?keyword={}",
            encode_query(keyword)
        );
        let metric = number_at(item, "/heat_score")
            .filter(|value| *value > 0)
            .map(format_count);
        push_entry(&mut entries, title, &url, None, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "bilibili hot search")
}

fn parse_baidu(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    let data = baidu_items(&value)?;
    let mut entries = Vec::new();
    for item in data {
        if item.get("isTop").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let Some(title) = item.get("word").and_then(Value::as_str) else {
            continue;
        };
        let Some(url) = item.get("url").and_then(Value::as_str) else {
            continue;
        };
        let summary = item
            .get("desc")
            .and_then(Value::as_str)
            .and_then(|raw| clean_text(raw, MAX_SUMMARY_CHARS));
        let metric = item
            .get("newHotName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string);
        push_entry(&mut entries, title, url, summary, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "baidu hot board")
}

fn baidu_items(value: &Value) -> Result<&Vec<Value>, AdapterError> {
    let cards = array_at(value, "/data/cards", "baidu hot board")?;
    for card in cards {
        if let Some(items) = card.pointer("/content/0/content").and_then(Value::as_array) {
            return Ok(items);
        }
        if let Some(items) = card.get("content").and_then(Value::as_array) {
            let looks_like_items = items.first().and_then(|item| item.get("word")).is_some();
            if looks_like_items {
                return Ok(items);
            }
        }
    }
    Err(AdapterError::unexpected(
        "baidu hot board payload has no card content array",
    ))
}

fn parse_toutiao(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    let data = array_at(&value, "/data", "toutiao hot board")?;
    let mut entries = Vec::new();
    for item in data {
        let Some(title) = item.get("Title").and_then(Value::as_str) else {
            continue;
        };
        let url = item
            .get("ClusterIdStr")
            .and_then(Value::as_str)
            .map(|id| format!("https://www.toutiao.com/trending/{id}/"))
            .or_else(|| item.get("Url").and_then(Value::as_str).map(str::to_string));
        let Some(url) = url else {
            continue;
        };
        let metric = item
            .get("HotValue")
            .and_then(|raw| {
                raw.as_u64()
                    .or_else(|| raw.as_str().and_then(|text| text.parse().ok()))
            })
            .filter(|value| *value > 0)
            .map(format_count);
        push_entry(&mut entries, title, &url, None, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "toutiao hot board")
}

fn parse_v2ex(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    let data = value
        .as_array()
        .ok_or_else(|| AdapterError::unexpected("v2ex hot topics payload is not an array"))?;
    let mut entries = Vec::new();
    for item in data {
        let Some(title) = item.get("title").and_then(Value::as_str) else {
            continue;
        };
        let Some(url) = item.get("url").and_then(Value::as_str) else {
            continue;
        };
        let summary = item
            .get("content")
            .and_then(Value::as_str)
            .and_then(|raw| clean_text(raw, MAX_SUMMARY_CHARS));
        let metric = number_at(item, "/replies")
            .filter(|value| *value > 0)
            .map(|value| format!("{value} 回复"));
        push_entry(&mut entries, title, url, summary, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "v2ex hot topics")
}

fn parse_juejin(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    let data = array_at(&value, "/data", "juejin rank")?;
    let mut entries = Vec::new();
    for item in data {
        let Some(title) = str_at(item, "/content/title") else {
            continue;
        };
        let Some(id) = str_at(item, "/content/content_id") else {
            continue;
        };
        let url = format!("https://juejin.cn/post/{id}");
        let summary =
            str_at(item, "/content/brief").and_then(|raw| clean_text(raw, MAX_SUMMARY_CHARS));
        let metric = juejin_metric(item);
        push_entry(&mut entries, title, &url, summary, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "juejin rank")
}

fn juejin_metric(item: &Value) -> Option<String> {
    let views = number_at(item, "/content_counter/view");
    let likes = number_at(item, "/content_counter/like");
    match (views, likes) {
        (Some(views), Some(likes)) if views > 0 || likes > 0 => Some(format!(
            "{} 阅读 · {} 赞",
            format_count(views),
            format_count(likes)
        )),
        (Some(views), _) if views > 0 => Some(format!("{} 阅读", format_count(views))),
        (_, Some(likes)) if likes > 0 => Some(format!("{} 赞", format_count(likes))),
        _ => None,
    }
}

fn parse_thepaper(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    let data = array_at(&value, "/data/hotNews", "thepaper hot news")?;
    let mut entries = Vec::new();
    for item in data {
        let Some(title) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let id = item.get("contId").and_then(|raw| {
            raw.as_str()
                .map(str::to_string)
                .or_else(|| raw.as_u64().map(|value| value.to_string()))
        });
        let url = item
            .get("link")
            .and_then(Value::as_str)
            .filter(|link| link.starts_with("http"))
            .map(str::to_string)
            .or_else(|| id.map(|id| format!("https://www.thepaper.cn/newsDetail_forward_{id}")));
        let Some(url) = url else {
            continue;
        };
        let metric = number_at(item, "/praiseTimes")
            .filter(|value| *value > 0)
            .map(|value| format!("{} 赞", format_count(value)))
            .or_else(|| {
                number_at(item, "/interactionNum")
                    .filter(|value| *value > 0)
                    .map(|value| format!("{} 互动", format_count(value)))
            });
        push_entry(&mut entries, title, &url, None, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "thepaper hot news")
}

fn parse_sspai(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    if value.get("error").and_then(Value::as_i64).unwrap_or(0) != 0 {
        return Err(AdapterError::unexpected(
            "sspai hot articles returned an error payload",
        ));
    }
    let data = array_at(&value, "/data", "sspai hot articles")?;
    let mut entries = Vec::new();
    for item in data {
        let Some(title) = item.get("title").and_then(Value::as_str) else {
            continue;
        };
        let Some(id) = item.get("id").and_then(|raw| {
            raw.as_u64()
                .map(|value| value.to_string())
                .or_else(|| raw.as_str().map(str::to_string))
        }) else {
            continue;
        };
        let url = format!("https://sspai.com/post/{id}");
        let summary = item
            .get("summary")
            .and_then(Value::as_str)
            .and_then(|raw| clean_text(raw, MAX_SUMMARY_CHARS));
        let metric = number_at(item, "/like_count")
            .filter(|value| *value > 0)
            .map(|value| format!("{} 赞", format_count(value)))
            .or_else(|| {
                number_at(item, "/comment_count")
                    .filter(|value| *value > 0)
                    .map(|value| format!("{value} 评论"))
            });
        push_entry(&mut entries, title, &url, summary, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "sspai hot articles")
}

fn parse_weibo(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    if value.get("ok").and_then(Value::as_i64) == Some(0) || value.get("data").is_none() {
        return Err(AdapterError::auth_expired(
            "weibo returned no hot-search payload (login cookie may be invalid)",
        ));
    }
    let data = array_at(&value, "/data/realtime", "weibo hot search")?;
    let mut entries = Vec::new();
    for item in data {
        if item.get("is_ad").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let Some(title) = item.get("word").and_then(Value::as_str) else {
            continue;
        };
        let url = item
            .get("word_scheme")
            .and_then(Value::as_str)
            .filter(|raw| raw.starts_with("http"))
            .map(str::to_string)
            .unwrap_or_else(|| {
                format!("https://s.weibo.com/weibo?q={}", encode_query(title.trim()))
            });
        let metric = number_at(item, "/num")
            .filter(|value| *value > 0)
            .map(format_count)
            .or_else(|| {
                item.get("num")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|text| !text.is_empty())
                    .map(str::to_string)
            });
        let summary = item
            .get("note")
            .and_then(Value::as_str)
            .and_then(|raw| clean_text(raw, MAX_SUMMARY_CHARS));
        push_entry(&mut entries, title, &url, summary, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "weibo hot search")
}

fn parse_douyin(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    let data = array_at(&value, "/data/word_list", "douyin hot search")?;
    let mut entries = Vec::new();
    for item in data {
        let Some(title) = item.get("word").and_then(Value::as_str) else {
            continue;
        };
        let Some(id) = item.get("sentence_id").and_then(|raw| {
            raw.as_str()
                .map(str::to_string)
                .or_else(|| raw.as_u64().map(|value| value.to_string()))
        }) else {
            continue;
        };
        let url = format!("https://www.douyin.com/hot/{id}");
        let metric = number_at(item, "/hot_value")
            .filter(|value| *value > 0)
            .map(format_count)
            .or_else(|| {
                item.get("hot_value")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|text| !text.is_empty())
                    .map(str::to_string)
            });
        push_entry(&mut entries, title, &url, None, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "douyin hot search")
}

fn parse_x_trends(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let value = json_body(body)?;
    if value
        .get("errors")
        .and_then(Value::as_array)
        .map(|errors| !errors.is_empty())
        .unwrap_or(false)
    {
        return Err(AdapterError::auth_expired(
            "X rejected the session cookie or bearer token",
        ));
    }
    let places = value
        .as_array()
        .ok_or_else(|| AdapterError::unexpected("X trends payload is not an array"))?;
    let trends = places
        .first()
        .and_then(|place| place.get("trends"))
        .and_then(Value::as_array)
        .ok_or_else(|| AdapterError::unexpected("X trends payload has no trends array"))?;
    let mut entries = Vec::new();
    for trend in trends {
        let Some(title) = trend.get("name").and_then(Value::as_str) else {
            continue;
        };
        let query = trend.get("query").and_then(Value::as_str);
        let url = trend
            .get("url")
            .and_then(Value::as_str)
            .map(|raw| {
                if let Some(path) = raw.strip_prefix('/') {
                    format!("https://x.com/{path}")
                } else {
                    raw.to_string()
                }
            })
            .or_else(|| {
                query.map(|value| format!("https://x.com/search?q={}", encode_query(value)))
            });
        let Some(url) = url else {
            continue;
        };
        let summary = query.and_then(|raw| clean_text(raw, MAX_SUMMARY_CHARS));
        let metric = number_at(trend, "/tweet_volume")
            .filter(|value| *value > 0)
            .map(format_count);
        push_entry(&mut entries, title, &url, summary, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    require_entries(entries, "X trends")
}

fn parse_instagram_explore(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let mut blobs = script_json_blobs(body);
    for marker in ["window._sharedData =", "window.__additionalDataLoaded"] {
        if let Some(raw) = balanced_json_after(body, marker) {
            if let Ok(value) = serde_json::from_str::<Value>(raw) {
                blobs.push(value);
            }
        }
    }
    let mut media = Vec::new();
    for blob in &blobs {
        collect_media_nodes(blob, &mut media);
    }
    let mut entries = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    for node in media {
        let Some(code) = node.get("code").and_then(Value::as_str) else {
            continue;
        };
        if !seen.insert(code.to_string()) {
            continue;
        }
        let caption = node
            .pointer("/caption/text")
            .and_then(Value::as_str)
            .or_else(|| {
                node.pointer("/edge_media_to_caption/edges/0/node/text")
                    .and_then(Value::as_str)
            });
        let summary = caption.and_then(|raw| clean_text(raw, MAX_SUMMARY_CHARS));
        let title = summary
            .as_deref()
            .map(first_line)
            .filter(|line| !line.trim().is_empty())
            .unwrap_or_else(|| format!("Instagram post {code}"));
        let metric = number_at(node, "/like_count")
            .filter(|value| *value > 0)
            .map(|value| format!("{} 赞", format_count(value)))
            .or_else(|| {
                number_at(node, "/edge_liked_by/count")
                    .filter(|value| *value > 0)
                    .map(|value| format!("{} 赞", format_count(value)))
            });
        push_entry(
            &mut entries,
            &title,
            &format!("https://www.instagram.com/p/{code}/"),
            summary,
            metric,
        );
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    if entries.is_empty() {
        if body.to_ascii_lowercase().contains("login") {
            return Err(AdapterError::auth_expired(
                "Instagram returned a login wall; refresh the sessionid cookie",
            ));
        }
        return Err(AdapterError::unexpected(
            "Instagram explore page carried no media nodes",
        ));
    }
    Ok(entries)
}

fn parse_youtube_trending(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let Some(raw) = balanced_json_after(body, "ytInitialData") else {
        return Err(AdapterError::unexpected(
            "YouTube trending page has no ytInitialData payload",
        ));
    };
    let value: Value = serde_json::from_str(raw)
        .map_err(|error| AdapterError::unexpected(format!("ytInitialData is not JSON: {error}")))?;
    let mut videos = Vec::new();
    collect_youtube_videos(&value, &mut videos);
    let mut entries = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    for video in videos {
        let Some(id) = video.get("videoId").and_then(Value::as_str) else {
            continue;
        };
        if !seen.insert(id.to_string()) {
            continue;
        }
        let title = text_runs(video.pointer("/title"))
            .or_else(|| str_at(video, "/title/simpleText").map(str::to_string));
        let Some(title) = title else {
            continue;
        };
        let owner = text_runs(video.pointer("/ownerText"))
            .or_else(|| text_runs(video.pointer("/longBylineText")));
        let views = str_at(video, "/viewCountText/simpleText")
            .map(str::to_string)
            .or_else(|| text_runs(video.pointer("/viewCountText")));
        let published = str_at(video, "/publishedTimeText/simpleText")
            .map(str::to_string)
            .or_else(|| text_runs(video.pointer("/publishedTimeText")));
        let summary = match (owner, published) {
            (Some(owner), Some(published)) => Some(format!("{owner} · {published}")),
            (Some(owner), None) => Some(owner),
            (None, Some(published)) => Some(published),
            (None, None) => None,
        };
        push_entry(
            &mut entries,
            &title,
            &format!("https://www.youtube.com/watch?v={id}"),
            summary,
            views,
        );
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    if entries.is_empty() {
        if body.contains("feedNudgeRenderer") || body.contains("Try searching to get started") {
            return Err(AdapterError::auth_expired(
                "YouTube trending needs a signed-in cookie",
            ));
        }
        return Err(AdapterError::unexpected(
            "YouTube trending page carried no video renderers",
        ));
    }
    Ok(entries)
}

fn parse_xiaohongshu(body: &str) -> Result<Vec<HotEntry>, AdapterError> {
    let Some(raw) = balanced_json_after(body, "__INITIAL_STATE__") else {
        return Err(AdapterError::auth_expired(
            "Xiaohongshu returned no explore state; refresh the web_session cookie",
        ));
    };
    let normalized = raw
        .replace(":undefined", ":null")
        .replace(",undefined", ",null");
    let value: Value = serde_json::from_str(&normalized).map_err(|error| {
        AdapterError::unexpected(format!("Xiaohongshu initial state is not JSON: {error}"))
    })?;
    let mut notes = Vec::new();
    collect_xhs_notes(&value, &mut notes);
    let mut entries = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    for note in notes {
        let Some(id) = note.get("noteId").and_then(Value::as_str) else {
            continue;
        };
        if !seen.insert(id.to_string()) {
            continue;
        }
        let Some(title) = note.get("displayTitle").and_then(Value::as_str) else {
            continue;
        };
        let token = note.get("xsecToken").and_then(Value::as_str);
        let url = match token {
            Some(token) => format!(
                "https://www.xiaohongshu.com/explore/{id}?xsec_token={}&xsec_source=pc_feed",
                encode_query(token)
            ),
            None => format!("https://www.xiaohongshu.com/explore/{id}"),
        };
        let summary = note
            .pointer("/user/nickname")
            .and_then(Value::as_str)
            .and_then(|name| clean_text(name, MAX_SUMMARY_CHARS));
        let metric = note
            .pointer("/interactInfo/likedCount")
            .and_then(|raw| {
                raw.as_str()
                    .map(str::to_string)
                    .or_else(|| raw.as_u64().map(format_count))
            })
            .filter(|text| !text.is_empty())
            .map(|text| format!("{text} 赞"));
        push_entry(&mut entries, title, &url, summary, metric);
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }
    if entries.is_empty() {
        if body.contains("needsRefreshAfterLogin") || body.to_ascii_lowercase().contains("login") {
            return Err(AdapterError::auth_expired(
                "Xiaohongshu returned no explore notes; refresh the web_session cookie",
            ));
        }
        return Err(AdapterError::unexpected(
            "Xiaohongshu explore page carried no note cards",
        ));
    }
    Ok(entries)
}

fn collect_media_nodes<'a>(value: &'a Value, out: &mut Vec<&'a Value>) {
    match value {
        Value::Object(map) => {
            if map.contains_key("code")
                && (map.contains_key("taken_at") || map.contains_key("taken_at_timestamp"))
            {
                out.push(value);
            }
            for child in map.values() {
                collect_media_nodes(child, out);
            }
        }
        Value::Array(items) => {
            for child in items {
                collect_media_nodes(child, out);
            }
        }
        _ => {}
    }
}

fn collect_youtube_videos<'a>(value: &'a Value, out: &mut Vec<&'a Value>) {
    match value {
        Value::Object(map) => {
            if let Some(video) = map.get("videoRenderer") {
                out.push(video);
            }
            if let Some(video) = map.get("videoWithContextRenderer") {
                out.push(video);
            }
            for child in map.values() {
                collect_youtube_videos(child, out);
            }
        }
        Value::Array(items) => {
            for child in items {
                collect_youtube_videos(child, out);
            }
        }
        _ => {}
    }
}

fn collect_xhs_notes<'a>(value: &'a Value, out: &mut Vec<&'a Value>) {
    match value {
        Value::Object(map) => {
            if let Some(note_card) = map.get("noteCard") {
                let has_id = note_card.get("noteId").and_then(Value::as_str).is_some();
                let has_title = note_card
                    .get("displayTitle")
                    .and_then(Value::as_str)
                    .is_some();
                if has_id && has_title {
                    out.push(note_card);
                }
            } else {
                let has_id = map.get("noteId").and_then(Value::as_str).is_some();
                let has_title = map.get("displayTitle").and_then(Value::as_str).is_some();
                if has_id && has_title {
                    out.push(value);
                }
            }
            for child in map.values() {
                collect_xhs_notes(child, out);
            }
        }
        Value::Array(items) => {
            for child in items {
                collect_xhs_notes(child, out);
            }
        }
        _ => {}
    }
}

/// 从 HTML 中取第一个 JSON 对象的 `<script type="application/json">` 块。
fn script_json_blobs(html: &str) -> Vec<Value> {
    let mut blobs = Vec::new();
    let mut rest = html;
    while let Some(index) = rest.find("<script") {
        let after = &rest[index..];
        let Some(open_end) = after.find('>') else {
            break;
        };
        let Some(close) = after.find("</script>") else {
            break;
        };
        let tag = &after[..open_end];
        let body = after[open_end + 1..close].trim();
        if tag.contains("application/json") || body.starts_with('{') || body.starts_with('[') {
            if let Ok(value) = serde_json::from_str::<Value>(body) {
                blobs.push(value);
            }
        }
        rest = &after[close + "</script>".len()..];
    }
    blobs
}

/// 从标记后抽取第一个配平的花括号 / 方括号 JSON 文本。
fn balanced_json_after<'a>(text: &'a str, marker: &str) -> Option<&'a str> {
    let index = text.find(marker)?;
    let rest = &text[index + marker.len()..];
    let start = rest.find(['{', '['])?;
    let bytes = rest.as_bytes();
    let open = bytes[start];
    let close = if open == b'{' { b'}' } else { b']' };
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escape = false;
    for (offset, byte) in bytes[start..].iter().enumerate() {
        if in_string {
            if escape {
                escape = false;
            } else if *byte == b'\\' {
                escape = true;
            } else if *byte == b'"' {
                in_string = false;
            }
            continue;
        }
        if *byte == b'"' {
            in_string = true;
        } else if *byte == open {
            depth += 1;
        } else if *byte == close {
            depth -= 1;
            if depth == 0 {
                return Some(&rest[start..start + offset + 1]);
            }
        }
    }
    None
}

fn text_runs(value: Option<&Value>) -> Option<String> {
    let value = value?;
    let runs = value.get("runs").and_then(Value::as_array)?;
    let text = runs
        .iter()
        .filter_map(|run| run.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("");
    (!text.trim().is_empty()).then_some(text)
}

fn first_line(text: &str) -> String {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("")
        .to_string()
}

// ==================== 解析工具 ====================

fn json_body(body: &str) -> Result<Value, AdapterError> {
    let trimmed = body.trim_start();
    if trimmed.is_empty() {
        return Err(AdapterError::no_feed("response body is empty"));
    }
    if trimmed.starts_with('<') {
        return Err(AdapterError::unexpected(
            "endpoint returned HTML instead of JSON (blocked or structure changed)",
        ));
    }
    serde_json::from_str(trimmed)
        .map_err(|error| AdapterError::no_feed(format!("response is not JSON: {error}")))
}

fn array_at<'a>(
    value: &'a Value,
    pointer: &str,
    what: &'static str,
) -> Result<&'a Vec<Value>, AdapterError> {
    value
        .pointer(pointer)
        .and_then(Value::as_array)
        .ok_or_else(|| {
            AdapterError::unexpected(format!("{what} payload has no array at {pointer}"))
        })
}

fn str_at<'a>(value: &'a Value, pointer: &str) -> Option<&'a str> {
    value.pointer(pointer).and_then(Value::as_str)
}

fn number_at(value: &Value, pointer: &str) -> Option<u64> {
    value.pointer(pointer).and_then(|raw| {
        raw.as_u64()
            .or_else(|| raw.as_str().and_then(|text| text.parse().ok()))
    })
}

fn push_entry(
    entries: &mut Vec<HotEntry>,
    title: &str,
    url: &str,
    summary: Option<String>,
    metric: Option<String>,
) {
    let title = title.trim();
    if title.is_empty() {
        return;
    }
    let Some(url) = absolute_url(url) else {
        return;
    };
    entries.push(HotEntry {
        rank: entries.len() as u32 + 1,
        title: title.to_string(),
        url,
        summary,
        metric,
    });
}

fn require_entries(
    entries: Vec<HotEntry>,
    what: &'static str,
) -> Result<Vec<HotEntry>, AdapterError> {
    if entries.is_empty() {
        return Err(AdapterError::unexpected(format!(
            "{what} carried no usable entries"
        )));
    }
    Ok(entries)
}

fn absolute_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let normalized = if let Some(rest) = trimmed.strip_prefix("//") {
        format!("https:{rest}")
    } else {
        trimmed.to_string()
    };
    if !normalized.starts_with("http://") && !normalized.starts_with("https://") {
        return None;
    }
    urlutil::normalize_url(&normalized)
}

fn clean_text(raw: &str, max_chars: usize) -> Option<String> {
    let text = urlutil::strip_tags(raw);
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(urlutil::truncate_chars(trimmed, max_chars))
    }
}

fn encode_query(raw: &str) -> String {
    const UNRESERVED: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~";
    let mut out = String::with_capacity(raw.len());
    for byte in raw.as_bytes() {
        if UNRESERVED.contains(byte) {
            out.push(*byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn format_count(raw: u64) -> String {
    if raw >= 100_000_000 {
        format!("{} 亿", scaled(raw as f64 / 100_000_000.0))
    } else if raw >= 10_000 {
        format!("{} 万", scaled(raw as f64 / 10_000.0))
    } else {
        raw.to_string()
    }
}

fn scaled(value: f64) -> String {
    if value >= 100.0 || value.fract() == 0.0 {
        format!("{value:.0}")
    } else {
        format!("{value:.1}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error_kind;
    use crate::ports::FetchResponse;
    use crate::test_support::TestPorts;

    const ZHIHU: &str = r#"{
      "data": [
        {
          "target": {
            "title_area": { "text": "问题一" },
            "excerpt_area": { "text": "一段 <b>摘要</b> 文本" },
            "metrics_area": { "text": "3511 万热度" },
            "link": { "url": "https://www.zhihu.com/question/1?utm_source=x" }
          }
        },
        {
          "target": {
            "title_area": { "text": "问题二" },
            "link": { "url": "https://www.zhihu.com/question/2" }
          }
        }
      ]
    }"#;

    const BILIBILI: &str = r#"{
      "code": 0,
      "list": [
        { "keyword": "AI 编程", "show_name": "AI 编程", "heat_score": 123456 },
        { "keyword": "开源模型", "show_name": "开源模型", "heat_score": 0 }
      ]
    }"#;

    const BAIDU: &str = r#"{
      "data": {
        "cards": [
          {
            "content": [
              {
                "content": [
                  { "isTop": true, "word": "置顶内容", "url": "https://m.baidu.com/s?word=top" },
                  { "isTop": false, "index": 1, "word": "热搜一", "url": "https://m.baidu.com/s?word=1", "newHotName": "热" },
                  { "isTop": false, "index": 2, "word": "热搜二", "url": "https://m.baidu.com/s?word=2", "desc": "一句描述" }
                ]
              }
            ]
          }
        ]
      }
    }"#;

    const TOUTIAO: &str = r#"{
      "data": [
        { "Title": "头条一", "ClusterIdStr": "123", "HotValue": "27980485", "Url": "https://www.toutiao.com/trending/123/?x=1" },
        { "Title": "头条二", "ClusterIdStr": "456", "HotValue": "42", "Url": "https://www.toutiao.com/trending/456/" }
      ]
    }"#;

    const V2EX: &str = r#"[
      { "title": "V2EX 一", "url": "https://www.v2ex.com/t/1#reply", "content": "<p>正文摘要</p>", "replies": 12 },
      { "title": "V2EX 二", "url": "https://www.v2ex.com/t/2", "content": "简述", "replies": 1 }
    ]"#;

    const JUEJIN: &str = r#"{
      "err_no": 0,
      "data": [
        {
          "content": { "title": "掘金一", "content_id": "100", "brief": "简介" },
          "content_counter": { "view": 11848, "like": 92 }
        }
      ]
    }"#;

    const THEPAPER: &str = r#"{
      "resultCode": 1,
      "data": {
        "hotNews": [
          { "name": "澎湃一", "contId": "345", "praiseTimes": 8 },
          { "name": "澎湃二", "contId": 346, "interactionNum": 3 }
        ]
      }
    }"#;

    const SSPAI: &str = r#"{
      "error": 0,
      "data": [
        { "id": 119184, "title": "少数派一", "summary": "一段摘要", "like_count": 14, "comment_count": 3 }
      ]
    }"#;

    const WEIBO: &str = r#"{
      "ok": 1,
      "data": {
        "realtime": [
          { "word": "微博热搜", "num": 123456, "note": "热", "word_scheme": "https://s.weibo.com/weibo?q=%E5%BE%AE%E5%8D%9A" },
          { "word": "广告内容", "is_ad": true }
        ]
      }
    }"#;

    const DOUYIN: &str = r#"{
      "data": {
        "word_list": [
          { "word": "抖音热点", "sentence_id": "123", "hot_value": 98765 }
        ]
      }
    }"#;

    const X_TRENDS: &str = r##"[
      {
        "trends": [
          { "name": "#AI", "query": "AI", "url": "/search?q=AI", "tweet_volume": 10000 }
        ]
      }
    ]"##;

    const IG_EXPLORE: &str = r#"<html><body>
      <script type="application/json">{"items":[{"code":"abc","taken_at":1700000000,"caption":{"text":"IG 热门内容"},"like_count":12}]}</script>
    </body></html>"#;

    const YOUTUBE_TRENDING: &str = r#"<html><script>
      var ytInitialData = {"contents":{"videoRenderer":{"videoId":"vid","title":{"runs":[{"text":"YouTube 热门"}]},"ownerText":{"runs":[{"text":"频道"}]},"viewCountText":{"simpleText":"1.2万次观看"}}}};
    </script></html>"#;

    const XHS_EXPLORE: &str = r#"<html><script>
      window.__INITIAL_STATE__={"feed":{"feeds":[{"noteCard":{"noteId":"abc","displayTitle":"小红书热点","xsecToken":"tok","user":{"nickname":"作者"},"interactInfo":{"likedCount":"1.2万"}}}]},"filters":undefined};
    </script></html>"#;

    fn ok(body: &str) -> FetchResponse {
        FetchResponse {
            status: 200,
            body: body.to_string(),
            headers: Vec::new(),
        }
    }

    #[test]
    fn provider_ids_round_trip() {
        for provider in Provider::ALL {
            assert_eq!(Provider::parse(provider.id()), Some(provider));
        }
        assert_eq!(Provider::parse("unknown"), None);
    }

    #[test]
    fn parses_zhihu_hot_list() {
        let entries = Provider::Zhihu.parse_body(ZHIHU).expect("zhihu parses");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].rank, 1);
        assert_eq!(entries[0].title, "问题一");
        assert_eq!(entries[0].url, "https://www.zhihu.com/question/1");
        assert_eq!(entries[0].summary.as_deref(), Some("一段 摘要 文本"));
        assert_eq!(entries[0].metric.as_deref(), Some("3511 万热度"));
        assert_eq!(entries[1].rank, 2);
        assert!(entries[1].summary.is_none());
    }

    #[test]
    fn parses_bilibili_and_encodes_keyword() {
        let entries = Provider::Bilibili
            .parse_body(BILIBILI)
            .expect("bilibili parses");
        assert_eq!(entries.len(), 2);
        assert_eq!(
            entries[0].url,
            "https://search.bilibili.com/all?keyword=AI%20%E7%BC%96%E7%A8%8B"
        );
        assert_eq!(entries[0].metric.as_deref(), Some("12.3 万"));
        assert!(entries[1].metric.is_none());
    }

    #[test]
    fn parses_baidu_and_skips_pinned_item() {
        let entries = Provider::Baidu.parse_body(BAIDU).expect("baidu parses");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].title, "热搜一");
        assert_eq!(entries[0].rank, 1);
        assert_eq!(entries[0].metric.as_deref(), Some("热"));
        assert_eq!(entries[1].summary.as_deref(), Some("一句描述"));
    }

    #[test]
    fn parses_toutiao_with_canonical_url() {
        let entries = Provider::Toutiao
            .parse_body(TOUTIAO)
            .expect("toutiao parses");
        assert_eq!(entries[0].url, "https://www.toutiao.com/trending/123");
        assert_eq!(entries[0].metric.as_deref(), Some("2798 万"));
        assert_eq!(entries[1].metric.as_deref(), Some("42"));
    }

    #[test]
    fn parses_v2ex_topics() {
        let entries = Provider::V2ex.parse_body(V2EX).expect("v2ex parses");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].url, "https://www.v2ex.com/t/1");
        assert_eq!(entries[0].summary.as_deref(), Some("正文摘要"));
        assert_eq!(entries[0].metric.as_deref(), Some("12 回复"));
    }

    #[test]
    fn parses_juejin_rank() {
        let entries = Provider::Juejin.parse_body(JUEJIN).expect("juejin parses");
        assert_eq!(entries[0].url, "https://juejin.cn/post/100");
        assert_eq!(entries[0].metric.as_deref(), Some("1.2 万 阅读 · 92 赞"));
    }

    #[test]
    fn parses_thepaper_hot_news() {
        let entries = Provider::ThePaper
            .parse_body(THEPAPER)
            .expect("thepaper parses");
        assert_eq!(
            entries[0].url,
            "https://www.thepaper.cn/newsDetail_forward_345"
        );
        assert_eq!(entries[0].metric.as_deref(), Some("8 赞"));
        assert_eq!(
            entries[1].url,
            "https://www.thepaper.cn/newsDetail_forward_346"
        );
        assert_eq!(entries[1].metric.as_deref(), Some("3 互动"));
    }

    #[test]
    fn parses_sspai_hot_articles() {
        let entries = Provider::Sspai.parse_body(SSPAI).expect("sspai parses");
        assert_eq!(entries[0].url, "https://sspai.com/post/119184");
        assert_eq!(entries[0].summary.as_deref(), Some("一段摘要"));
        assert_eq!(entries[0].metric.as_deref(), Some("14 赞"));
    }

    #[test]
    fn parses_weibo_and_skips_ads() {
        let entries = Provider::Weibo.parse_body(WEIBO).expect("weibo parses");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].title, "微博热搜");
        assert_eq!(entries[0].metric.as_deref(), Some("12.3 万"));
        assert_eq!(entries[0].summary.as_deref(), Some("热"));
    }

    #[test]
    fn parses_douyin_hot_search() {
        let entries = Provider::Douyin.parse_body(DOUYIN).expect("douyin parses");
        assert_eq!(entries[0].url, "https://www.douyin.com/hot/123");
        assert_eq!(entries[0].metric.as_deref(), Some("9.9 万"));
    }

    #[test]
    fn parses_x_trends() {
        let entries = Provider::X.parse_body(X_TRENDS).expect("x parses");
        assert_eq!(entries[0].url, "https://x.com/search?q=AI");
        assert_eq!(entries[0].metric.as_deref(), Some("1 万"));
        assert_eq!(entries[0].summary.as_deref(), Some("AI"));
    }

    #[test]
    fn parses_instagram_explore_script_json() {
        let entries = Provider::Instagram
            .parse_body(IG_EXPLORE)
            .expect("instagram parses");
        assert_eq!(entries[0].url, "https://www.instagram.com/p/abc");
        assert_eq!(entries[0].summary.as_deref(), Some("IG 热门内容"));
        assert_eq!(entries[0].metric.as_deref(), Some("12 赞"));
    }

    #[test]
    fn parses_youtube_trending_initial_data() {
        let entries = Provider::Youtube
            .parse_body(YOUTUBE_TRENDING)
            .expect("youtube parses");
        assert_eq!(entries[0].url, "https://www.youtube.com/watch?v=vid");
        assert_eq!(entries[0].title, "YouTube 热门");
        assert_eq!(entries[0].summary.as_deref(), Some("频道"));
        assert_eq!(entries[0].metric.as_deref(), Some("1.2万次观看"));
    }

    #[test]
    fn parses_xiaohongshu_explore_initial_state() {
        let entries = Provider::Xiaohongshu
            .parse_body(XHS_EXPLORE)
            .expect("xiaohongshu parses");
        assert_eq!(
            entries[0].url,
            "https://www.xiaohongshu.com/explore/abc?xsec_token=tok&xsec_source=pc_feed"
        );
        assert_eq!(entries[0].title, "小红书热点");
        assert_eq!(entries[0].summary.as_deref(), Some("作者"));
        assert_eq!(entries[0].metric.as_deref(), Some("1.2万 赞"));
    }

    #[test]
    fn auth_providers_are_marked_missing_until_credential_exists() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        let list = providers(&p).expect("providers");
        let weibo = list
            .iter()
            .find(|provider| provider.id == "weibo")
            .expect("weibo listed");
        assert!(weibo.requires_auth);
        assert!(!weibo.available);

        crate::store::save_credential(
            &p,
            "cred-weibo",
            "weibo",
            "微博",
            r#"{"cookie":"SUB=abc"}"#,
            1_000,
        )
        .expect("credential saves");
        let list = providers(&p).expect("providers");
        assert!(
            list.iter()
                .find(|provider| provider.id == "weibo")
                .expect("weibo listed")
                .available
        );
    }

    #[test]
    fn auth_required_provider_fails_without_network() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        let board = board(&p, "weibo", false, 1_000_000).expect("board");
        assert_eq!(board.state, HotBoardState::Failed);
        assert_eq!(board.error_kind.as_deref(), Some(error_kind::AUTH_REQUIRED));
        assert_eq!(test.fetch.calls(), 0);
    }

    #[test]
    fn credential_backed_provider_sends_cookie_and_parses() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        crate::store::save_credential(
            &p,
            "cred-weibo",
            "weibo",
            "微博",
            r#"{"cookie":"SUB=abc"}"#,
            1_000,
        )
        .expect("credential saves");
        test.fetch.enqueue_ok(ok(WEIBO));

        let board = board(&p, "weibo", false, 1_000_000).expect("board");
        assert_eq!(board.state, HotBoardState::Ready);
        assert_eq!(board.entries.len(), 1);
        let request = test.fetch.requests().pop().expect("request captured");
        assert!(request
            .headers
            .iter()
            .any(|(key, value)| key == "Cookie" && value == "SUB=abc"));
    }

    #[test]
    fn x_provider_requires_bearer_and_csrf() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        crate::store::save_credential(
            &p,
            "cred-x",
            "x-graphql",
            "X",
            r#"{"cookie":"auth_token=abc; ct0=csrf"}"#,
            1_000,
        )
        .expect("credential saves");
        let board = board(&p, "x", false, 1_000_000).expect("board");
        assert_eq!(board.state, HotBoardState::Failed);
        assert_eq!(board.error_kind.as_deref(), Some(error_kind::AUTH_REQUIRED));
        assert_eq!(test.fetch.calls(), 0);
    }

    #[test]
    fn html_body_is_unexpected_shape() {
        let error = Provider::Zhihu
            .parse_body("<html>blocked</html>")
            .unwrap_err();
        assert_eq!(error.kind(), error_kind::PARSE_UNEXPECTED_SHAPE);
    }

    #[test]
    fn empty_payload_is_unexpected_shape() {
        let error = Provider::V2ex.parse_body("[]").unwrap_err();
        assert_eq!(error.kind(), error_kind::PARSE_UNEXPECTED_SHAPE);
    }

    #[test]
    fn cache_hit_avoids_second_request() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        test.fetch.enqueue_ok(ok(ZHIHU));

        let first = board(&p, "zhihu", false, 1_000_000).expect("first board");
        assert_eq!(first.state, HotBoardState::Ready);
        assert_eq!(first.entries.len(), 2);
        assert_eq!(test.fetch.calls(), 1);

        let cached = board(&p, "zhihu", false, 1_000_000 + CACHE_TTL_MS - 1).expect("cached");
        assert_eq!(cached.entries.len(), 2);
        assert!(!cached.stale);
        assert_eq!(test.fetch.calls(), 1);
    }

    #[test]
    fn force_refetches_even_with_fresh_cache() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        test.fetch.enqueue_ok(ok(ZHIHU));
        test.fetch.enqueue_ok(ok(ZHIHU));

        board(&p, "zhihu", false, 1_000_000).expect("first board");
        let refreshed = board(&p, "zhihu", true, 1_000_000 + 1).expect("forced board");
        assert_eq!(refreshed.entries.len(), 2);
        assert_eq!(test.fetch.calls(), 2);
    }

    /// 失败窗口结束后快照仍新鲜：不得再把旧错误挂在正常榜单上。
    #[test]
    fn fresh_cache_view_does_not_carry_expired_failure() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        test.fetch.enqueue_ok(ok(ZHIHU));
        board(&p, "zhihu", false, 1_000_000).expect("first board");

        test.fetch.enqueue_err(PortError::with_detail(
            error_kind::NET_DENIED,
            "network authorization denied",
        ));
        let failed = board(&p, "zhihu", true, 1_000_001).expect("failed refresh");
        assert!(failed.stale);
        assert_eq!(failed.error_kind.as_deref(), Some(error_kind::NET_DENIED));

        // 失败窗口已过，但快照仍在缓存期内：视图是新鲜的，不带错误态。
        let fresh = board(&p, "zhihu", false, 1_000_001 + FAILURE_TTL_MS).expect("fresh cache");
        assert!(!fresh.stale);
        assert_eq!(fresh.state, HotBoardState::Ready);
        assert_eq!(fresh.entries.len(), 2);
        assert_eq!(fresh.error_kind, None);
        assert_eq!(fresh.error_detail, None);
    }

    #[test]
    fn failure_keeps_last_snapshot_and_marks_stale() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        test.fetch.enqueue_ok(ok(ZHIHU));
        board(&p, "zhihu", false, 1_000_000).expect("first board");

        test.fetch.enqueue_err(PortError::with_detail(
            error_kind::NET_DENIED,
            "network authorization denied",
        ));
        let failed = board(&p, "zhihu", true, 2_000_000).expect("failure board");
        assert_eq!(failed.state, HotBoardState::Ready);
        assert!(failed.stale);
        assert_eq!(failed.entries.len(), 2);
        assert_eq!(failed.error_kind.as_deref(), Some(error_kind::NET_DENIED));

        // 失败窗口内再读：直接复用 stale 快照，不重复出网。
        let reused = board(&p, "zhihu", false, 2_000_000 + FAILURE_TTL_MS - 1)
            .expect("stale snapshot reused");
        assert!(reused.stale);
        assert_eq!(reused.entries.len(), 2);
        assert_eq!(test.fetch.calls(), 2);
    }

    #[test]
    fn failure_without_snapshot_is_visible_and_reused() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        test.fetch.enqueue_err(PortError::with_detail(
            error_kind::NET_FAILED,
            "connection refused",
        ));

        let failed = board(&p, "v2ex", false, 1_000_000).expect("failure board");
        assert_eq!(failed.state, HotBoardState::Failed);
        assert!(failed.entries.is_empty());
        assert_eq!(failed.error_kind.as_deref(), Some(error_kind::NET_FAILED));
        assert_eq!(test.fetch.calls(), 1);

        let reused =
            board(&p, "v2ex", false, 1_000_000 + FAILURE_TTL_MS - 1).expect("reused failure");
        assert_eq!(reused.state, HotBoardState::Failed);
        assert_eq!(test.fetch.calls(), 1, "失败窗口内不重复出网");
    }

    #[test]
    fn unknown_provider_is_invalid_argument() {
        let test = TestPorts::new(1_000_000);
        let p = test.ports();
        crate::store::migrate(&p).expect("schema");
        let error = board(&p, "unknown", false, 1_000_000).unwrap_err();
        assert_eq!(error.code(), error_kind::INVALID_ARGUMENT);
    }
}
