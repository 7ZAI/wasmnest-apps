//! 人民网首页列表解析。
//!
//! 人民网首页是静态 HTML，新闻条目以文章链接形式出现；这里只取 `*.people.cn`
//! 的 `/n1/<年>/<月日>/` 文章链接，按 URL 去重并从链接路径推导发布日期。
//! 只认 `www.people.com.cn` / `people.com.cn`；结构变化返回 `parse.unexpected_shape`。

use super::{AdapterError, AuthSecret, DEFAULT_USER_AGENT};
use crate::ports::FetchRequest;
use crate::urlutil::{clean_summary, normalize_url, resolve_url, strip_tags};
use crate::RawItem;
use std::collections::HashSet;

/// 内置源允许的站点。
const HOSTS: [&str; 2] = ["www.people.com.cn", "people.com.cn"];

/// 首页只收集这些频道的文章（国内新闻圈子不混入国际、文娱等频道）。
const DOMESTIC_HOSTS: [&str; 10] = [
    "politics.people.com.cn",
    "cpc.people.com.cn",
    "society.people.com.cn",
    "finance.people.com.cn",
    "www.people.com.cn",
    "www.people.cn",
    "fanfu.people.com.cn",
    "dangjian.people.com.cn",
    "renshi.people.com.cn",
    "gba.people.cn",
];

/// 构造首页请求。
pub fn build_request(url: &str, _auth: Option<&AuthSecret>) -> Result<FetchRequest, AdapterError> {
    let trimmed = url.trim();
    let host =
        host_of(trimmed).ok_or_else(|| AdapterError::invalid("people source url has no host"))?;
    if !HOSTS.contains(&host) {
        return Err(AdapterError::invalid(
            "people source url must be www.people.com.cn or people.com.cn",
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
            ("Accept-Language".to_string(), "zh-CN,zh;q=0.9".to_string()),
            (
                "Referer".to_string(),
                "https://www.people.com.cn/".to_string(),
            ),
            ("User-Agent".to_string(), DEFAULT_USER_AGENT.to_string()),
        ],
        body: None,
    })
}

/// 解析首页 HTML，返回国内频道文章条目。
pub fn parse(body: &str, base_url: &str, _now_ms: i64) -> Result<Vec<RawItem>, AdapterError> {
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    let html = strip_raw_blocks(body);
    for anchor in anchors(&html) {
        let Some(title) = clean_summary(&anchor.text) else {
            continue;
        };
        if title.chars().count() < 10 {
            continue;
        }
        let Some(resolved) = resolve_url(base_url, &anchor.href) else {
            continue;
        };
        let Some(url) = normalize_url(&resolved) else {
            continue;
        };
        if !is_domestic_article(&url) {
            continue;
        }
        let Some(published_at) = article_date(&url).and_then(date_ms) else {
            continue;
        };
        if !seen.insert(url.clone()) {
            continue;
        }
        items.push(RawItem {
            title: title.clone(),
            url,
            published_at: Some(published_at),
            summary: None,
            content: None,
            author: None,
            lang: Some("zh".to_string()),
            source_title: Some(title),
        });
    }
    if items.is_empty() {
        return Err(AdapterError::unexpected(
            "people homepage has no article links; page shape may have changed",
        ));
    }
    Ok(items)
}

/// 去掉 `<script>` / `<style>` 的内容，避免 CSS / JS 里的尖括号干扰拉取式 tokenizer。
fn strip_raw_blocks(html: &str) -> String {
    let without_script = strip_one_raw_block(html, "script");
    strip_one_raw_block(&without_script, "style")
}

