/**
 * 移动任务域纯函数（时间解析等），无 NSH / 宿主依赖，便于 native 单测。
 */

/**
 * 解析「本地时间」触发串为 UTC ISO 字符串（定时任务命令 `trigger_at` 要求 ISO）。
 *
 * 接受 `YYYY-MM-DD HH:mm` 或 `YYYY-MM-DDTHH:mm`（分隔符空格或 T）。字段越界
 * （月/日/时/分）或格式不符一律返回 null——由调用方显式报「格式不正确」，
 * 不静默生成一个错误时间。
 */
export function parseLocalTrigger(value: string): string | null {
  const raw = value.trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(raw)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  if (month < 1 || month > 12) return null
  if (day < 1 || day > 31) return null
  if (hour > 23) return null
  if (minute > 59) return null
  const local = new Date(year, month - 1, day, hour, minute, 0, 0)
  if (Number.isNaN(local.getTime())) return null
  return local.toISOString()
}

/** 本地时区展示：UTC ISO → `YYYY-MM-DD HH:mm`（解析失败原样返回）。 */
export function formatLocalTrigger(iso: string): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return iso
  const d = new Date(time)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}