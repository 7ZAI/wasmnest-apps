//! 呈现配额与每日入库配额（纯函数）。
//!
//! 配额只决定「呈现集合」与「入库集合」，不删除、不改写任何条目；判定顺序
//! 固定为每源 → 每圈 → 全局，保证同一输入在双端得到同一结果。

use std::collections::BTreeMap;

use crate::domain::{FeedView, Item, QuotaSettings};

/// 每日新增入库的默认上限（滚动 24 小时）。
pub const DEFAULT_INGEST_DAILY_LIMIT: u32 = 200;
/// 今日视图的默认展示总上限。
pub const DEFAULT_TODAY_TOTAL_LIMIT: u32 = 100;
/// 单一圈子的默认展示上限。
pub const DEFAULT_PER_CIRCLE_LIMIT: u32 = 40;
/// 单一来源的默认展示上限。
pub const DEFAULT_PER_SOURCE_LIMIT: u32 = 15;


/// 每日入库上限的可设置范围。
pub const MIN_INGEST_DAILY_LIMIT: u32 = 10;
pub const MAX_INGEST_DAILY_LIMIT: u32 = 2000;
/// 今日视图展示总上限的可设置范围（列表取数上限为 500）。
pub const MIN_TODAY_TOTAL_LIMIT: u32 = 10;
pub const MAX_TODAY_TOTAL_LIMIT: u32 = 500;
/// 每圈展示上限的可设置范围。
pub const MIN_PER_CIRCLE_LIMIT: u32 = 5;
pub const MAX_PER_CIRCLE_LIMIT: u32 = 500;
/// 每源展示上限的可设置范围。
pub const MIN_PER_SOURCE_LIMIT: u32 = 1;
pub const MAX_PER_SOURCE_LIMIT: u32 = 100;


/// 单一视图的展示上限；`None` 表示该维度不限制。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct QuotaLimits {
    pub total: Option<u32>,
    pub per_circle: Option<u32>,
    pub per_source: Option<u32>,
}

/// 配额判定结果；三个折叠计数之和等于「候选数 - 呈现数」。
///
/// `kept_indices` 是相对输入顺序的保留下标：每源 / 每圈折叠会让保留集合
/// 不连续，调用方必须按索引取条目，不能只取前缀。
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct QuotaSelection {
    pub candidates: u32,
    pub shown: u32,
    pub hidden_total: u32,
    pub hidden_by_source: u32,
    pub hidden_by_circle: u32,
    pub hidden_by_global: u32,
    pub kept_indices: Vec<usize>,
}

/// 校验用户填写的配额上限，越界时返回带字段名与范围的错误文本。
///
/// 前端表单只做体验层约束，这里是设置写入的权威判定。
pub fn validate_settings(quota: &QuotaSettings) -> Result<(), String> {
    let checks = [
        (
            "ingestDailyLimit",
            quota.ingest_daily_limit,
            MIN_INGEST_DAILY_LIMIT,
            MAX_INGEST_DAILY_LIMIT,
        ),
        (
            "todayTotalLimit",
            quota.today_total_limit,
            MIN_TODAY_TOTAL_LIMIT,
            MAX_TODAY_TOTAL_LIMIT,
        ),
        (
            "perCircleLimit",
            quota.per_circle_limit,
            MIN_PER_CIRCLE_LIMIT,
            MAX_PER_CIRCLE_LIMIT,
        ),
(
            "perSourceLimit",
            quota.per_source_limit,
            MIN_PER_SOURCE_LIMIT,
            MAX_PER_SOURCE_LIMIT,
        ),
    ];
    for (field, value, min, max) in checks {
        if !(min..=max).contains(&value) {
            return Err(format!("{field} must be within {min}..={max}"));
        }
    }
    Ok(())
}

/// 视图对应的展示上限；收藏视图不设上限。
pub fn limits_for(view: FeedView, quota: &QuotaSettings) -> Option<QuotaLimits> {
    match view {
        FeedView::Today => Some(QuotaLimits {
            total: Some(quota.today_total_limit),
            per_circle: Some(quota.per_circle_limit),
            per_source: Some(quota.per_source_limit),
        }),

        FeedView::Saved => None,
    }
}

