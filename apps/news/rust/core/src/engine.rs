//! 抓取引擎与视图装配：把端口、适配器、去重与排序串成一条完整路径。
//!
//! 编排层只做决定，不做 I/O：出网、读写库、剪贴板全在端口后面。

use crate::adapters::{self, AdapterError, AuthSecret, Step};
use crate::budget::{Budget, StopReason, REFRESH_SOURCE_BUDGET};
use crate::dedup::{self, Decision, ExistingItem};
use crate::domain::{
    error_kind, AiBatchSummaryResult, AiSummaryResult, Circle, Feed, FeedQuery, FeedView,
    FetchLogEntry, Item, Origin, QuotaLimitsView, QuotaReport, RawItem, RefreshOutcome, SearchHit,
    Settings, Source, SourceFetchResult, SourceKind, SourceState, TodaySummaryEntry,
    UNGROUPED_CIRCLE_ID,
};
use crate::ports::{PortError, Ports};
use crate::quota;
use crate::reader;
use crate::schedule;
use crate::store;
use crate::summary;
use crate::urlutil;
use crate::views;

/// 刷新口径。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefreshMode {
    /// 用户显式刷新：绕过退避，仅受每源 60 秒防抖约束。
    Manual,
    /// 定时节拍 / 激活补抓：退避优先，未退避时按 15 分钟节拍。
    Auto,
    /// 回前台补抓：只看「上次成功是否超过 15 分钟」，退避中的源不动。
    Stale,
}

/// 一次批处理的执行口径。
#[derive(Debug, Clone, Copy)]
pub struct RefreshRequest {
    pub mode: RefreshMode,
    /// 是否尊重退避（助手工具要求退避中直接报错，不必替用户强闯）。
    pub respect_backoff: bool,
}

impl RefreshRequest {
    /// 界面手动刷新。
    pub fn manual() -> Self {
        Self {
            mode: RefreshMode::Manual,
            respect_backoff: false,
        }
    }

    /// 助手工具刷新（退避中报错）。
    pub fn tool() -> Self {
        Self {
            mode: RefreshMode::Manual,
            respect_backoff: true,
        }
    }

    /// 定时节拍。
    pub fn auto() -> Self {
        Self {
            mode: RefreshMode::Auto,
            respect_backoff: true,
        }
    }

    /// 回前台补抓。
    pub fn stale() -> Self {
        Self {
            mode: RefreshMode::Stale,
            respect_backoff: true,
        }
    }
}

// ==================== 生命周期 ====================

/// 激活期初始化：建表、播种默认源、清理过期数据。
pub fn init(p: &Ports<'_>, now_ms: i64) -> Result<u32, PortError> {
    store::migrate(p)?;
    store::seed_defaults(p, now_ms)?;
    let removed = store::cleanup(p, now_ms)?;
    if removed > 0 {
        p.log
            .log_info(&format!("news cleanup removed {removed} stale items"));
    }
    Ok(removed)
}

// ==================== 视图 ====================

/// 计算一条信息条在当前源 / 圈子权重下的分数与来源归属。
///
/// 合并条目的权重取「各来源最大」：与抓取先后无关，谁先抓到都不影响排序。
fn apply_weights(
    item: &mut Item,
    origins: &[Origin],
    sources: &[Source],
    circles: &[Circle],
    now_ms: i64,
) {
    let mut best_weight = 0.0f64;
    for origin in origins {
        let Some(source) = sources.iter().find(|s| s.id == origin.source_id) else {
            // 删源时已清掉它的 item_origins；仍残留的归属不参与权重，但保留在计数里。
            continue;
        };
        let circle_weight = source
            .circle_id
            .as_ref()
            .and_then(|id| circles.iter().find(|c| &c.id == id))
            .map(|c| c.weight)
            .unwrap_or(1.0);
        let combined = views::clamp_weight(source.weight) * views::clamp_weight(circle_weight);
        if combined > best_weight {
            best_weight = combined;
        }
    }
    if best_weight == 0.0 {
        best_weight = 1.0;
    }
    item.origin_count = origins.len() as u32;
    item.score = views::score(item.published_at, now_ms, best_weight, item.origin_count);
    if let Some(primary) = origins.first() {
        item.source_id = primary.source_id.clone();
        item.source_name = primary.source_name.clone();
        let circle = sources
            .iter()
            .find(|s| s.id == primary.source_id)
            .and_then(|s| s.circle_id.clone())
            .and_then(|id| circles.iter().find(|c| c.id == id).cloned());
        match circle {
            Some(circle) => {
                item.circle_id = Some(circle.id.clone());
                item.circle_name = circle.name.clone();
            }
            None => {
                item.circle_id = None;
                item.circle_name = store::ungrouped_name().to_string();
            }
        }
    }
}

fn origin_belongs_to_circle(origin: &Origin, sources: &[Source], target: &str) -> bool {
    let Some(source) = sources.iter().find(|s| s.id == origin.source_id) else {
        return false;
    };
    if target == UNGROUPED_CIRCLE_ID {
        return source.circle_id.is_none();
    }
    source.circle_id.as_deref() == Some(target)
}

/// 查询一条视图。
pub fn feed(p: &Ports<'_>, query: &FeedQuery, now_ms: i64) -> Result<Feed, PortError> {
    let sources = store::load_sources(p)?;
    let circles = store::load_circles(p)?;
    let settings = store::load_settings(p)?;
    let since = views::window_start(query.view, now_ms);
    let rows = store::load_items(p, since, query.view == FeedView::Saved)?;
    let candidates_capped = rows.len() == 500;
    let ids: Vec<String> = rows.iter().map(|r| r.item.id.clone()).collect();
    let mut origins_by_item: std::collections::BTreeMap<String, Vec<Origin>> =
        std::collections::BTreeMap::new();
    for (item_id, origin) in store::load_origins_grouped(p, &ids)? {
        origins_by_item.entry(item_id).or_default().push(origin);
    }

    let mut items: Vec<Item> = Vec::new();
    for row in rows {
        let mut item = row.item;
        let origins = origins_by_item.remove(&item.id).unwrap_or_default();
        if origins.is_empty() {
            // 归属已被删空（删源会清 item_origins）：条目仍留在库里等 30 天清理，
            // 但没有来源可展示，不进视图。仅「停用」的来源不影响条目可见性。
            continue;
        }
        if query.view == FeedView::Today {
            if let Some(target) = &query.circle_id {
                let hit = origins
                    .iter()
                    .any(|origin| origin_belongs_to_circle(origin, &sources, target));
                if !hit {
                    continue;
                }
            }
        }
        apply_weights(&mut item, &origins, &sources, &circles, now_ms);
        items.push(item);
    }
    views::sort_for_view(&mut items, query.view);
    let (items, quota) = match quota::limits_for(query.view, &settings.quota) {
        Some(limits) => {
            let selection = quota::select(&items, limits);
            let mut keep = vec![false; items.len()];
            for index in &selection.kept_indices {
                keep[*index] = true;
            }
            let kept: Vec<Item> = items
                .into_iter()
                .enumerate()
                .filter(|(index, _)| keep[*index])
                .map(|(_, item)| item)
                .collect();
            let report = QuotaReport {
                limits: QuotaLimitsView {
                    total: limits.total,
                    per_circle: limits.per_circle,
                    per_source: limits.per_source,
                },
                candidates: selection.candidates,
                shown: selection.shown,
                hidden_total: selection.hidden_total,
                hidden_by_source: selection.hidden_by_source,
                hidden_by_circle: selection.hidden_by_circle,
                hidden_by_global: selection.hidden_by_global,
                candidates_capped,
            };
            (kept, Some(report))
        }
        None => {
            // 收藏视图不施加配额，但返回同一 wire 形状：limits 全 None 表示「不限制」，
            // candidatesCapped 让「收藏超过取数上限」在前端可见。
            let report = QuotaReport {
                limits: QuotaLimitsView {
                    total: None,
                    per_circle: None,
                    per_source: None,
                },
                candidates: items.len() as u32,
                shown: items.len() as u32,
                hidden_total: 0,
                hidden_by_source: 0,
                hidden_by_circle: 0,
                hidden_by_global: 0,
                candidates_capped,
            };
            (items, Some(report))
        }
    };
    Ok(Feed {
        items,
        window_hours: views::window_hours(query.view),
        generated_at: now_ms,
        quota,
    })
}

/// 单条详情（含全部来源归属）。
pub fn item_detail(
    p: &Ports<'_>,
    item_id: &str,
    now_ms: i64,
) -> Result<Option<(Item, Vec<Origin>)>, PortError> {
    let Some((mut item, origins)) = store::load_item(p, item_id)? else {
        return Ok(None);
    };
    let sources = store::load_sources(p)?;
    let circles = store::load_circles(p)?;
    apply_weights(&mut item, &origins, &sources, &circles, now_ms);
    Ok(Some((item, origins)))
}

// ==================== 刷新 ====================

/// 读取设置里的自动抓取间隔并换算成毫秒；设置读不出来 = 刷新失败（fail-visible）。
fn interval_ms_from_settings(p: &Ports<'_>) -> Result<i64, PortError> {
    let settings = store::load_settings(p)?;
    Ok(schedule::refresh_interval_ms(
        settings.refresh_interval_minutes,
    ))
}

/// 被口径跳过的源（没发请求，不是失败）。
fn skipped(source: &Source, reason: &str) -> SourceFetchResult {
    SourceFetchResult {
        source_id: source.id.clone(),
        source_name: source.name.clone(),
        ok: false,
        new_items: 0,
        parsed_items: 0,
        http_status: None,
        error_kind: None,
        error_detail: None,
        next_retry_at: source.state.next_retry_at,
        duration_ms: 0,
        skipped: Some(reason.to_string()),
        quota_dropped: 0,
        partial: None,
    }
}

