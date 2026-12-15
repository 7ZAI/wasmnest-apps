//! 澎湃新闻频道页解析。
//!
//! 页面由 Next.js 服务端渲染，完整列表在 `__NEXT_DATA__` 的内嵌 JSON 里，
//! 只发一次 HTTP 请求即可拿到标题、链接与发布时间，不需要无头浏览器。
//! 只认 `www.thepaper.cn`；HTML 结构变化返回 `parse.unexpected_shape`，不空返回。

use super::{AdapterError, AuthSecret, DEFAULT_USER_AGENT};

use crate::ports::FetchRequest;
use crate::urlutil::{clean_summary, resolve_url};
use crate::RawItem;
use serde_json::Value;
use std::collections::HashSet;

/// 内置源允许的站点。
const HOST_PREFIX: &str = "https://www.thepaper.cn/";

/// 构造频道页请求。
pub fn build_request(url: &str, _auth: Option<&AuthSecret>) -> Result<FetchRequest, AdapterError> {
    let trimmed = url.trim();
    if !trimmed.starts_with(HOST_PREFIX) {
        return Err(AdapterError::invalid(
            "thepaper source url must be under https://www.thepaper.cn/",
        ));
    }
    Ok(FetchRequest {
        method: "GET".to_string(),
        url: trimmed.to_string(),
        headers: vec![
            (
                "Accept".to_string(),
                "text/html,application/xhtml+xml".to_string(),
            ),
            ("User-Agent".to_string(), DEFAULT_USER_AGENT.to_string()),
        ],
        body: None,
    })
}

/// 解析频道页或首页的 `__NEXT_DATA__`。
///
/// 频道页形如 `/props/pageProps/data/data/list`；首页则在
/// `/props/pageProps/data/recommendChannels[*].contentList`。两种结构都取标题、
/// 原文链接与发布时间，其余展示字段不落库。
pub fn parse(body: &str, base_url: &str, _now_ms: i64) -> Result<Vec<RawItem>, AdapterError> {
    let json = extract_next_data(body)?;
    let root: Value = serde_json::from_str(json).map_err(|err| {
        AdapterError::unexpected(format!("thepaper __NEXT_DATA__ is not valid JSON: {err}"))
    })?;

    if let Some(list) = root
        .pointer("/props/pageProps/data/data/list")
        .and_then(Value::as_array)
    {
        return checked_items(list.len(), collect_items(list, base_url));
    }
    if let Some(channels) = root
        .pointer("/props/pageProps/data/recommendChannels")
        .and_then(Value::as_array)
    {
        let mut entries = 0;
        let mut items = Vec::new();
        for channel in channels {
            if let Some(list) = channel.get("contentList").and_then(Value::as_array) {
                entries += list.len();
                items.extend(collect_items(list, base_url));
            }
        }
        return checked_items(entries, items);
    }

    Err(AdapterError::unexpected(
        "thepaper page changed: channel list not found in __NEXT_DATA__",
    ))
}

fn checked_items(entries: usize, items: Vec<RawItem>) -> Result<Vec<RawItem>, AdapterError> {
    if entries > 0 && items.is_empty() {
        return Err(AdapterError::unexpected(
            "thepaper list has entries but none carries a title and link",
        ));
    }
    Ok(items)
}

fn extract_next_data(body: &str) -> Result<&str, AdapterError> {
    let marker = "id=\"__NEXT_DATA__\"";
    let id_pos = body
        .find(marker)
        .ok_or_else(|| AdapterError::unexpected("thepaper page has no __NEXT_DATA__ script"))?;
    let open_end = body[id_pos..]
        .find('>')
        .map(|offset| id_pos + offset + 1)
        .ok_or_else(|| AdapterError::no_feed("thepaper script tag is not closed"))?;
    let close = body[open_end..]
        .find("</script>")
        .map(|offset| open_end + offset)
        .ok_or_else(|| AdapterError::no_feed("thepaper __NEXT_DATA__ is not closed"))?;
    Ok(body[open_end..close].trim())
}

fn collect_items(list: &[Value], base_url: &str) -> Vec<RawItem> {
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for entry in list {
        let Some(title) = entry
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|title| !title.is_empty())
        else {
            continue;
        };
        let Some(url) = item_url(entry, base_url) else {
            continue;
        };
        if !seen.insert(url.clone()) {
            continue;
        }
        let published_at = number_field(entry, "pubTimeLong").or_else(|| {
            entry
                .get("publishTime")
                .and_then(Value::as_str)
                .and_then(crate::datetime::parse_any)
        });
        let summary = entry
            .get("summary")
            .and_then(Value::as_str)
            .and_then(clean_summary);
        let author = entry
            .get("trackAuthor")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|author| !author.is_empty())
            .map(str::to_string);
        items.push(RawItem {
            title: title.to_string(),
            url,
            published_at,
            summary,
            content: None,
            author,
            lang: Some("zh".to_string()),
            source_title: Some(title.to_string()),
        });
    }
    items
}