/// 按「每源 → 每圈 → 全局」截取已排序候选的前缀。
///
/// 被更窄配额挡住的条目不再消耗后续名额；每个圈子独立计数，`None` 表示
/// 未分组，所有未分组条目共用同一上限。
pub fn select(items: &[Item], limits: QuotaLimits) -> QuotaSelection {
    let mut per_source: BTreeMap<&str, u32> = BTreeMap::new();
    let mut per_circle: BTreeMap<Option<&str>, u32> = BTreeMap::new();
    let mut result = QuotaSelection {
        candidates: items.len() as u32,
        ..QuotaSelection::default()
    };

    for (index, item) in items.iter().enumerate() {
        if let Some(limit) = limits.per_source {
            let used = per_source
                .get(item.source_id.as_str())
                .copied()
                .unwrap_or(0);
            if used >= limit {
                result.hidden_by_source += 1;
                continue;
            }
            *per_source.entry(item.source_id.as_str()).or_insert(0) += 1;
        }

        let circle_key = item.circle_id.as_deref();
        if let Some(limit) = limits.per_circle {
            let used = per_circle.get(&circle_key).copied().unwrap_or(0);
            if used >= limit {
                result.hidden_by_circle += 1;
                continue;
            }
            *per_circle.entry(circle_key).or_insert(0) += 1;
        }

        if let Some(limit) = limits.total {
            if result.shown >= limit {
                result.hidden_by_global += 1;
                continue;
            }
        }
        result.shown += 1;
        result.kept_indices.push(index);
    }

    result.hidden_total =
        result.hidden_by_source + result.hidden_by_circle + result.hidden_by_global;
    result
}

/// 入库候选的排序键；不复制条目正文，避免配额层持有大对象。
#[derive(Debug, Clone, PartialEq)]
pub struct IngestCandidate {
    pub parse_index: usize,
    pub source_id: String,
    pub source_weight: f64,
}

/// 按源权重降序 → 源标识升序 → 解析顺序升序排序。
pub fn order_for_ingest(candidates: &mut [IngestCandidate]) {
    candidates.sort_by(|left, right| {
        right
            .source_weight
            .total_cmp(&left.source_weight)
            .then_with(|| left.source_id.cmp(&right.source_id))
            .then_with(|| left.parse_index.cmp(&right.parse_index))
    });
}