/// 两个可选时间戳的升序比较：`None`（从未发生）排在 `Some` 之前。
fn cmp_opt_asc(left: Option<i64>, right: Option<i64>) -> std::cmp::Ordering {
    match (left, right) {
        (None, None) => std::cmp::Ordering::Equal,
        (None, Some(_)) => std::cmp::Ordering::Less,
        (Some(_), None) => std::cmp::Ordering::Greater,
        (Some(left), Some(right)) => left.cmp(&right),
    }
}

/// 一次刷新的候选划分。
struct SlicePlan {
    selected: Vec<Source>,
    skipped: Vec<SourceFetchResult>,
    deferred_ids: Vec<String>,
    due_total: u32,
    manual_attempts: u32,
    debounced: u32,
}

/// 过滤 → 选最久未处理的 K 个 → 批内按权重排序。
///
/// 选择阶段只看「最久未处理」，避免低权重但最旧的源被无限延后；权重只决定
/// 同一批内的发起顺序（入库配额的保留顺序仍在 `store_items` 内决定）。
fn plan_slice(
    sources: &[Source],
    request: RefreshRequest,
    now_ms: i64,
    interval_ms: i64,
) -> SlicePlan {
    let mut due = Vec::new();
    let mut skipped_results = Vec::new();
    let mut manual_attempts = 0u32;
    let mut debounced = 0u32;

    for source in sources.iter().filter(|source| source.enabled) {
        let state = &source.state;
        match request.mode {
            RefreshMode::Manual => {
                if schedule::manual_debounced(state.last_fetch_at, now_ms) {
                    skipped_results.push(skipped(source, "debounced"));
                    debounced += 1;
                    continue;
                }
                manual_attempts += 1;
            }
            RefreshMode::Auto => {
                if !schedule::auto_due(state.last_ok_at, state.next_retry_at, now_ms, interval_ms) {
                    skipped_results.push(skipped(source, "not-due"));
                    continue;
                }
            }
            RefreshMode::Stale => {
                if schedule::in_backoff(state.next_retry_at, now_ms)
                    || !schedule::stale_due(state.last_ok_at, now_ms, interval_ms)
                {
                    skipped_results.push(skipped(source, "not-due"));
                    continue;
                }
            }
        }
        if request.respect_backoff && schedule::in_backoff(state.next_retry_at, now_ms) {
            skipped_results.push(skipped(source, "backoff"));
            continue;
        }
        due.push(source.clone());
    }

    due.sort_by(|left, right| {
        cmp_opt_asc(left.state.last_fetch_at, right.state.last_fetch_at)
            .then_with(|| left.id.cmp(&right.id))
    });

    let due_total = due.len() as u32;
    let take = (REFRESH_SOURCE_BUDGET as usize).min(due.len());
    let deferred = due.split_off(take);
    let mut selected = due;
    selected.sort_by(|left, right| {
        right
            .weight
            .total_cmp(&left.weight)
            .then_with(|| left.id.cmp(&right.id))
    });

    SlicePlan {
        selected,
        skipped: skipped_results,
        deferred_ids: deferred.into_iter().map(|source| source.id).collect(),
        due_total,
        manual_attempts,
        debounced,
    }
}

/// 一轮刷新的收尾日志：tick 与手动 / 补抓分开关键词，字段同形以便对账。
fn log_refresh_done(
    p: &Ports<'_>,
    mode: RefreshMode,
    outcome: &RefreshOutcome,
    stop_reason: Option<StopReason>,
) {
    let rounds_upper_bound = outcome.deferred.div_ceil(REFRESH_SOURCE_BUDGET);
    let fields = format!(
        "processed={} deferred={} failed={} dueTotal={} budgetExhausted={} remaining={} roundsUpperBound={}",
        outcome.processed,
        outcome.deferred,
        outcome.failed,
        outcome.due_total,
        outcome.budget_exhausted.as_deref().unwrap_or("none"),
        outcome.deferred,
        rounds_upper_bound
    );
    match mode {
        RefreshMode::Auto => p.log.log_info(&format!("news: tick done {fields}")),
        RefreshMode::Manual => p
            .log
            .log_info(&format!("news: refresh done mode=manual {fields}")),
        RefreshMode::Stale => p
            .log
            .log_info(&format!("news: refresh done mode=stale {fields}")),
    }
    if let Some(reason) = stop_reason {
        let phase = if outcome.processed == 0 {
            "before-first-request"
        } else {
            "between-sources"
        };
        p.log.log_info(&format!(
            "news: refresh stopped at checkpoint phase={phase} done={} remaining={} reason={}",
            outcome.processed,
            outcome.deferred,
            reason.stopped()
        ));
    }
}

/// 全部启用源按口径刷新。
pub fn refresh_all(
    p: &Ports<'_>,
    request: RefreshRequest,
    now_ms: i64,
) -> Result<RefreshOutcome, PortError> {
    refresh_all_with_budget(p, request, now_ms, Budget::for_refresh(now_ms))
}

/// 带显式预算的刷新入口；生产走 [`refresh_all`]，单测用它注入小预算。
pub(crate) fn refresh_all_with_budget(
    p: &Ports<'_>,
    request: RefreshRequest,
    now_ms: i64,
    mut budget: Budget,
) -> Result<RefreshOutcome, PortError> {
    let sources = store::load_sources(p)?;
    let interval_ms = interval_ms_from_settings(p)?;
    let plan = plan_slice(&sources, request, now_ms, interval_ms);
    let mut results = plan.skipped;
    let mut deferred_ids = plan.deferred_ids;
    let mut stop_reason = None;
    let mut processed = 0u32;

    for (index, source) in plan.selected.iter().enumerate() {
        if let Some(reason) = budget.before_source(p) {
            stop_reason = Some(reason);
            deferred_ids.extend(
                plan.selected[index..]
                    .iter()
                    .map(|source| source.id.clone()),
            );
            break;
        }
        results.push(fetch_source(p, source, now_ms, &budget)?);
        budget.note_source_done();
        processed += 1;
    }

    let failed = results
        .iter()
        .filter(|result| !result.ok && result.skipped.is_none() && result.error_kind.is_some())
        .count() as u32;
    let new_items = results.iter().map(|result| result.new_items).sum();
    let quota_dropped = results.iter().map(|result| result.quota_dropped).sum();
    let skipped_count = results
        .iter()
        .filter(|result| result.skipped.is_some())
        .count() as u32;
    let deferred = deferred_ids.len() as u32;
    let blocked =
        if request.mode == RefreshMode::Manual && plan.manual_attempts == 0 && plan.debounced > 0 {
            Some("refresh.debounced".to_string())
        } else {
            None
        };
    let stopped = stop_reason.map(|reason| reason.stopped().to_string());
    let budget_exhausted = stop_reason
        .and_then(StopReason::budget_dimension)
        .map(str::to_string);

    let outcome = RefreshOutcome {
        results,
        failed,
        new_items,
        skipped: skipped_count,
        blocked,
        quota_dropped,
        processed,
        deferred,
        due_total: plan.due_total,
        deferred_source_ids: deferred_ids,
        stopped,
        budget_exhausted,
    };

    log_refresh_done(p, request.mode, &outcome, stop_reason);
    p.events.emit(
        "plugin:news:refreshed",
        &serde_json::json!({
            "failed": outcome.failed,
            "newItems": outcome.new_items,
            "skipped": outcome.skipped,
            "quotaDropped": outcome.quota_dropped,
            "processed": outcome.processed,
            "deferred": outcome.deferred,
            "stopped": outcome.stopped,
        }),
    );
    Ok(outcome)
}

/// 单个源刷新（界面 / 助手工具共用）。
pub fn refresh_one(
    p: &Ports<'_>,
    source_id: &str,
    request: RefreshRequest,
    now_ms: i64,
) -> Result<SourceFetchResult, PortError> {
    let sources = store::load_sources(p)?;
    let Some(source) = sources.into_iter().find(|s| s.id == source_id) else {
        return Err(PortError::with_detail(
            error_kind::SOURCE_UNAVAILABLE,
            format!("source {source_id} does not exist"),
        ));
    };
    if !source.enabled {
        return Err(PortError::with_detail(
            error_kind::SOURCE_UNAVAILABLE,
            format!("source {source_id} is disabled"),
        ));
    }
    if request.respect_backoff && schedule::in_backoff(source.state.next_retry_at, now_ms) {
        return Err(PortError::with_detail(
            error_kind::RATE_LIMITED,
            format!(
                "source {source_id} is in backoff until {}",
                source.state.next_retry_at.unwrap_or(now_ms)
            ),
        ));
    }
    if request.mode == RefreshMode::Manual
        && schedule::manual_debounced(source.state.last_fetch_at, now_ms)
    {
        return Ok(skipped(&source, "debounced"));
    }
    if p.lifecycle.shutdown_requested() {
        return Err(PortError::with_detail(
            error_kind::SHUTTING_DOWN,
            format!("source refresh rejected during shutdown: {source_id}"),
        ));
    }
    // 单源不分片，但仍受关闭信号与「发起下一次子请求」的检查点约束。
    let budget = Budget::for_one_source(now_ms);
    fetch_source(p, &source, now_ms, &budget)
}

