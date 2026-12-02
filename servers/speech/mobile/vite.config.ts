import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import { wasmnestPlugin } from '@binblink/wasmnest-plugin-sdk-mobile/vite'
import { i18nPrecompile } from '../../../scripts/lib/i18n-precompile.mjs'

/**
 * Speech（移动端）构建：SDK `wasmnestPlugin()`（vue / vue-i18n 外置为宿主全局）；
 * 产物入口 `src/index.ts`，宿主 loader 调 activate 注册运行面。
 *
 * 移动端没有本地识别能力，运行面只做远端供应商配置、凭据存在性、就绪探测与
 * 元数据记录，不提供录音或试识别入口。
 *
 * i18n 消息构建期预编译；新增语言文件必须加进本清单。
 */
export default defineConfig({
  plugins: [
    vue(),
    i18nPrecompile({ include: ['src/i18n/zh-CN.ts', 'src/i18n/en.ts'] }),
    wasmnestPlugin(),
  ],
  resolve: {
    alias: [
      // 扫码栈住仓根 `shared/qr-scanner/`（assistant / speech / bedcode /
      // file-transfer 共用同一实现）；共享模块的裸导入按本端安装位置解析。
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
    rollupOptions: {
      output: {
        codeSplitting: false,
      },
    },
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