fn item_url(entry: &Value, base_url: &str) -> Option<String> {
    if let Some(link) = entry
        .get("link")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|link| !link.is_empty())
    {
        if let Some(url) = resolve_url(base_url, link) {
            return Some(url);
        }
    }
    let cont_id = match entry.get("contId")? {
        Value::String(raw) => raw.trim().to_string(),
        Value::Number(raw) => raw.as_i64()?.to_string(),
        _ => return None,
    };
    if cont_id.is_empty() || !cont_id.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    Some(format!(
        "https://www.thepaper.cn/newsDetail_forward_{cont_id}"
    ))
}

fn number_field(entry: &Value, key: &str) -> Option<i64> {
    match entry.get(key)? {
        Value::Number(value) => value.as_i64(),
        Value::String(raw) => raw.parse().ok(),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::error_kind;

    fn page_with(json: &str) -> String {
        format!(
            "<html><body><script id=\"__NEXT_DATA__\" type=\"application/json\">{json}</script></body></html>"
        )
    }

    #[test]
    fn parses_channel_list_items() {
        let body = page_with(
            &[
                r#"{"props":{"pageProps":{"data":{"data":{"nodeInfo":{"name":"时事"},"list":["#,
                r#"{"contId":"34691470","link":"","name":"上海跨年迎新消费季启动","#,
                r#""pubTimeLong":1797168501627,"trackAuthor":"澎湃新闻记者 张三"},"#,
                r#"{"contId":34691553,"link":"","name":"著名元史学者周良霄逝世","#,
                r#""pubTimeLong":1797166283387}"#,
                "]}}}}}",
            ]
            .concat(),
        );
        let items = parse(&body, "https://www.thepaper.cn/channel_25950", 0).expect("parse");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "上海跨年迎新消费季启动");
        assert_eq!(
            items[0].url,
            "https://www.thepaper.cn/newsDetail_forward_34691470"
        );
        assert_eq!(items[0].published_at, Some(1_797_168_501_627));
        assert_eq!(items[0].author.as_deref(), Some("澎湃新闻记者 张三"));
        assert_eq!(
            items[1].url,
            "https://www.thepaper.cn/newsDetail_forward_34691553"
        );
    }

    #[test]
    fn parses_homepage_recommend_channels() {
        let body = page_with(
            r#"{"props":{"pageProps":{"data":{"recommendChannels":[{"contentList":[
                {"contId":"1","name":"首页推荐一","pubTimeLong":1}
            ]}]}}}}"#,
        );
        let items = parse(&body, "https://www.thepaper.cn/", 0).expect("parse");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].url, "https://www.thepaper.cn/newsDetail_forward_1");
    }

    #[test]
    fn external_link_wins_over_cont_id() {
        let body = page_with(
            r#"{"props":{"pageProps":{"data":{"data":{"list":[
                {"contId":"1","link":"https://example.com/a","name":"外链文章"}
            ]}}}}}"#,
        );
        let items = parse(&body, "https://www.thepaper.cn/channel_25950", 0).expect("parse");
        assert_eq!(items[0].url, "https://example.com/a");
    }

    #[test]
    fn missing_next_data_is_unexpected_shape() {
        let err = parse("<html></html>", "https://www.thepaper.cn/", 0).unwrap_err();
        assert_eq!(err.kind(), error_kind::PARSE_UNEXPECTED_SHAPE);
    }

    #[test]
    fn missing_list_is_unexpected_shape() {
        let body = page_with(r#"{"props":{"pageProps":{"data":{}}}}"#);
        let err = parse(&body, "https://www.thepaper.cn/", 0).unwrap_err();
        assert_eq!(err.kind(), error_kind::PARSE_UNEXPECTED_SHAPE);
    }

    #[test]
    fn only_thepaper_host_is_allowed() {
        let err = build_request("https://example.com/channel", None).unwrap_err();
        assert_eq!(err.kind(), error_kind::INVALID_ARGUMENT);
        assert!(build_request("https://www.thepaper.cn/channel_25950", None).is_ok());
    }
}