/// 抓一个源并落库。源级失败**不返回 Err**（结果里带错误分类），只有库故障才 Err。
fn fetch_source(
    p: &Ports<'_>,
    source: &Source,
    now_ms: i64,
    budget: &Budget,
) -> Result<SourceFetchResult, PortError> {
    let begin = p.clock.now_ms().unwrap_or(now_ms);
    let kind = match SourceKind::parse(&source.kind) {
        Some(kind) => kind,
        None => {
            return finish_failure(
                p,
                source,
                now_ms,
                begin,
                error_kind::INVALID_ARGUMENT,
                &format!("unknown source kind '{}'", source.kind),
                None,
            )
        }
    };

    let secret: Option<AuthSecret> = match &source.auth_id {
        Some(id) => store::load_credential_secret(p, id)?,
        None => None,
    };

    let step = match adapters::build_step(kind, &source.url, secret.as_ref()) {
        Ok(step) => step,
        Err(err) => {
            return finish_failure(p, source, now_ms, begin, err.kind(), err.detail(), None)
        }
    };

    match step {
        Step::Single(request) => {
            let response = match p.fetch.fetch(request) {
                Ok(response) => response,
                Err(err) => {
                    return finish_failure(p, source, now_ms, begin, err.code(), err.detail(), None)
                }
            };
            let status = response.status;
            if !(200..300).contains(&status) {
                return finish_failure(
                    p,
                    source,
                    now_ms,
                    begin,
                    status_kind(status),
                    &format!("source returned HTTP {status}"),
                    Some(status),
                );
            }
            match adapters::parse(kind, &response.body, &source.url, now_ms) {
                Ok(items) => finish_success(p, source, now_ms, begin, items, Some(status), None),
                Err(err) => finish_failure(
                    p,
                    source,
                    now_ms,
                    begin,
                    err.kind(),
                    err.detail(),
                    Some(status),
                ),
            }
        }
        Step::Index {
            request,
            max_children,
        } => {
            let index_response = match p.fetch.fetch(request) {
                Ok(response) => response,
                Err(err) => {
                    return finish_failure(p, source, now_ms, begin, err.code(), err.detail(), None)
                }
            };
            if !(200..300).contains(&index_response.status) {
                let status = index_response.status;
                return finish_failure(
                    p,
                    source,
                    now_ms,
                    begin,
                    status_kind(status),
                    &format!("index request returned HTTP {status}"),
                    Some(status),
                );
            }
            let ids = match adapters::parse_hn_index(&index_response.body) {
                Ok(ids) => ids,
                Err(err) => {
                    return finish_failure(
                        p,
                        source,
                        now_ms,
                        begin,
                        err.kind(),
                        err.detail(),
                        Some(index_response.status),
                    )
                }
            };
            let mut items: Vec<RawItem> = Vec::new();
            let mut child_failures = 0u32;
            let mut last_child_error: Option<String> = None;
            let mut truncated = None;
            for id in ids.into_iter().take(max_children) {
                if let Some(reason) = budget.before_child(p) {
                    truncated = Some(reason);
                    break;
                }
                match p.fetch.fetch(adapters::hn_detail_request(id)) {
                    Ok(response) if (200..300).contains(&response.status) => {
                        match adapters::parse(kind, &response.body, &source.url, now_ms) {
                            Ok(mut parsed) => items.append(&mut parsed),
                            Err(err) => {
                                child_failures += 1;
                                last_child_error = Some(err.detail().to_string());
                                p.log.log_warn(&format!(
                                    "news: {} item {id} parse failed: {}",
                                    source.id,
                                    err.detail()
                                ));
                            }
                        }
                    }
                    Ok(response) => {
                        child_failures += 1;
                        last_child_error =
                            Some(format!("item {id} returned HTTP {}", response.status));
                        p.log.log_warn(&format!(
                            "news: {} item {id} returned HTTP {}",
                            source.id, response.status
                        ));
                    }
                    Err(err) => {
                        child_failures += 1;
                        last_child_error = Some(format!("item {id}: {}", err.detail()));
                        p.log.log_warn(&format!(
                            "news: {} item {id} fetch failed: {}",
                            source.id,
                            err.detail()
                        ));
                    }
                }
            }
            if let Some(reason) = truncated {
                if !items.is_empty() {
                    p.log.log_info(&format!(
                        "news: {} index truncated after {} items ({})",
                        source.id,
                        items.len(),
                        reason.stopped()
                    ));
                    return finish_success(
                        p,
                        source,
                        now_ms,
                        begin,
                        items,
                        Some(index_response.status),
                        Some(reason),
                    );
                }
                return Ok(incomplete_result(
                    p,
                    source,
                    begin,
                    Some(index_response.status),
                    reason,
                ));
            }
            if items.is_empty() {
                let detail = last_child_error.unwrap_or_else(|| {
                    format!("all {child_failures} detail requests failed or returned no story")
                });
                return finish_failure(
                    p,
                    source,
                    now_ms,
                    begin,
                    error_kind::PARSE_UNEXPECTED_SHAPE,
                    &detail,
                    Some(index_response.status),
                );
            }
            if child_failures > 0 {
                p.log.log_warn(&format!(
                    "news: {} skipped {child_failures} failing items (source kept usable)",
                    source.id
                ));
            }
            finish_success(
                p,
                source,
                now_ms,
                begin,
                items,
                Some(index_response.status),
                None,
            )
        }
    }
}

/// HTTP 状态 → 分类：401/403 归凭据失效，429 归限流，其余 4xx/5xx 归状态码。
fn status_kind(status: u16) -> &'static str {
    match status {
        401 | 403 => error_kind::AUTH_EXPIRED,
        429 => error_kind::RATE_LIMITED,
        _ => error_kind::HTTP_STATUS,
    }
}

fn finish_success(
    p: &Ports<'_>,
    source: &Source,
    now_ms: i64,
    begin: i64,
    raw_items: Vec<RawItem>,
    http_status: Option<u16>,
    partial: Option<StopReason>,
) -> Result<SourceFetchResult, PortError> {
    let parsed_items = raw_items.len() as u32;
    // 配额临界区：读当日新增、截取候选、写条目与抓取记录必须在同一把锁内，
    // 否则并发读会看到「新增已涨、丢弃未记」的中间态。
    let quota_guard = p.quota.enter()?;
    let (new_items, quota_dropped) = store_items(p, source, &raw_items, now_ms)?;
    let end = p.clock.now_ms().unwrap_or(now_ms);
    let duration_ms = (end - begin).max(0);

    store::save_source_state(
        p,
        &source.id,
        now_ms,
        Some(now_ms),
        None,
        0,
        None,
        None,
        None,
        None,
    )?;
    store::insert_fetch_log(
        p,
        &source.id,
        begin,
        duration_ms,
        true,
        http_status,
        None,
        parsed_items,
        quota_dropped,
    )?;
    store::trim_fetch_log(p, &source.id)?;
    drop(quota_guard);
    p.log.log_info(&format!(
        "news: {} fetched {parsed_items} items ({new_items} new, {quota_dropped} dropped by quota) in {duration_ms}ms",
        source.id
    ));
    Ok(SourceFetchResult {
        source_id: source.id.clone(),
        source_name: source.name.clone(),
        ok: true,
        new_items,
        parsed_items,
        http_status,
        error_kind: None,
        error_detail: None,
        next_retry_at: None,
        duration_ms,
        skipped: None,
        quota_dropped,
        partial: partial.map(|reason| reason.stopped().to_string()),
    })
}

fn finish_failure(
    p: &Ports<'_>,
    source: &Source,
    now_ms: i64,
    begin: i64,
    kind: &str,
    detail: &str,
    http_status: Option<u16>,
) -> Result<SourceFetchResult, PortError> {
    let fail_count = source.state.fail_count.saturating_add(1);
    let next_retry_at = schedule::next_retry_at(fail_count, now_ms);
    let end = p.clock.now_ms().unwrap_or(now_ms);
    let duration_ms = (end - begin).max(0);

    store::save_source_state(
        p,
        &source.id,
        now_ms,
        None,
        next_retry_at,
        fail_count,
        Some(kind),
        Some(detail),
        None,
        None,
    )?;
    store::insert_fetch_log(
        p,
        &source.id,
        begin,
        duration_ms,
        false,
        http_status,
        Some(kind),
        0,
        0,
    )?;
    store::trim_fetch_log(p, &source.id)?;
    p.log.log_warn(&format!(
        "news: {} fetch failed ({kind}) after {duration_ms}ms: {detail}",
        source.id
    ));
    Ok(SourceFetchResult {
        source_id: source.id.clone(),
        source_name: source.name.clone(),
        ok: false,
        new_items: 0,
        parsed_items: 0,
        http_status,
        error_kind: Some(kind.to_string()),
        error_detail: Some(detail.to_string()),
        next_retry_at,
        duration_ms,
        skipped: None,
        quota_dropped: 0,
        partial: None,
    })
}

/// Index 已发出、但零子请求完成即被检查点截断：不写记录、不改源状态、不计失败。
fn incomplete_result(
    p: &Ports<'_>,
    source: &Source,
    begin: i64,
    http_status: Option<u16>,
    reason: StopReason,
) -> SourceFetchResult {
    let end = p.clock.now_ms().unwrap_or(begin);
    SourceFetchResult {
        source_id: source.id.clone(),
        source_name: source.name.clone(),
        ok: false,
        new_items: 0,
        parsed_items: 0,
        http_status,
        error_kind: None,
        error_detail: None,
        next_retry_at: source.state.next_retry_at,
        duration_ms: (end - begin).max(0),
        skipped: None,
        quota_dropped: 0,
        partial: Some(reason.stopped().to_string()),
    }
}

