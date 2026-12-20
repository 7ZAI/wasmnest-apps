/**
 * 平台仓（wasmnest）路径 resolver —— 三仓拆分 spec §5-E3 / §5-E7（应用 → 平台方向）。
 *
 * NSH 化后应用构建不再写平台宿主 resources：这里只保留 CI / 平台集成脚本需要的
 * 平台仓根定位。
 *
 * 规则（fail-visible）：
 *  1. `WASMNEST_PLATFORM_ROOT` 显式指定（CI / 非常规布局）；
 *  2. 未设时按 R1 布局推导：应用仓根（本文件上一级）的兄弟目录 `wasmnest`；
 *  3. 目录缺失时抛错，不返回可能无效的路径。
 */
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 应用仓根：本文件在 `<appsRoot>/scripts/` 下 */
export const APPS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 平台仓根。 */
export function platformRoot() {
  const override = process.env.WASMNEST_PLATFORM_ROOT
  if (override) {
    if (!existsSync(override)) {
      throw new Error(`[platform-paths] WASMNEST_PLATFORM_ROOT 指向的目录不存在: ${override}`)
    }
    return resolve(override)
  }
  const fallback = resolve(APPS_ROOT, '..', 'wasmnest')
  if (!existsSync(fallback)) {
    throw new Error(
      `[platform-paths] 平台仓缺失: ${fallback}。` +
        `请按 R1 布局把平台仓放在应用仓的兄弟目录，或设置 WASMNEST_PLATFORM_ROOT 指向它。`,
    )
  }
  return fallback
}
