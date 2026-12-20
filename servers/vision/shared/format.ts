/** 纯展示格式化（无 DOM / 无 Intl 依赖，QuickJS 与测试环境一致） */

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

export function formatTime(ms: number, withYear = true): string {
  if (!ms) return '—'
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  const month = pad(date.getMonth() + 1)
  const day = pad(date.getDate())
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return withYear ? `${date.getFullYear()}-${month}-${day} ${time}` : `${month}-${day} ${time}`
}

export function formatElapsed(ms: number): string {
  return ms > 0 ? `${ms} ms` : '—'
}