/// 去重并落库，返回（新增条目数, 因每日配额丢弃数）。
///
/// 判定顺序：同地址（跨源合并）→ 同源标题指纹（丢弃重复）→ 新建。新建候选
/// 先进入待入库队列，再按源权重 / 源标识 / 解析顺序保留当日剩余额度。
fn store_items(
    p: &Ports<'_>,
    source: &Source,
    raw_items: &[RawItem],
    now_ms: i64,
) -> Result<(u32, u32), PortError> {
    // 同源历史：指纹表 + (条目, 原始地址) 表（同一源同一地址只记一条归属）
    // 阅读开关关闭时不在抓取期保存正文：尊重用户对本地正文存储的选择。
    let cache_content = store::load_settings(p)
        .map(|settings| settings.reader_enabled)
        .unwrap_or(false);
    // 订阅流正文是否直接归档取决于条目当前收藏态：一次刷新批量读一遍收藏清单，
    // 避免每条带正文的候选各查一次 item_state。
    let favorites: std::collections::BTreeSet<String> = if cache_content {
        store::load_favorite_flags(p)?.into_iter().collect()
    } else {
        std::collections::BTreeSet::new()
    };
    let recent =
        store::load_source_recent(p, &source.id, now_ms - store::RETENTION_DAYS * 86_400_000)?;
    let mut same_source: Vec<ExistingItem> = Vec::with_capacity(recent.len());
    let mut known_ids: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    let mut known_origins: std::collections::BTreeSet<(String, String)> =
        std::collections::BTreeSet::new();
    for (id, title, raw_url) in &recent {
        known_ids.insert(id.clone());
        known_origins.insert((id.clone(), raw_url.clone()));
        same_source.push(ExistingItem {
            item_id: id.clone(),
            title_fingerprint: urlutil::title_fingerprint(title),
        });
    }

    // 候选：归一化地址 → 条目 id（id 由地址派生，命中即同地址）
    struct Candidate {
        canonical: String,
        id: String,
        fingerprint: String,
        raw: RawItem,
        parse_index: usize,
    }
    let mut candidates = Vec::new();
    for (parse_index, raw) in raw_items.iter().enumerate() {
        if raw.title.trim().is_empty() {
            continue;
        }
        let Some(canonical) = urlutil::normalize_url(&raw.url) else {
            p.log.log_warn(&format!(
                "news: {} dropped an item with unusable url",
                source.id
            ));
            continue;
        };
        candidates.push(Candidate {
            id: urlutil::item_id(&canonical),
            fingerprint: urlutil::title_fingerprint(&raw.title),
            canonical,
            raw: raw.clone(),
            parse_index,
        });
    }
    if candidates.is_empty() {
        return Ok((0, 0));
    }

    // 同一轮同一地址只保留解析顺序第一条；后续重复不占用入库名额。
    let mut seen = std::collections::BTreeSet::new();
    candidates.retain(|candidate| seen.insert(candidate.id.clone()));

    let candidate_ids: Vec<String> = candidates.iter().map(|c| c.id.clone()).collect();
    let existing_ids: std::collections::BTreeSet<String> =
        store::existing_item_ids(p, &candidate_ids)?
            .into_iter()
            .collect();

    struct Pending {
        canonical: String,
        id: String,
        raw: RawItem,
        parse_index: usize,
    }
    let mut pending: Vec<Pending> = Vec::new();
    for candidate in candidates {
        match dedup::decide(
            &candidate.id,
            &candidate.fingerprint,
            &existing_ids,
            &same_source,
        ) {
            Decision::SkipDuplicate(_) => continue,
            Decision::Merge(item_id) => {
                let key = (item_id.clone(), candidate.raw.url.clone());
                if !known_origins.contains(&key) {
                    store::insert_origin(
                        p,
                        &item_id,
                        &source.id,
                        &candidate.raw.url,
                        candidate.raw.source_title.as_deref(),
                        candidate.raw.published_at,
                    )?;
                    known_origins.insert(key);
                }
                if cache_content {
                    cache_feed_content(p, &item_id, &candidate.raw, now_ms, &favorites);
                }
                known_ids.insert(item_id);
            }
            Decision::New => {
                // 先按「本轮已入库」更新去重视图，保证同轮后续候选与逐条判断一致；
                // 真正写库推迟到配额截取之后。
                known_ids.insert(candidate.id.clone());
                known_origins.insert((candidate.id.clone(), candidate.raw.url.clone()));
                same_source.push(ExistingItem {
                    item_id: candidate.id.clone(),
                    title_fingerprint: candidate.fingerprint.clone(),
                });
                pending.push(Pending {
                    canonical: candidate.canonical,
                    id: candidate.id,
                    raw: candidate.raw,
                    parse_index: candidate.parse_index,
                });
            }
        }
    }
    if pending.is_empty() {
        return Ok((0, 0));
    }

    let window_ms = views::window_hours(FeedView::Today).unwrap_or(24) * 3_600_000;
    let new_today = store::count_new_since(p, now_ms - window_ms)?;
    let ingest_limit = store::load_settings(p)?.quota.ingest_daily_limit;
    let remaining = ingest_limit.saturating_sub(new_today);
    let mut ingest: Vec<quota::IngestCandidate> = pending
        .iter()
        .map(|candidate| quota::IngestCandidate {
            parse_index: candidate.parse_index,
            source_id: source.id.clone(),
            source_weight: source.weight,
        })
        .collect();
    quota::order_for_ingest(&mut ingest);
    let (kept, dropped) = quota::retain_for_ingest(&ingest, remaining);

    let mut by_parse_index: std::collections::BTreeMap<usize, Pending> = pending
        .into_iter()
        .map(|candidate| (candidate.parse_index, candidate))
        .collect();
    let mut inserted = 0u32;
    for index in kept {
        let parse_index = ingest[index].parse_index;
        let Some(candidate) = by_parse_index.remove(&parse_index) else {
            continue;
        };
        let item = Item {
            id: candidate.id.clone(),
            title: candidate.raw.title.clone(),
            url: candidate.canonical.clone(),
            summary: candidate.raw.summary.clone(),
            published_at: candidate.raw.published_at.unwrap_or(now_ms),
            first_seen_at: now_ms,
            lang: candidate.raw.lang.clone(),
            author: candidate.raw.author.clone(),
            source_id: source.id.clone(),
            source_name: source.name.clone(),
            circle_id: source.circle_id.clone(),
            circle_name: String::new(),
            read: false,
            favorite: false,
            favorited_at: None,
            origin_count: 1,
            score: 0.0,
            origins: Vec::new(),
        };
        store::insert_item(p, &item, &candidate.raw.url)?;
        store::insert_origin(
            p,
            &candidate.id,
            &source.id,
            &candidate.raw.url,
            candidate.raw.source_title.as_deref(),
            candidate.raw.published_at,
        )?;
        if cache_content {
            cache_feed_content(p, &candidate.id, &candidate.raw, now_ms, &favorites);
        }
        inserted += 1;
    }
    if dropped > 0 {
        p.log.log_warn(&format!(
            "news: {} dropped {dropped} new items by daily quota",
            source.id
        ));
    }
    Ok((inserted, dropped))
}

/// 把订阅流自带的全文落成本机正文；失败只留痕，不把源标失败。
fn cache_feed_content(
    p: &Ports<'_>,
    item_id: &str,
    raw: &RawItem,
    now_ms: i64,
    favorites: &std::collections::BTreeSet<String>,
) {
    let Some(html) = raw.content.as_deref() else {
        return;
    };
    let archived = favorites.contains(item_id);
    if let Err(error) = reader::ingest_feed_content(p, item_id, &raw.title, html, archived, now_ms)
    {
        p.log
            .log_warn(&format!("news: {item_id} feed content not cached: {error}"));
    }
}

// ==================== 已读 / 收藏 / 复制 ====================

/// 标记单条已读状态。
pub fn set_read(p: &Ports<'_>, item_id: &str, read: bool, now_ms: i64) -> Result<(), PortError> {
    store::set_read(p, item_id, read, now_ms)
}

/// 收藏 / 取消收藏。
pub fn set_favorite(
    p: &Ports<'_>,
    item_id: &str,
    favorite: bool,
    now_ms: i64,
) -> Result<(), PortError> {
    store::set_favorite(p, item_id, favorite, now_ms)
}

/// 复制原文链接：桌面走宿主剪贴板，移动端端口显性 unsupported（前端回退）。
pub fn copy_link(p: &Ports<'_>, url: &str) -> Result<(), PortError> {
    if url.trim().is_empty() {
        return Err(store::invalid("copy-link: empty url"));
    }
    p.clipboard.write_text(url)
}

// ==================== 设置 / 日志 ====================

/// 读设置。
pub fn settings(p: &Ports<'_>) -> Result<Settings, PortError> {
    store::load_settings(p)
}

/// 写设置。
pub fn save_settings(
    p: &Ports<'_>,
    patch: &crate::domain::SettingsPatch,
) -> Result<Settings, PortError> {
    let current = store::load_settings(p)?;
    let enabled = patch.ai_enabled.unwrap_or(current.ai_enabled);
    let base_url = patch
        .ai_base_url
        .clone()
        .unwrap_or_else(|| current.ai_base_url.clone());
    let model = patch
        .ai_model
        .clone()
        .unwrap_or_else(|| current.ai_model.clone());

    if enabled && !base_url.trim().is_empty() && !summary::endpoints_ok(&base_url) {
        return Err(store::invalid(
            "ai.baseUrl must be an OpenAI-compatible http(s) endpoint",
        ));
    }
    if let Some(minutes) = patch.refresh_interval_minutes {
        if !(schedule::MIN_REFRESH_INTERVAL_MINUTES..=schedule::MAX_REFRESH_INTERVAL_MINUTES)
            .contains(&minutes)
        {
            return Err(store::invalid(
                "refreshIntervalMinutes is outside the supported range",
            ));
        }
    }
    if let Some(quota) = &patch.quota {
        quota::validate_settings(quota).map_err(|message| store::invalid(message))?;
    }
    store::save_settings(
        p,
        &store::SettingsWrite {
            ai_enabled: enabled,
            ai_base_url: &base_url,
            ai_model: &model,
            reader_enabled: patch.reader_enabled,
            refresh_interval_minutes: patch.refresh_interval_minutes,
            quota: patch.quota.as_ref(),
            ai_api_key: patch.ai_api_key.as_deref(),
        },
    )
}

/// 抓取记录。
pub fn fetch_log(
    p: &Ports<'_>,
    source_id: Option<&str>,
    limit: usize,
) -> Result<Vec<FetchLogEntry>, PortError> {
    store::load_fetch_log(p, source_id, limit)
}

// ==================== 助手工具 ====================

