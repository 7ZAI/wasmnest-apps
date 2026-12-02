import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

/** Speech（移动端）独立测试：`@` 别名指向本 app src */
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
      { find: /^html5-qrcode$/, replacement: resolve(__dirname, 'node_modules/html5-qrcode') },
      {
        find: /^html5-qrcode\/(.*)$/,
        replacement: resolve(__dirname, 'node_modules/html5-qrcode/$1'),
      },
      { find: '@', replacement: resolve(__dirname, 'src') },
    ],
  },
})
