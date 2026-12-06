import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

/** Remote Services（移动端）独立测试：`@` 别名指向本 app src。 */
export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    globals: true,
    include: ['src/**/__tests__/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
  },
  resolve: {
    alias: [
      {
        find: /^@net-config-shared\/(.*)$/,
        replacement: resolve(__dirname, '../shared/$1'),
      },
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