/// 今日前 N 条（供助手读）。
pub fn today_summary(
    p: &Ports<'_>,
    now_ms: i64,
    limit: usize,
) -> Result<Vec<TodaySummaryEntry>, PortError> {
    let feed = feed(
        p,
        &FeedQuery {
            view: FeedView::Today,
            circle_id: None,
        },
        now_ms,
    )?;
    Ok(feed
        .items
        .into_iter()
        .take(limit.clamp(1, 20))
        .map(|item| TodaySummaryEntry {
            title: item.title,
            source_name: item.source_name,
            url: item.url,
            published_at: item.published_at,
            origin_count: item.origin_count,
        })
        .collect())
}

/// 关键词搜索本地条目。
pub fn search_items(
    p: &Ports<'_>,
    keyword: &str,
    limit: usize,
) -> Result<Vec<SearchHit>, PortError> {
    let keyword = keyword.trim();
    if keyword.is_empty() {
        return Err(store::invalid("search-items: empty keyword"));
    }
    Ok(store::search_items(p, keyword, limit)?
        .into_iter()
        .map(|(item, _)| SearchHit {
            id: item.id,
            title: item.title,
            url: item.url,
            source_name: item.source_name,
            published_at: item.published_at,
        })
        .collect())
}

// ==================== AI 摘要 ====================

/// 批量 / 单条摘要。关闭时直接报错（不发请求）。
pub fn ai_summarize(
    p: &Ports<'_>,
    item_ids: &[String],
    now_ms: i64,
) -> Result<AiBatchSummaryResult, PortError> {
    let settings = store::load_settings(p)?;
    if !settings.ai_enabled {
        return Err(PortError::with_detail(
            "ai.disabled",
            "ai summary is disabled in settings",
        ));
    }
    if !summary::endpoints_ok(&settings.ai_base_url) {
        return Err(store::invalid("ai.baseUrl is not configured"));
    }
    let key = store::ai_api_key(p)?.unwrap_or_default();
    if key.trim().is_empty() {
        return Err(PortError::with_detail(
            "ai.auth",
            "ai.apiKey is not configured",
        ));
    }
    p.log.log_info(&format!(
        "news: ai summarize requested for {} items (key length {})",
        item_ids.len(),
        key.chars().count()
    ));

    let targets: Vec<String> = item_ids
        .iter()
        .take(summary::BATCH_LIMIT)
        .cloned()
        .collect();
    let targets_len = targets.len();
    let mut budget = Budget::for_ai_batch(now_ms);
    let mut stop_reason = None;
    let mut results = Vec::new();
    let mut ok_count = 0u32;
    let mut failed_count = 0u32;

    for item_id in targets {
        if let Some(reason) = budget.before_source(p) {
            stop_reason = Some(reason);
            p.log.log_info(&format!(
                "news: refresh stopped at checkpoint phase=between-ai-items done={} remaining={} reason={}",
                results.len(),
                targets_len.saturating_sub(results.len()),
                reason.stopped()
            ));
            break;
        }
        budget.note_source_done();
        let Some((item, _)) = store::load_item(p, &item_id)? else {
            results.push(AiSummaryResult {
                item_id,
                ok: false,
                summary: None,
                error_kind: Some(error_kind::SOURCE_UNAVAILABLE.to_string()),
                error_detail: Some("item does not exist".to_string()),
            });
            failed_count += 1;
            continue;
        };
        let body = item.summary.clone().unwrap_or_else(|| item.title.clone());
        let request = summary::build_request(
            &settings.ai_base_url,
            &key,
            &settings.ai_model,
            &item.title,
            &body,
        );
        let result = match p.fetch.fetch(request) {
            Ok(response) => match summary::parse_response(response.status, &response.body) {
                Ok(text) => {
                    store::save_item_summary(p, &item_id, &text)?;
                    AiSummaryResult {
                        item_id: item_id.clone(),
                        ok: true,
                        summary: Some(text),
                        error_kind: None,
                        error_detail: None,
                    }
                }
                Err(err) => AiSummaryResult {
                    item_id: item_id.clone(),
                    ok: false,
                    summary: None,
                    error_kind: Some(err.kind().to_string()),
                    error_detail: Some(err.detail().to_string()),
                },
            },
            Err(err) => AiSummaryResult {
                item_id: item_id.clone(),
                ok: false,
                summary: None,
                error_kind: Some(err.code().to_string()),
                error_detail: Some(err.detail().to_string()),
            },
        };
        if result.ok {
            ok_count += 1;
        } else {
            failed_count += 1;
            p.log.log_warn(&format!(
                "news: ai summary failed for {item_id}: {}",
                result.error_kind.clone().unwrap_or_default()
            ));
        }
        results.push(result);
    }

    let _ = now_ms;
    let processed = results.len() as u32;
    let stopped = stop_reason.map(|reason| reason.stopped().to_string());
    let budget_exhausted = stop_reason
        .and_then(StopReason::budget_dimension)
        .map(str::to_string);
    Ok(AiBatchSummaryResult {
        processed,
        results,
        ok_count,
        failed_count,
        stopped,
        budget_exhausted,
    })
}

// ==================== 助手代抓（反向面，固定不可用） ====================

/// 「用助手抓取」：当前宿主没有该能力，固定返回明确错误。
pub fn assistant_fetch(p: &Ports<'_>, url: &str, schema: &str) -> Result<Vec<RawItem>, PortError> {
    p.assistant.request_fetch(url, schema)
}

/// 供插件构造适配器错误（保持分类词表单点）。
pub fn adapter_error_kind(err: &AdapterError) -> &'static str {
    err.kind()
}

/// 当前源状态是否为「连续失败」（界面标红判据）。
pub fn is_failing(state: &SourceState) -> bool {
    state.is_failing()
}
#[cfg(test)]
mod tests {
    use super::*;

    use std::cell::{Cell, RefCell};
    use std::rc::Rc;

    use crate::ports::{DbPort, FetchPort, FetchRequest, FetchResponse, QuotaHold, QuotaSection};
    use crate::test_support::{TestLifecycle, TestPorts};
    use serde_json::json;

