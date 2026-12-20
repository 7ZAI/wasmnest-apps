/**
 * 小工具函数（格式化 / 时间）
 */

/** 毫秒 → 秒文案（整数省小数：1s / 1.5s / 30s） */
export function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(1).replace(/\.0$/, "") + "s";
}

/** 对话列表相对时间（列表副行 / 移动抽屉） */
export function relativeTimeText(
  iso: string,
  nowMs: number,
  locale: string,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (!iso) return "";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (diffMin < 1) return t("timeJustNow");
  if (diffMin < 60) return t("timeMinutesAgo", { n: diffMin });
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return t("timeHoursAgo", { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return t("timeDaysAgo", { n: days });
  try {
    return new Date(ts).toLocaleDateString(locale === "zh-CN" ? "zh-CN" : "en-US");
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}
