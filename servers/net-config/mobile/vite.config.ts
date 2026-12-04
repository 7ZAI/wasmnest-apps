import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import { wasmnestPlugin } from '@binblink/wasmnest-plugin-sdk-mobile/vite'
import { i18nPrecompile } from '../../../scripts/lib/i18n-precompile.mjs'

/**
 * 远程服务（移动端）构建：SDK `wasmnestPlugin()`（vue / vue-i18n / pinia 外置为
 * 宿主全局）；产物入口 `src/index.ts`，宿主 loader 调 activate 注册运行面。
 *
 * Rust 为双端单产物：`wasmnest.sharedRustManifest` 指向桌面工程的共享 crate，
 * 移动构建链负责 wasm32-unknown-unknown + 组件化。
 *
 * i18n：消息构建期预编译成 `(ctx) => string`，注册进宿主实例后不再触发宿主的
 * 消息编译器（安全审查 #50：CSP 撤 'unsafe-eval'）。新增语言文件必须加进清单。
 */
export default defineConfig({
  plugins: [
    vue(),
    i18nPrecompile({ include: ['src/i18n/zh-CN.ts', 'src/i18n/en.ts'] }),
    wasmnestPlugin(),
  ],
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
    ],
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      formats: ['es'],
      fileName: () => 'index.js',
    },
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    minify: 'terser',
  },
})