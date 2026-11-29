//! 编排域时间与退避抖动注入点。
//!
//! 生产路径使用系统时钟；测试使用固定时钟推进，不产生真实等待。

/// 编排域时间源。
pub(crate) trait Clock {
    /// Unix 毫秒时间戳。
    fn now_ms(&self) -> i64;
    /// 与 [`Clock::now_ms`] 表示同一时刻的 RFC3339 时间串。
    fn now_rfc3339(&self) -> String;
}

/// 系统时钟：与既有时间函数同源，秒级精度。
pub(crate) struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> i64 {
        crate::config::model::unix_from_rfc3339(&crate::config::model::now_rfc3339())
            .and_then(|seconds| i64::try_from(seconds).ok())
            .map(|seconds| seconds.saturating_mul(1000))
            .unwrap_or(0)
    }

    fn now_rfc3339(&self) -> String {
        crate::config::model::now_rfc3339()
    }
}

/// 退避基准（毫秒）：第 1/2/3 次重试分别为 5s / 30s / 2min。
pub(crate) const RETRY_BACKOFF_MS: [i64; 3] = [5_000, 30_000, 120_000];

/// 计算一次退避延迟；抖动由调用方注入，测试传入恒等函数即可确定性推进。
pub(crate) fn retry_backoff_ms(attempt: u8, jitter: &mut impl FnMut(i64) -> i64) -> i64 {
    let index = usize::from(attempt.saturating_sub(1)).min(RETRY_BACKOFF_MS.len() - 1);
    jitter(RETRY_BACKOFF_MS[index]).max(0)
}

/// equal jitter 退避：`base/2 + rand(0..base/2)`，`rng` 返回 `[0, upper]`。
///
/// 序列长度按 `max_attempts` 截断，不足取末项；退避期间节点为 Ready，不占活跃槽。
pub(crate) fn backoff_with_jitter(
    attempt: u8,
    max_attempts: u8,
    rng: &mut impl FnMut(i64) -> i64,
) -> i64 {
    backoff_with_series(attempt, max_attempts, &RETRY_BACKOFF_MS, rng)
}

/// 按计划 / 运行期配置的退避序列计算；空序列回退默认表。
pub(crate) fn backoff_with_series(
    attempt: u8,
    max_attempts: u8,
    series: &[i64],
    rng: &mut impl FnMut(i64) -> i64,
) -> i64 {
    if max_attempts == 0 {
        return 0;
    }
    let series = if series.is_empty() {
        &RETRY_BACKOFF_MS[..]
    } else {
        series
    };
    let index = usize::from(attempt.saturating_sub(1)).min(usize::from(max_attempts) - 1);
    let base = series[index.min(series.len() - 1)];
    let half = base / 2;
    if half == 0 {
        return base;
    }
    half + rng(half).clamp(0, half)
}

/// 固定时钟：测试专用，时间完全由调用方给定。
#[cfg(test)]
#[derive(Debug, Clone)]
pub(crate) struct FixedClock {
    now_ms: i64,
    now_rfc3339: String,
}

#[cfg(test)]
impl FixedClock {
    pub(crate) fn new(now_ms: i64, now_rfc3339: impl Into<String>) -> Self {
        Self {
            now_ms,
            now_rfc3339: now_rfc3339.into(),
        }
    }
}

#[cfg(test)]
impl Clock for FixedClock {
    fn now_ms(&self) -> i64 {
        self.now_ms
    }

    fn now_rfc3339(&self) -> String {
        self.now_rfc3339.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_clock_does_not_touch_the_wall_clock() {
        let clock = FixedClock::new(1_700_000_000_000, "2026-11-28T00:00:00Z");
        assert_eq!(clock.now_ms(), 1_700_000_000_000);
        assert_eq!(clock.now_rfc3339(), "2026-11-28T00:00:00Z");
    }

    #[test]
    fn retry_backoff_uses_injected_jitter() {
        let mut halve = |base| base / 2;
        assert_eq!(retry_backoff_ms(1, &mut halve), 2_500);
        assert_eq!(retry_backoff_ms(2, &mut halve), 15_000);
        assert_eq!(retry_backoff_ms(3, &mut halve), 60_000);
        assert_eq!(
            retry_backoff_ms(9, &mut halve),
            60_000,
            "超出上限沿用最后一档"
        );

        let mut negative = |_base| -1;
        assert_eq!(
            retry_backoff_ms(2, &mut negative),
            0,
            "抖动夹到非负，避免到期时间倒退"
        );
    }

    #[test]
    fn equal_jitter_stays_within_half_window_and_truncates_to_max_attempts() {
        let mut zero = |_upper| 0;
        assert_eq!(backoff_with_jitter(1, 3, &mut zero), 2_500);

        let mut full = |upper| upper;
        assert_eq!(backoff_with_jitter(1, 3, &mut full), 5_000);
        assert_eq!(backoff_with_jitter(2, 3, &mut full), 30_000);
        assert_eq!(
            backoff_with_jitter(9, 3, &mut full),
            120_000,
            "超出 maxAttempts 沿用末档"
        );
        assert_eq!(
            backoff_with_jitter(1, 0, &mut full),
            0,
            "零上限不产生退避"
        );
    }
}