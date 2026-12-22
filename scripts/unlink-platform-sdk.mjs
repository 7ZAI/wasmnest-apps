#!/usr/bin/env node
// 撤销 `link-platform-sdk.mjs` 的本地平台源码切换，回到发布物精确版本。
//
// 行为：
//   · 按 marker（.platform-sdk-link.json）记录的原始 spec 写回声明了 SDK 依赖的 package.json
//     （当前只有根 package.json）；marker 缺失时把 `file:` 依赖写回精确版本；
//   · 删除 .cargo/config.toml 的 link patch 块；
//   · 删除 marker；应用仓零 npm 依赖，不需要再执行依赖安装。
// 幂等：重复执行不抛错。
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveSdkExactVersion, revertLink } from './platform-sdk-link.mjs'

const APPS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const exactVersion = resolveSdkExactVersion(APPS_ROOT)
const result = revertLink({ appsRoot: APPS_ROOT })

if (result.markerExisted) {
  console.log(`[unlink-platform-sdk] 已按 marker 还原 ${result.restored.length} 个 package.json`)
} else {
  console.warn(
    '[unlink-platform-sdk] 未找到 marker（.platform-sdk-link.json）：' +
      `已按精确版本 ${exactVersion} 还原 ${result.restored.length} 个 file: 依赖。`,
  )
}
if (result.cargoConfigRestored) console.log('[unlink-platform-sdk] 已删除 .cargo/config.toml 的 link patch 块')
if (result.restored.length === 0 && !result.cargoConfigRestored) {
  console.log('[unlink-platform-sdk] 当前已是发布物状态，无需改动')
}

console.log(
  `[unlink-platform-sdk] 依赖已还原为发布版精确版本（${exactVersion}）；应用仓零 npm 依赖，无需安装。`,
)
