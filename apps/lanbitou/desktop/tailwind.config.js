import { hostTailwindTheme } from '../../../scripts/lib/style-layering.mjs'

/** @type {import('tailwindcss').Config} */
export default {
  // 桌面 UI 宿主修正：app 前端独立挂载包，Tailwind 自编译（宿主不再扫描 wasm-apps 树）。
  // 设计 token（var(--bg-page) 等）由宿主文档根提供；SDK 组件类从 node_modules 扫描。
  content: [
    './index.html',
    './src/**/*.{vue,js,ts,jsx,tsx}',
    // 纯文本处理模块含正则字符类（如 [-:|\\s]），Tailwind 扫描会把它误当任意值类并产出非法 CSS
    '!./src/preview/excerpt.ts',
    './node_modules/@binblink/wasmnest-plugin-sdk-desktop/src/**/*.{vue,js,ts,jsx,tsx}',
  ],
  darkMode: 'class',
  // 宿主定义过的工具类名（颜色 / 字号 / 字体 / 圆角 / 阴影）取宿主同值：应用 CSS 注入在
  // 宿主样式表之后，同名不同值会把宿主壳一起改掉。未用到的类不产 CSS。
  theme: { extend: hostTailwindTheme() },
  plugins: [],
}