fn strip_one_raw_block(html: &str, tag: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    loop {
        let lower = rest.to_ascii_lowercase();
        let open = format!("<{tag}");
        let Some(offset) = lower.find(&open) else {
            out.push_str(rest);
            break;
        };
        let name_end = offset + open.len();
        let delimiter = rest[name_end..].chars().next();
        if !matches!(
            delimiter,
            Some(' ') | Some('>') | Some('\t') | Some('\n') | Some('\r')
        ) {
            out.push_str(&rest[..name_end]);
            rest = &rest[name_end..];
            continue;
        }
        out.push_str(&rest[..offset]);
        let close = format!("</{tag}");
        let Some(close_offset) = lower[name_end..].find(&close) else {
            break;
        };
        let close_start = name_end + close_offset;
        let Some(gt_offset) = lower[close_start..].find('>') else {
            break;
        };
        rest = &rest[close_start + gt_offset + 1..];
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Anchor {
    href: String,
    text: String,
}

fn anchors(html: &str) -> Vec<Anchor> {
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut pos = 0;
    while let Some(relative) = lower[pos..].find("<a") {
        let start = pos + relative;
        let name_end = start + 2;
        let delimiter = lower[name_end..].chars().next();
        if !matches!(
            delimiter,
            Some(' ') | Some('>') | Some('\t') | Some('\n') | Some('\r')
        ) {
            pos = name_end;
            continue;
        }
        let Some(tag_end) = tag_end(&lower, name_end) else {
            break;
        };
        let open_end = tag_end + 1;
        let Some(close_relative) = lower[open_end..].find("</a") else {
            break;
        };
        let close_start = open_end + close_relative;
        if let Some(href) = href_from_tag(&html[name_end..tag_end]) {
            let text = strip_tags(&html[open_end..close_start]);
            if !text.trim().is_empty() {
                out.push(Anchor { href, text });
            }
        }
        let Some(close_end) = lower[close_start..].find('>') else {
            break;
        };
        pos = close_start + close_end + 1;
    }
    out
}

/// 找开标签的 `>`，跳过引号里的 `>`。
fn tag_end(lower: &str, from: usize) -> Option<usize> {
    let mut quote = None;
    for (offset, ch) in lower[from..].char_indices() {
        match ch {
            '"' | '\'' if quote.is_none() => quote = Some(ch),
            c if quote == Some(c) => quote = None,
            '>' if quote.is_none() => return Some(from + offset),
            _ => {}
        }
    }
    None
}

/// 从开标签属性串里取 `href`（支持单双引号与不带引号）。
fn href_from_tag(tag: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    for (index, _) in lower.match_indices("href") {
        let boundary = lower[..index]
            .chars()
            .next_back()
            .is_none_or(|ch| ch.is_whitespace());
        if !boundary {
            continue;
        }
        let rest = tag[index + 4..].trim_start();
        let rest = rest.strip_prefix('=')?.trim_start();
        let quote = rest.chars().next()?;
        if quote == '"' || quote == '\'' {
            let end = rest[1..].find(quote)?;
            let value = rest[1..1 + end].trim();
            return (!value.is_empty()).then(|| value.to_string());
        }
        let end = rest
            .find(|ch: char| ch.is_whitespace() || ch == '>')
            .unwrap_or(rest.len());
        let value = rest[..end].trim();
        return (!value.is_empty()).then(|| value.to_string());
    }
    None
}

fn host_of(url: &str) -> Option<&str> {
    url.split_once("://")
        .and_then(|(_, rest)| rest.split(['/', '?', '#']).next())
}

fn is_domestic_article(url: &str) -> bool {
    let Some(host) = host_of(url) else {
        return false;
    };
    if !DOMESTIC_HOSTS.contains(&host) {
        return false;
    }
    article_date(url).is_some()
}

/// `/n1/2026/1213/c1024-40850339.html` → `(2026, 12, 13)`。
fn article_date(url: &str) -> Option<(i64, u32, u32)> {
    let rest = &url[url.find("/n1/")? + 4..];
    let mut parts = rest.split('/');
    let year: i64 = parts.next()?.parse().ok()?;
    let month_day = parts.next()?;
    if month_day.len() != 4 || parts.next().is_none_or(str::is_empty) {
        return None;
    }
    let month: u32 = month_day[..2].parse().ok()?;
    let day: u32 = month_day[2..].parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    Some((year, month, day))
}

/// 链接日期按北京时间当天零点入库（首页不提供每条的时分秒）。
fn date_ms((year, month, day): (i64, u32, u32)) -> Option<i64> {
    let raw = format!("{year:04}-{month:02}-{day:02}T00:00:00+08:00");
    crate::datetime::parse_rfc3339(&raw)
}

#[cfg(test)]
mod tests {

    use super::*;

    fn page(anchors: &str) -> String {
        format!("<html><body>{anchors}</body></html>")
    }

    #[test]
    fn parses_domestic_article_and_skips_other_channels() {
        let body = page(
            &[
                r#"<a href="http://politics.people.com.cn/n1/2026/1213/c1024-40850339.html">"#,
                "习近平离京赴迈阿密出席二十国集团领导人第二十一次峰会</a>",
                r#"<a href="https://world.people.com.cn/n1/2026/1213/c1002-40850157.html">"#,
                "中国驻美国大使希望推动中美关系稳定发展</a>",
                r#"<a href="http://politics.people.com.cn/n1/2026/1213/c1024-40850339.html">"#,
                "12月13日上午，国家主席习近平乘专机离开北京，应美国总统邀请",
                "赴迈阿密出席峰会</a>",
                r#"<a href="/n1/2026/1213/c461001-40850368.html">一起秒懂二十国集团峰会</a>"#,
            ]
            .concat(),
        );
        let items = parse(&body, "http://www.people.com.cn/", 0).expect("parse");
        assert_eq!(items.len(), 2);
        assert_eq!(
            items[0].title,
            "习近平离京赴迈阿密出席二十国集团领导人第二十一次峰会"
        );
        assert_eq!(
            items[0].url,
            "http://politics.people.com.cn/n1/2026/1213/c1024-40850339.html"
        );
        assert_eq!(items[0].published_at, date_ms((2026, 12, 13)));
        assert_eq!(items[1].title, "一起秒懂二十国集团峰会");
        assert_eq!(
            items[1].url,
            "http://www.people.com.cn/n1/2026/1213/c461001-40850368.html"
        );
    }

    #[test]
    fn keeps_first_title_for_duplicate_url() {
        let body = page(
            &[
                r#"<a href="http://society.people.com.cn/n1/2026/1212/c1008-40850000.html">"#,
                "北京发布寒潮蓝色预警信号请注意防寒保暖</a>",
                r#"<a href="http://society.people.com.cn/n1/2026/1212/c1008-40850000.html">"#,
                "另一段较长的摘要文字不应覆盖原标题</a>",
            ]
            .concat(),
        );
        let items = parse(&body, "http://www.people.com.cn/", 0).expect("parse");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "北京发布寒潮蓝色预警信号请注意防寒保暖");
    }

    #[test]
    fn empty_page_is_unexpected_shape() {
        let err = parse("<html><body></body></html>", "http://www.people.com.cn/", 0).unwrap_err();
        assert_eq!(
            err.kind(),
            crate::domain::error_kind::PARSE_UNEXPECTED_SHAPE
        );
    }

    #[test]
    fn build_request_rejects_other_hosts() {
        assert!(build_request("http://www.people.com.cn/", None).is_ok());
        let err = build_request("https://example.com/", None).unwrap_err();
        assert_eq!(err.kind(), crate::domain::error_kind::INVALID_ARGUMENT);
    }

    #[test]
    fn article_date_rejects_malformed_urls() {
        assert_eq!(
            article_date("http://politics.people.com.cn/n1/2026/1213/c1024-1.html"),
            Some((2026, 12, 13))
        );
        assert_eq!(
            article_date("http://politics.people.com.cn/n1/2026/13/c1024-1.html"),
            None
        );
        assert_eq!(
            article_date("http://politics.people.com.cn/n1/2026/1213/"),
            None
        );
    }
}