    struct OrderedDb<'a> {
        inner: &'a crate::test_support::TestDb,
        log: Rc<RefCell<Vec<&'static str>>>,
    }

    impl OrderedDb<'_> {
        fn record(&self, sql: &str) {
            if sql.contains("INTO items") {
                self.log.borrow_mut().push("items");
            } else if sql.contains("INTO fetch_log") {
                self.log.borrow_mut().push("fetch_log");
            }
        }
    }

    impl DbPort for OrderedDb<'_> {
        fn execute(&self, sql: &str) -> Result<i32, PortError> {
            self.record(sql);
            self.inner.execute(sql)
        }

        fn execute_params(
            &self,
            sql: &str,
            params: &[serde_json::Value],
        ) -> Result<i32, PortError> {
            self.record(sql);
            self.inner.execute_params(sql, params)
        }

        fn execute_batch(&self, sqls: &[String]) -> Result<i32, PortError> {
            for sql in sqls {
                self.record(sql);
            }
            self.inner.execute_batch(sqls)
        }

        fn query(&self, sql: &str) -> Result<Vec<serde_json::Value>, PortError> {
            self.inner.query(sql)
        }

        fn query_params(
            &self,
            sql: &str,
            params: &[serde_json::Value],
        ) -> Result<Vec<serde_json::Value>, PortError> {
            self.inner.query_params(sql, params)
        }
    }

    struct OrderedQuota {
        log: Rc<RefCell<Vec<&'static str>>>,
    }

    struct OrderedHold {
        log: Rc<RefCell<Vec<&'static str>>>,
    }

    impl QuotaHold for OrderedHold {}

    impl Drop for OrderedHold {
        fn drop(&mut self) {
            self.log.borrow_mut().push("leave");
        }
    }

    impl QuotaSection for OrderedQuota {
        fn enter(&self) -> Result<Box<dyn QuotaHold + '_>, PortError> {
            self.log.borrow_mut().push("enter");
            Ok(Box::new(OrderedHold {
                log: Rc::clone(&self.log),
            }))
        }
    }

    struct SignalFetch<'a> {
        inner: &'a crate::test_support::FakeFetch,
        lifecycle: &'a TestLifecycle,
        signal_after: usize,
        calls: Cell<usize>,
    }

    impl FetchPort for SignalFetch<'_> {
        fn fetch(&self, request: FetchRequest) -> Result<FetchResponse, PortError> {
            let result = self.inner.fetch(request);
            let calls = self.calls.get() + 1;
            self.calls.set(calls);
            if calls == self.signal_after {
                self.lifecycle.set(true);
            }
            result
        }
    }

    fn ports(now_ms: i64) -> TestPorts {
        let test = TestPorts::new(now_ms);
        store::migrate(&test.ports()).expect("schema migrates");
        test
    }

    fn seeded_source(p: &Ports<'_>, id: &str, circle: Option<&str>, weight: f64) -> Source {
        store::insert_source(
            p,
            id,
            id,
            "rss",
            &format!("https://example.com/{id}.xml"),
            circle,
            weight,
            None,
            0,
        )
        .expect("source inserts");
        store::load_sources(p)
            .expect("sources load")
            .into_iter()
            .find(|source| source.id == id)
            .expect("source exists")
    }

    fn seeded_hn_source(p: &Ports<'_>, id: &str) -> Source {
        store::insert_source(
            p,
            id,
            id,
            "hn",
            "https://hacker-news.firebaseio.com/v0/topstories.json",
            None,
            1.0,
            None,
            0,
        )
        .expect("source inserts");
        store::load_sources(p)
            .expect("sources load")
            .into_iter()
            .find(|source| source.id == id)
            .expect("source exists")
    }

    fn rss_response() -> crate::ports::FetchResponse {
        crate::ports::FetchResponse {
            status: 200,
            body: r#"<?xml version="1.0"?><rss version="2.0"><channel><title>Example</title><item><title>Post</title><link>https://example.com/post</link></item></channel></rss>"#.to_string(),
            headers: Vec::new(),
        }
    }

    fn ports_with_step(now_ms: i64, step_ms: i64) -> TestPorts {
        let test = TestPorts::with_fetch_step(now_ms, step_ms);
        store::migrate(&test.ports()).expect("schema migrates");
        test
    }

    fn insert_item_row(p: &Ports<'_>, id: &str, source_id: &str, seen: i64) {
        let item = Item {
            id: id.to_string(),
            title: id.to_string(),
            url: format!("https://example.com/{id}"),
            summary: None,
            published_at: seen,
            first_seen_at: seen,
            lang: None,
            author: None,
            source_id: source_id.to_string(),
            source_name: source_id.to_string(),
            circle_id: None,
            circle_name: String::new(),
            read: false,
            favorite: false,
            favorited_at: None,
            origin_count: 1,
            score: 0.0,
            origins: Vec::new(),
        };
        store::insert_item(p, &item, &item.url).expect("item inserts");
        store::insert_origin(p, id, source_id, &item.url, None, Some(seen))
            .expect("origin inserts");
    }

    fn insert_item_only(p: &Ports<'_>, id: &str, seen: i64) {
        let item = Item {
            id: id.to_string(),
            title: id.to_string(),
            url: format!("https://example.com/{id}"),
            summary: None,
            published_at: seen,
            first_seen_at: seen,
            lang: None,
            author: None,
            source_id: String::new(),
            source_name: String::new(),
            circle_id: None,
            circle_name: String::new(),
            read: false,
            favorite: false,
            favorited_at: None,
            origin_count: 1,
            score: 0.0,
            origins: Vec::new(),
        };
        store::insert_item(p, &item, &item.url).expect("item inserts");
    }

    fn raw(id: &str) -> RawItem {
        RawItem {
            title: format!("title {id}"),
            url: format!("https://example.com/{id}"),
            published_at: Some(1_000),
            summary: None,
            content: None,
            author: None,
            lang: None,
            source_title: None,
        }
    }

    #[test]
    fn today_feed_filters_by_circle_id() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        for (circle, source) in [("c-dev", "s-dev"), ("c-ai", "s-ai")] {
            p.db.execute_params(
                "INSERT INTO circles (id, name, weight, sort_order, created_at)
                     VALUES (?1, ?1, 1.0, 0, 0)",
                &[json!(circle)],
            )
            .expect("circle inserts");
            seeded_source(&p, source, Some(circle), 1.0);
            insert_item_row(&p, &format!("{source}-item"), source, now - 1_000);
        }
        seeded_source(&p, "s-free", None, 1.0);
        insert_item_row(&p, "s-free-item", "s-free", now - 1_000);

        let filtered = feed(
            &p,
            &FeedQuery {
                view: FeedView::Today,
                circle_id: Some("c-dev".to_string()),
            },
            now,
        )
        .expect("filtered feed builds");
        assert_eq!(filtered.items.len(), 1, "只保留目标圈子的条目");
        assert_eq!(filtered.items[0].id, "s-dev-item");

        let ungrouped = feed(
            &p,
            &FeedQuery {
                view: FeedView::Today,
                circle_id: Some(UNGROUPED_CIRCLE_ID.to_string()),
            },
            now,
        )
        .expect("ungrouped feed builds");
        assert_eq!(ungrouped.items.len(), 1, "未分组只收敛未归属源");
        assert_eq!(ungrouped.items[0].id, "s-free-item");

        let all = feed(
            &p,
            &FeedQuery {
                view: FeedView::Today,
                circle_id: None,
            },
            now,
        )
        .expect("all feed builds");
        assert_eq!(all.items.len(), 3, "不选圈子时显示全部");
    }

    #[test]
    fn feed_applies_source_circle_and_global_quota() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        for circle in 0..3 {
            p.db.execute_params(
                "INSERT INTO circles (id, name, weight, sort_order, created_at)
                     VALUES (?1, ?1, 1.0, ?2, 0)",
                &[json!(format!("c{circle}")), json!(circle as i64)],
            )
            .expect("circle inserts");
            for source in 0..3 {
                let source_id = format!("c{circle}-s{source}");
                seeded_source(&p, &source_id, Some(&format!("c{circle}")), 1.0);
                for index in 0..14 {
                    insert_item_row(
                        &p,
                        &format!("{source_id}-i{index}"),
                        &source_id,
                        now - 1_000,
                    );
                }
            }
        }

        let feed = feed(
            &p,
            &FeedQuery {
                view: FeedView::Today,
                circle_id: None,
            },
            now,
        )
        .expect("feed builds");
        assert_eq!(feed.items.len(), 100);
        let quota = feed.quota.expect("quota report present");
        assert_eq!(quota.candidates, 126);
        assert_eq!(quota.shown, 100);
        assert_eq!(quota.hidden_by_source, 0);
        assert_eq!(quota.hidden_by_circle, 6);
        assert_eq!(quota.hidden_by_global, 20);
        assert_eq!(quota.hidden_total, 26);
        assert_eq!(quota.hidden_total, quota.candidates - quota.shown);
        assert!(!quota.candidates_capped);
    }

    #[test]
    fn feed_applies_saved_custom_quota() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        for circle in 0..3 {
            p.db.execute_params(
                "INSERT INTO circles (id, name, weight, sort_order, created_at)
                     VALUES (?1, ?1, 1.0, ?2, 0)",
                &[json!(format!("c{circle}")), json!(circle as i64)],
            )
            .expect("circle inserts");
            for source in 0..3 {
                let source_id = format!("c{circle}-s{source}");
                seeded_source(&p, &source_id, Some(&format!("c{circle}")), 1.0);
                for index in 0..14 {
                    insert_item_row(
                        &p,
                        &format!("{source_id}-i{index}"),
                        &source_id,
                        now - 1_000,
                    );
                }
            }
        }

        save_settings(
            &p,
            &crate::domain::SettingsPatch {
                quota: Some(crate::domain::QuotaSettings {
                    ingest_daily_limit: 200,
                    today_total_limit: 10,
                    per_circle_limit: 5,
                    per_source_limit: 2,

                }),
                ..Default::default()
            },
        )
        .expect("quota saves");

        let feed = feed(
            &p,
            &FeedQuery {
                view: FeedView::Today,
                circle_id: None,
            },
            now,
        )
        .expect("feed builds");
        assert_eq!(feed.items.len(), 10);
        let quota = feed.quota.expect("quota report present");
        assert_eq!(
            quota.limits,
            QuotaLimitsView {
                total: Some(10),
                per_circle: Some(5),
                per_source: Some(2),
            }
        );
        assert_eq!(quota.shown, 10);
        assert_eq!(quota.hidden_total, quota.candidates - quota.shown);
    }

    #[test]
    fn store_items_uses_saved_ingest_limit() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        let source = seeded_source(&p, "s1", None, 1.0);
        save_settings(
            &p,
            &crate::domain::SettingsPatch {
                quota: Some(crate::domain::QuotaSettings {
                    ingest_daily_limit: 15,
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .expect("quota saves");

        let raws: Vec<RawItem> = (0..30).map(|index| raw(&format!("new-{index}"))).collect();
        let (inserted, dropped) = store_items(&p, &source, &raws, now).expect("items store");
        assert_eq!((inserted, dropped), (15, 15));
    }

    #[test]
    fn feed_saved_view_returns_unbounded_quota_report() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        seeded_source(&p, "s1", None, 1.0);
        for index in 0..300 {
            let id = format!("saved-{index}");
            insert_item_row(&p, &id, "s1", now - 1_000);
            p.db.execute_params(
                "INSERT INTO item_state (item_id, favorited_at) VALUES (?1, ?2)",
                &[json!(id), json!(now - 500)],
            )
            .expect("favorite inserts");
        }

        let feed = feed(
            &p,
            &FeedQuery {
                view: FeedView::Saved,
                circle_id: None,
            },
            now,
        )
        .expect("saved feed builds");
        assert_eq!(feed.items.len(), 300);
        let quota = feed.quota.as_ref().expect("saved quota report present");
        assert_eq!(
            quota.limits,
            QuotaLimitsView {
                total: None,
                per_circle: None,
                per_source: None,
            }
        );
        assert_eq!(quota.hidden_total, 0);
        assert_eq!(quota.hidden_by_source, 0);
        assert_eq!(quota.hidden_by_circle, 0);
        assert_eq!(quota.hidden_by_global, 0);
        assert_eq!(quota.candidates, 300);
        assert_eq!(quota.shown, 300);
        assert_eq!(quota.candidates, quota.shown);
        assert!(!quota.candidates_capped);

        let wire = serde_json::to_value(&feed).expect("feed serializes");
        let serialized = wire.get("quota").expect("quota key present");
        assert!(!serialized.is_null(), "收藏视图的 quota 不得序列化为 null");
        assert!(serialized["limits"]["total"].is_null());
        assert!(serialized["limits"]["perCircle"].is_null());
        assert!(serialized["limits"]["perSource"].is_null());
    }

    #[test]
    fn saved_view_marks_the_fetch_cap_conservatively() {
        let now = 1_000_000_000_000i64;
        for (favorites, expect_capped) in [(499usize, false), (500, true), (501, true)] {
            let test = ports(now);
            let p = test.ports();
            seeded_source(&p, "s1", None, 1.0);
            for index in 0..favorites {
                let id = format!("saved-{index}");
                insert_item_row(&p, &id, "s1", now - 1_000);
                p.db.execute_params(
                    "INSERT INTO item_state (item_id, favorited_at) VALUES (?1, ?2)",
                    &[json!(id), json!(now - 500)],
                )
                .expect("favorite inserts");
            }

            let feed = feed(
                &p,
                &FeedQuery {
                    view: FeedView::Saved,
                    circle_id: None,
                },
                now,
            )
            .expect("saved feed builds");
            let quota = feed.quota.expect("saved quota report present");
            assert_eq!(
                quota.candidates_capped, expect_capped,
                "{favorites} 条收藏的截断标记"
            );
            assert_eq!(quota.hidden_total, 0);
            assert_eq!(quota.candidates, quota.shown);
            assert_eq!(quota.shown as usize, feed.items.len());
            assert!(feed.items.len() <= 500);
        }
    }

    #[test]
    fn feed_keeps_primary_origin_stable_across_queries() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        for circle in ["c-first", "c-second", "c-third"] {
            p.db.execute_params(
                "INSERT INTO circles (id, name, weight, sort_order, created_at)
                     VALUES (?1, ?1, 1.0, 0, 0)",
                &[json!(circle)],
            )
            .expect("circle inserts");
        }
        seeded_source(&p, "s-first", Some("c-first"), 1.0);
        seeded_source(&p, "s-second", Some("c-second"), 1.0);
        seeded_source(&p, "s-third", Some("c-third"), 1.0);
        insert_item_row(&p, "shared", "s-first", now - 1_000);
        for (source, index) in [("s-second", 2), ("s-third", 3)] {
            store::insert_origin(
                &p,
                "shared",
                source,
                &format!("https://example.com/shared/{index}"),
                None,
                Some(now - 1_000),
            )
            .expect("origin inserts");
        }

        let query = FeedQuery {
            view: FeedView::Today,
            circle_id: None,
        };
        let first = feed(&p, &query, now).expect("first feed builds");
        let second = feed(&p, &query, now).expect("second feed builds");
        let primary = |feed: &Feed| {
            let item = feed
                .items
                .iter()
                .find(|item| item.id == "shared")
                .expect("shared item present");
            (item.source_id.clone(), item.circle_id.clone())
        };
        assert_eq!(
            primary(&first),
            ("s-first".to_string(), Some("c-first".to_string()))
        );
        assert_eq!(primary(&first), primary(&second));

        let (_, first_origins) = item_detail(&p, "shared", now)
            .expect("detail builds")
            .expect("item exists");
        let (_, second_origins) = item_detail(&p, "shared", now)
            .expect("detail builds")
            .expect("item exists");
        assert_eq!(first_origins.len(), 3);
        assert_eq!(first_origins[0].source_id, "s-first");
        assert_eq!(
            first_origins
                .iter()
                .map(|origin| origin.source_id.as_str())
                .collect::<Vec<_>>(),
            second_origins
                .iter()
                .map(|origin| origin.source_id.as_str())
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn store_items_enforces_daily_limit_and_counts_drops() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        let source = seeded_source(&p, "s1", None, 1.0);
        for index in 0..190 {
            insert_item_only(&p, &format!("existing-{index}"), now - 3_600_000);
        }
        let raws: Vec<RawItem> = (0..30).map(|index| raw(&format!("new-{index}"))).collect();

        let (inserted, dropped) = store_items(&p, &source, &raws, now).expect("items store");
        assert_eq!((inserted, dropped), (10, 20));
        assert_eq!(
            store::count_new_since(&p, now - 86_400_000).expect("count reads"),
            200
        );
        assert_eq!(
            store::count_new_since(&p, now + 1).expect("future window"),
            0,
            "跨过窗口起点后当日新增应回落"
        );
    }

    #[test]
    fn store_items_dedupes_same_round_url_without_drop_count() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        let source = seeded_source(&p, "s1", None, 1.0);
        let raws = vec![raw("same-url"), raw("same-url")];

        let (inserted, dropped) = store_items(&p, &source, &raws, now).expect("items store");
        assert_eq!((inserted, dropped), (1, 0));
        assert_eq!(store::count_new_since(&p, 0).expect("count reads"), 1);
    }

    #[test]
    fn store_items_skips_feed_content_when_reader_disabled() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        store::setting_set(&p, "reader.enabled", "0").expect("reader setting writes");
        let source = seeded_source(&p, "s1", None, 1.0);
        let mut item = raw("with-content");
        item.content = Some(format!("<p>{}</p>", "订阅流正文".repeat(100)));

        let (inserted, dropped) = store_items(&p, &source, &[item], now).expect("items store");
        assert_eq!((inserted, dropped), (1, 0));
        let item_id = urlutil::item_id("https://example.com/with-content");
        assert!(store::load_content(&p, &item_id)
            .expect("content loads")
            .is_none());
    }

    #[test]
    fn store_items_caches_feed_content_for_new_items() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        let source = seeded_source(&p, "s1", None, 1.0);
        let mut item = raw("with-content");
        item.content = Some(format!("<p>{}</p>", "订阅流正文".repeat(100)));

        let (inserted, dropped) = store_items(&p, &source, &[item], now).expect("items store");
        assert_eq!((inserted, dropped), (1, 0));

        let item_id = urlutil::item_id("https://example.com/with-content");
        let row = store::load_content(&p, &item_id)
            .expect("content loads")
            .expect("content row exists");
        assert_eq!(row.state, crate::domain::ReaderState::Ready);
        assert!(row
            .blocks
            .iter()
            .any(|block| block.text.contains("订阅流正文")));
    }

    #[test]
    fn store_items_archives_feed_content_for_favorited_merge_target() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        seeded_source(&p, "s1", None, 1.0);
        let source_b = seeded_source(&p, "s2", None, 1.0);
        let shared_id = urlutil::item_id("https://example.com/shared");
        insert_item_row(&p, &shared_id, "s1", now - 1_000);
        store::set_favorite(&p, &shared_id, true, now - 500).expect("favorite writes");

        let mut item = raw("shared");
        item.content = Some(format!("<p>{}</p>", "订阅流正文".repeat(100)));
        let (inserted, dropped) = store_items(&p, &source_b, &[item], now).expect("items store");
        assert_eq!((inserted, dropped), (0, 0));

        let row = store::load_content(&p, &shared_id)
            .expect("content loads")
            .expect("content row exists");
        assert_eq!(row.state, crate::domain::ReaderState::Ready);
        assert!(row.archived, "已收藏条目合并正文后应直接归档");
    }

    #[test]
    fn store_items_merges_existing_without_consuming_quota() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        seeded_source(&p, "s1", None, 1.0);
        let source_b = seeded_source(&p, "s2", None, 1.0);
        let shared_id = urlutil::item_id("https://example.com/shared");
        insert_item_row(&p, &shared_id, "s1", now - 1_000);

        let raws = vec![raw("shared")];
        let (inserted, dropped) = store_items(&p, &source_b, &raws, now).expect("items store");
        assert_eq!((inserted, dropped), (0, 0));
        let origins =
            store::load_origins(&p, std::slice::from_ref(&shared_id)).expect("origins load");
        assert_eq!(origins.len(), 2, "跨源命中应补归属而不消耗新增配额");
    }

    #[test]
    fn finish_success_records_drops_without_touching_failure_state() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        let source = seeded_source(&p, "s1", None, 1.0);
        for index in 0..190 {
            insert_item_only(&p, &format!("existing-{index}"), now - 3_600_000);
        }
        let raws: Vec<RawItem> = (0..30).map(|index| raw(&format!("new-{index}"))).collect();

        let result = finish_success(&p, &source, now, now - 1, raws, Some(200), None)
            .expect("success finishes");
        assert!(result.ok);
        assert_eq!(result.new_items, 10);
        assert_eq!(result.parsed_items, 30);
        assert_eq!(result.quota_dropped, 20);
        assert_eq!(result.error_kind, None);
        assert_eq!(result.next_retry_at, None);

        let logs = store::load_fetch_log(&p, Some("s1"), 10).expect("logs load");
        assert_eq!(logs[0].quota_dropped, 20);
        assert_eq!(logs[0].item_count, Some(30));

        let state = store::load_sources(&p)
            .expect("sources load")
            .into_iter()
            .find(|entry| entry.id == "s1")
            .expect("source exists")
            .state;
        assert_eq!(state.fail_count, 0);
        assert!(state.next_retry_at.is_none());
        assert!(state.last_ok_at.is_some());
    }

    #[test]
    fn success_write_section_is_inside_the_quota_guard() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let source = seeded_source(&test.ports(), "s1", None, 1.0);
        let log: Rc<RefCell<Vec<&'static str>>> = Rc::new(RefCell::new(Vec::new()));
        let db = OrderedDb {
            inner: &test.db,
            log: Rc::clone(&log),
        };
        let quota = OrderedQuota {
            log: Rc::clone(&log),
        };
        let p = Ports {
            fetch: &test.fetch,
            browser: &test.browser,
            db: &db,
            clock: &test.clock,
            schedule: &test.schedule,
            clipboard: &test.clipboard,
            log: &test.log,
            events: &test.events,
            assistant: &test.assistant,
            quota: &quota,
            lifecycle: &test.lifecycle,
        };

        let result = finish_success(&p, &source, now, now - 1, vec![raw("new")], Some(200), None)
            .expect("success finishes");
        assert_eq!(result.new_items, 1);

        let entries = log.borrow().clone();
        let position = |name: &str| entries.iter().position(|entry| *entry == name);
        let enter = position("enter").expect("critical section entered");
        let items = position("items").expect("items written");
        let fetch_log = position("fetch_log").expect("fetch log written");
        let leave = position("leave").expect("critical section left");
        assert!(enter < items, "条目写入必须在临界区内: {entries:?}");
        assert!(items < fetch_log, "抓取记录应写在条目之后: {entries:?}");
        assert!(fetch_log < leave, "抓取记录写完才能离开临界区: {entries:?}");
    }

    #[test]
    fn source_budget_limits_one_refresh_command() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        for index in 0..8 {
            seeded_source(&p, &format!("s{index}"), None, 1.0);
            test.fetch.enqueue_ok(rss_response());
        }

        let outcome = refresh_all(&p, RefreshRequest::manual(), now).expect("refresh");

        assert_eq!(outcome.processed, 6);
        assert_eq!(outcome.deferred, 2);
        assert_eq!(outcome.due_total, 8);
        assert_eq!(outcome.failed, 0);
        assert_eq!(outcome.deferred_source_ids.len(), 2);
        assert_eq!(test.fetch.calls(), 6);
    }

    #[test]
    fn time_budget_stops_before_next_source() {
        let now = 1_000_000_000_000i64;
        let test = ports_with_step(now, 8_000);
        let p = test.ports();
        for index in 0..3 {
            seeded_source(&p, &format!("s{index}"), None, 1.0);
            test.fetch
                .enqueue_err(PortError::with_detail("net.failed", "slow"));
        }

        let outcome = refresh_all(&p, RefreshRequest::manual(), now).expect("refresh");

        assert_eq!(outcome.processed, 2);
        assert_eq!(outcome.deferred, 1);
        assert_eq!(outcome.stopped.as_deref(), Some("budget"));
        assert_eq!(outcome.budget_exhausted.as_deref(), Some("time"));
        assert_eq!(test.fetch.calls(), 2);
        let logs = store::load_fetch_log(&p, None, 10).expect("fetch log loads");
        assert_eq!(logs.len(), 2, "在飞请求完成后仍要落抓取记录");
    }

    #[test]
    fn deferred_sources_keep_their_state() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        for index in 0..8 {
            seeded_source(&p, &format!("s{index}"), None, 1.0);
            test.fetch.enqueue_ok(rss_response());
        }

        let _ = refresh_all(&p, RefreshRequest::manual(), now).expect("refresh");
        let sources = store::load_sources(&p).expect("sources load");
        for id in ["s6", "s7"] {
            let state = &sources
                .iter()
                .find(|source| source.id == id)
                .expect("source exists")
                .state;
            assert_eq!(state.last_fetch_at, None, "{id}");
            assert_eq!(state.fail_count, 0, "{id}");
        }
        let fetched = &sources
            .iter()
            .find(|source| source.id == "s0")
            .expect("source exists")
            .state;
        assert_eq!(fetched.last_fetch_at, Some(now));
    }

    #[test]
    fn rotation_covers_all_sources_across_small_slices() {
        let start = 1_000_000_000_000i64;
        let test = ports(start);
        let p = test.ports();
        for index in 0..4 {
            seeded_source(&p, &format!("s{index}"), None, 1.0);
            test.fetch.enqueue_ok(rss_response());
        }

        let mut seen = std::collections::BTreeSet::new();
        for round in 0..4u32 {
            let now = start + (i64::from(round) + 1) * 70_000;
            let outcome = refresh_all_with_budget(
                &p,
                RefreshRequest::auto(),
                now,
                Budget::from_limits(now, i64::MAX, 1),
            )
            .expect("refresh");
            assert_eq!(outcome.processed, 1, "round {round}");
            assert_eq!(outcome.deferred, 3 - round, "round {round}");
            let request = test.fetch.requests().last().expect("request").clone();
            seen.insert(request.url);
        }
        assert_eq!(seen.len(), 4);
    }

    #[test]
    fn idle_tick_does_not_fetch_or_defer() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        for index in 0..2 {
            let source = seeded_source(&p, &format!("s{index}"), None, 1.0);
            store::save_source_state(
                &p,
                &source.id,
                now,
                Some(now),
                None,
                0,
                None,
                None,
                None,
                None,
            )
            .expect("state saves");
        }

        let outcome = refresh_all(&p, RefreshRequest::auto(), now).expect("refresh");

        assert_eq!(outcome.processed, 0);
        assert_eq!(outcome.deferred, 0);
        assert_eq!(outcome.skipped, 2);
        assert_eq!(outcome.due_total, 0);
        assert_eq!(test.fetch.calls(), 0);
    }

    #[test]
    fn shutdown_signal_defers_everything_without_fetching() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        seeded_source(&p, "s0", None, 1.0);
        test.lifecycle.set(true);

        let outcome = refresh_all(&p, RefreshRequest::manual(), now).expect("refresh");

        assert_eq!(outcome.processed, 0);
        assert_eq!(outcome.deferred, 1);
        assert_eq!(outcome.stopped.as_deref(), Some("shutdown"));
        assert_eq!(outcome.budget_exhausted, None);
        assert_eq!(test.fetch.calls(), 0);
    }

    #[test]
    fn tick_done_log_carries_reconciliation_fields() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        for index in 0..8 {
            seeded_source(&p, &format!("s{index}"), None, 1.0);
            test.fetch.enqueue_ok(rss_response());
        }

        let outcome = refresh_all(&p, RefreshRequest::auto(), now).expect("tick");
        let logs = test.log.infos();
        let line = logs
            .iter()
            .find(|line| line.contains("news: tick done"))
            .expect("tick log");
        assert!(line.contains("processed=6"), "{line}");
        assert!(line.contains("deferred=2"), "{line}");
        assert!(line.contains("dueTotal=8"), "{line}");
        assert!(line.contains("roundsUpperBound="), "{line}");
        assert_eq!(outcome.processed + outcome.deferred, outcome.due_total);
    }

    #[test]
    fn index_truncation_keeps_completed_children() {
        let now = 1_000_000_000_000i64;
        let test = ports_with_step(now, 5_000);
        let p = test.ports();
        seeded_hn_source(&p, "hn");
        test.fetch.enqueue_ok(FetchResponse {
            status: 200,
            body: "[1,2,3,4,5]".into(),
            headers: Vec::new(),
        });
        for id in [1u64, 2, 3] {
            test.fetch.enqueue_ok(FetchResponse {
                status: 200,
                body: format!(
                    r#"{{"id":{id},"type":"story","title":"Story {id}","url":"https://example.com/{id}","time":1794315600}}"#
                ),
                headers: Vec::new(),
            });
        }

        let outcome = refresh_all_with_budget(
            &p,
            RefreshRequest::manual(),
            now,
            Budget::from_limits(now, crate::budget::COMMAND_TIME_BUDGET_MS, 1),
        )
        .expect("refresh");

        assert_eq!(outcome.processed, 1);
        assert_eq!(outcome.deferred, 0);
        let result = &outcome.results[0];
        assert!(result.ok, "部分成功仍按成功落库");
        assert_eq!(result.partial.as_deref(), Some("budget"));
        assert_eq!(result.parsed_items, 2);
        assert_eq!(result.new_items, 2);
        assert_eq!(test.fetch.calls(), 3, "index + 2 个完成的子请求");
        let logs = store::load_fetch_log(&p, Some("hn"), 10).expect("fetch log");
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].item_count, Some(2));
        assert_eq!(store::count_new_since(&p, now - 1).expect("new count"), 2);
    }

    #[test]
    fn shutdown_after_second_source_keeps_completed_data() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let lifecycle = TestLifecycle::new();
        let fetch = SignalFetch {
            inner: &test.fetch,
            lifecycle: &lifecycle,
            signal_after: 2,
            calls: Cell::new(0),
        };
        for index in 0..3 {
            seeded_source(&test.ports(), &format!("s{index}"), None, 1.0);
            test.fetch.enqueue_ok(rss_response());
        }
        let p = Ports {
            fetch: &fetch,
            browser: &test.browser,
            db: &test.db,
            clock: &test.clock,
            schedule: &test.schedule,
            clipboard: &test.clipboard,
            log: &test.log,
            events: &test.events,
            assistant: &test.assistant,
            quota: &test.quota,
            lifecycle: &lifecycle,
        };

        let outcome = refresh_all(&p, RefreshRequest::manual(), now).expect("refresh");

        assert_eq!(outcome.processed, 2);
        assert_eq!(outcome.deferred, 1);
        assert_eq!(outcome.stopped.as_deref(), Some("shutdown"));
        assert_eq!(outcome.failed, 0);
        assert_eq!(test.fetch.calls(), 2);
        let logs = store::load_fetch_log(&p, None, 10).expect("fetch log");
        assert_eq!(logs.len(), 2);
        let sources = store::load_sources(&p).expect("sources load");
        let state = |id: &str| {
            sources
                .iter()
                .find(|source| source.id == id)
                .expect("source exists")
                .state
                .clone()
        };
        assert_eq!(state("s0").last_fetch_at, Some(now));
        assert_eq!(state("s1").last_fetch_at, Some(now));
        assert_eq!(state("s2").last_fetch_at, None);
        let new = store::count_new_since(&p, now - 1).expect("new count");
        let dropped = store::sum_dropped_since(&p, now - 1).expect("dropped count");
        let parsed: u32 = logs.iter().filter_map(|entry| entry.item_count).sum();
        assert_eq!(new, 1, "两个源命中同一地址，只新增一条");
        assert_eq!(dropped, 0);
        assert_eq!(parsed, new + dropped + 1, "第二个源命中已有条目");
    }

    #[test]
    fn two_refreshes_share_the_remaining_quota_without_overshoot() {
        let now = 1_000_000_000_000i64;
        let test = ports(now);
        let p = test.ports();
        let source = seeded_source(&p, "s1", None, 1.0);
        for index in 0..190 {
            insert_item_only(&p, &format!("existing-{index}"), now - 3_600_000);
        }
        let first: Vec<RawItem> = (0..10).map(|index| raw(&format!("a-{index}"))).collect();
        let second: Vec<RawItem> = (0..10).map(|index| raw(&format!("b-{index}"))).collect();

        let (new_a, dropped_a) = store_items(&p, &source, &first, now).expect("first refresh");
        let (new_b, dropped_b) = store_items(&p, &source, &second, now).expect("second refresh");

        assert_eq!(new_a + new_b, 10, "两次刷新合计只能消耗剩余 10 个入库名额");
        assert_eq!(dropped_a + dropped_b, 10);
        assert_eq!(new_a + dropped_a, 10);
        assert_eq!(new_b + dropped_b, 10);
        assert_eq!(
            store::count_new_since(&p, now - 86_400_000).expect("count reads"),
            200,
            "入库总数不得超过每日上限"
        );
    }
}
