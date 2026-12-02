import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

/**
 * bedcode（移动端）独立测试（三仓拆分 §5-E7 收口：app 测试随源码住应用仓）。
 *
 * 原由移动宿主 vitest 统一驱动（app 源码在宿主仓内时），拆分后自足运行：
 * `@` 别名指向本 app src；Tauri core 替身在 setup.ts（Channel 构造依赖真实 WebView）。
 */
// 平台仓根（R1 兄弟布局；WASMNEST_PLATFORM_ROOT 可覆盖）：app 测试里少数用例要读
// 宿主运行时面（移动端 i18n 目录 `wasmnest-mobile/src/locales`），经 `@host` 别名指向。
const PLATFORM_ROOT =
  process.env.WASMNEST_PLATFORM_ROOT ?? resolve(__dirname, '../../../../wasmnest')

export default defineConfig({
  server: {
    fs: {
      // 共享扫码测试在 app 目录之外，需显式放行仓根（dev 与测试同源）
      allow: [resolve(__dirname, '../../..')],
    },
  },
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    globals: true,
    setupFiles: ['src/__tests__/setup.ts'],
    include: ['src/**/__tests__/**/*.test.ts', '../../../shared/qr-scanner/__tests__/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
  },
  resolve: {
    alias: [
      // 更具体的别名必须在 `@` 之前：字符串别名按前缀匹配，`@` 会吞掉 `@qr-scanner/...`
      {
        find: /^@qr-scanner\/(.*)$/,
        replacement: resolve(__dirname, '../../../shared/qr-scanner/$1'),
      },
      { find: '@', replacement: resolve(__dirname, 'src') },
      { find: '@host', replacement: resolve(PLATFORM_ROOT, 'wasmnest-mobile/src') },
      { find: /^html5-qrcode$/, replacement: resolve(__dirname, 'node_modules/html5-qrcode') },
      {
        find: /^html5-qrcode\/(.*)$/,
        replacement: resolve(__dirname, 'node_modules/html5-qrcode/$1'),
      },
      // 跨端单测引用 desktop 的 qrRender.ts（其 import 'qrcode'）：vite 按被引用文件
      // 所在目录向上解析 node_modules，从 apps/bedcode/desktop 路径看不到移动端的
      // 依赖，故显式把 qrcode 指到本端已安装的副本（qrcode 已在本端 package.json 声明）
      { find: 'qrcode', replacement: resolve(__dirname, 'node_modules/qrcode') },
    ],
  },
})
