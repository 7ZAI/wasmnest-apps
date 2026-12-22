#!/usr/bin/env node
/**
 * 已退役：NSH 迁移后平台仓不再提供 npm SDK dist / WIT 拼装物，
 * 应用仓也是零 npm 依赖（`just check` / `just test-run` / `just build` 直接调
 * nsh / cargo / node，不需要任何跨仓生成物）。
 */
console.error(
  '[prepare-platform] 已退役：应用仓零 npm 依赖，CI 不再需要补齐平台侧生成物；' +
    '直接运行 just check / just test-run / just build。',
)
process.exit(1)
