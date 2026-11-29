import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import cssInjectedByJsPlugin from 'vite-plugin-css-injected-by-js'

/**
 * Latency Bench 前端构建（桌面挂载包形态，与 monitor 同构）
 *
 * 入口 = `src/entry.ts`（mountApp 契约）；产物 = 单文件 `dist/index.js`（inline
 * CSS）。**无外部化**（不写 `window.__WASMNEST_SHARED__`），独立包自足。
 * 无 i18n：测量仪文案只有档位标签（语言中性）与少量中文说明，E2E 锚点全部
 * 走 `data-testid`，不依赖显示文本（docs/E2E.md §6.2 纪律）。
 */
export default defineConfig({
  plugins: [vue(), cssInjectedByJsPlugin()],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    lib: {
      entry: resolve(__dirname, 'src/entry.ts'),
      formats: ['es'],
      fileName: () => 'index.js',
    },
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
    minify: 'terser',
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
})