/// 在已排序候选里保留前 `remaining` 条，返回保留下标与丢弃数。
///
/// 下标相对传入顺序（调用方通常先执行 [`order_for_ingest`]）；`remaining`
/// 超过候选数时全部保留。
pub fn retain_for_ingest(candidates: &[IngestCandidate], remaining: u32) -> (Vec<usize>, u32) {
    let keep = remaining.min(candidates.len() as u32) as usize;
    let kept = (0..keep).collect();
    let dropped = candidates.len() as u32 - keep as u32;
    (kept, dropped)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, source: &str, circle: Option<&str>) -> Item {
        Item {
            id: id.to_string(),
            title: id.to_string(),
            url: format!("https://example.com/{id}"),
            summary: None,
            published_at: 0,
            first_seen_at: 0,
            lang: None,
            author: None,
            source_id: source.to_string(),
            source_name: source.to_string(),
            circle_id: circle.map(str::to_string),
            circle_name: String::new(),
            read: false,
            favorite: false,
            favorited_at: None,
            origin_count: 1,
            score: 0.0,
            origins: Vec::new(),
        }
    }

    fn candidate(parse_index: usize, source_id: &str, source_weight: f64) -> IngestCandidate {
        IngestCandidate {
            parse_index,
            source_id: source_id.to_string(),
            source_weight,
        }
    }

    #[test]
    fn limits_match_view_contract() {
        let quota = QuotaSettings::default();
        assert_eq!(
            limits_for(FeedView::Today, &quota),
            Some(QuotaLimits {
                total: Some(DEFAULT_TODAY_TOTAL_LIMIT),
                per_circle: Some(DEFAULT_PER_CIRCLE_LIMIT),
                per_source: Some(DEFAULT_PER_SOURCE_LIMIT),
            })
        );

        assert_eq!(limits_for(FeedView::Saved, &quota), None);
    }

    #[test]
    fn custom_quota_replaces_every_presented_limit() {
        let quota = QuotaSettings {
            ingest_daily_limit: 500,
            today_total_limit: 80,
            per_circle_limit: 30,
            per_source_limit: 8,
        };
        assert_eq!(
            limits_for(FeedView::Today, &quota),
            Some(QuotaLimits {
                total: Some(80),
                per_circle: Some(30),
                per_source: Some(8),
            })
        );
    }

    #[test]
    fn quota_settings_validation_covers_each_boundary() {
        assert!(validate_settings(&QuotaSettings::default()).is_ok());

        let base = QuotaSettings::default();
        let invalid = [
            QuotaSettings {
                ingest_daily_limit: MIN_INGEST_DAILY_LIMIT - 1,
                ..base
            },
            QuotaSettings {
                today_total_limit: MAX_TODAY_TOTAL_LIMIT + 1,
                ..base
            },
            QuotaSettings {
                per_circle_limit: MIN_PER_CIRCLE_LIMIT - 1,
                ..base
            },
            QuotaSettings {
                per_source_limit: MAX_PER_SOURCE_LIMIT + 1,
                ..base
            },

        ];
        for quota in invalid {
            assert!(
                validate_settings(&quota).is_err(),
                "quota {quota:?} must fail"
            );
        }

        let min = QuotaSettings {
            ingest_daily_limit: MIN_INGEST_DAILY_LIMIT,
            today_total_limit: MIN_TODAY_TOTAL_LIMIT,
            per_circle_limit: MIN_PER_CIRCLE_LIMIT,
            per_source_limit: MIN_PER_SOURCE_LIMIT,
        };
        assert!(validate_settings(&min).is_ok());
        let max = QuotaSettings {
            ingest_daily_limit: MAX_INGEST_DAILY_LIMIT,
            today_total_limit: MAX_TODAY_TOTAL_LIMIT,
            per_circle_limit: MAX_PER_CIRCLE_LIMIT,
            per_source_limit: MAX_PER_SOURCE_LIMIT,
        };
        assert!(validate_settings(&max).is_ok());
    }

    #[test]
    fn zero_candidates_returns_empty_selection() {
        let selection = select(
            &[],
            QuotaLimits {
                total: Some(100),
                per_circle: Some(40),
                per_source: Some(15),
            },
        );
        assert_eq!(selection, QuotaSelection::default());
        assert_eq!(selection.hidden_total, 0);
    }

    #[test]
    fn exactly_total_limit_is_not_folded() {
        let items: Vec<Item> = (0..100)
            .map(|index| item(&format!("i{index}"), &format!("s{index}"), None))
            .collect();
        let selection = select(
            &items,
            QuotaLimits {
                total: Some(100),
                per_circle: None,
                per_source: None,
            },
        );
        assert_eq!(selection.shown, 100);
        assert_eq!(selection.hidden_total, 0);
        assert_eq!(selection.candidates, 100);
    }

    #[test]
    fn total_limit_folds_the_tail() {
        let items: Vec<Item> = (0..101)
            .map(|index| item(&format!("i{index}"), &format!("s{index}"), None))
            .collect();
        let selection = select(
            &items,
            QuotaLimits {
                total: Some(100),
                per_circle: None,
                per_source: None,
            },
        );
        assert_eq!(selection.shown, 100);
        assert_eq!(selection.hidden_by_global, 1);
        assert_eq!(selection.hidden_total, 1);
        assert_eq!(
            selection.hidden_total,
            selection.candidates - selection.shown
        );
    }

    #[test]
    fn source_limit_folds_after_fifteen() {
        let items: Vec<Item> = (0..40)
            .map(|index| item(&format!("i{index}"), "s1", None))
            .collect();
        let selection = select(
            &items,
            QuotaLimits {
                total: None,
                per_circle: None,
                per_source: Some(15),
            },
        );
        assert_eq!(selection.shown, 15);
        assert_eq!(selection.hidden_by_source, 25);
        assert_eq!(selection.hidden_total, 25);
    }

    #[test]
    fn circle_limit_takes_forty_after_source_limit() {
        let mut items = Vec::new();
        for source in 0..5 {
            for index in 0..30 {
                items.push(item(
                    &format!("s{source}-i{index}"),
                    &format!("s{source}"),
                    Some("c1"),
                ));
            }
        }
        let selection = select(
            &items,
            QuotaLimits {
                total: None,
                per_circle: Some(40),
                per_source: Some(15),
            },
        );
        assert_eq!(selection.shown, 40);
        assert_eq!(selection.hidden_by_source, 75);
        assert_eq!(selection.hidden_by_circle, 35);
        assert_eq!(selection.hidden_total, 110);
        assert_eq!(
            selection.hidden_total,
            selection.candidates - selection.shown
        );

        let mut per_source = BTreeMap::new();
        for index in &selection.kept_indices {
            let kept = &items[*index];
            *per_source.entry(kept.source_id.as_str()).or_insert(0) += 1;
        }
        assert!(per_source.values().all(|count| *count <= 15));
    }

    #[test]
    fn cross_circle_and_source_counters_are_identity() {
        let mut items = Vec::new();
        for source in 0..4 {
            for circle in 0..3 {
                for index in 0..12 {
                    items.push(item(
                        &format!("s{source}-c{circle}-i{index}"),
                        &format!("s{source}"),
                        Some(&format!("c{circle}")),
                    ));
                }
            }
        }
        let selection = select(
            &items,
            QuotaLimits {
                total: Some(100),
                per_circle: Some(40),
                per_source: Some(15),
            },
        );
        assert_eq!(
            selection.hidden_total,
            selection.candidates - selection.shown
        );
        assert_eq!(
            selection.hidden_total,
            selection.hidden_by_source + selection.hidden_by_circle + selection.hidden_by_global
        );
        assert!(selection.shown <= 100);
    }

    #[test]
    fn ungrouped_items_share_one_circle_bucket() {
        let items: Vec<Item> = (0..45)
            .map(|index| item(&format!("i{index}"), &format!("s{index}"), None))
            .collect();
        let selection = select(
            &items,
            QuotaLimits {
                total: None,
                per_circle: Some(40),
                per_source: None,
            },
        );
        assert_eq!(selection.shown, 40);
        assert_eq!(selection.hidden_by_circle, 5);
    }

    #[test]
    fn selection_is_deterministic_and_prefix_stable() {
        let items: Vec<Item> = (0..120)
            .map(|index| {
                item(
                    &format!("i{index}"),
                    &format!("s{}", index % 9),
                    Some(&format!("c{}", index % 3)),
                )
            })
            .collect();
        let limits = QuotaLimits {
            total: Some(100),
            per_circle: Some(40),
            per_source: Some(15),
        };
        let first = select(&items, limits);
        let second = select(&items, limits);
        assert_eq!(first, second);
        let first_ids: Vec<&str> = first
            .kept_indices
            .iter()
            .map(|index| items[*index].id.as_str())
            .collect();
        let second_ids: Vec<&str> = second
            .kept_indices
            .iter()
            .map(|index| items[*index].id.as_str())
            .collect();
        assert_eq!(first_ids, second_ids);
    }

    #[test]
    fn ingest_order_uses_weight_then_source_then_parse_index() {
        let mut candidates = vec![
            candidate(2, "b", 1.0),
            candidate(1, "a", 1.0),
            candidate(0, "c", 2.0),
            candidate(3, "a", 1.0),
        ];
        order_for_ingest(&mut candidates);
        let order: Vec<(String, usize)> = candidates
            .iter()
            .map(|entry| (entry.source_id.clone(), entry.parse_index))
            .collect();
        assert_eq!(
            order,
            vec![
                ("c".to_string(), 0),
                ("a".to_string(), 1),
                ("a".to_string(), 3),
                ("b".to_string(), 2),
            ]
        );
    }

    #[test]
    fn retain_for_ingest_boundaries() {
        let candidates = vec![candidate(0, "a", 1.0), candidate(1, "b", 1.0)];
        assert_eq!(retain_for_ingest(&candidates, 0), (Vec::new(), 2));
        assert_eq!(retain_for_ingest(&candidates, 2), (vec![0, 1], 0));
        assert_eq!(retain_for_ingest(&candidates, 5), (vec![0, 1], 0));
        assert_eq!(retain_for_ingest(&[], 5), (Vec::new(), 0));
        assert_eq!(retain_for_ingest(&[], 0), (Vec::new(), 0));
    }
}
