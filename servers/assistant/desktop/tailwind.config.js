import { hostTailwindTheme } from '../../../scripts/lib/style-layering.mjs'

/** @type {import('tailwindcss').Config} */
export default {
  // 桌面 UI 宿主修正：app 前端独立挂载包，Tailwind 自编译（宿主不再扫描 wasm-apps 树）
  content: ['./src/**/*.{vue,js,ts,jsx,tsx}'],
  darkMode: 'class',
  // 宿主定义过的工具类名（颜色 / 字号 / 字体 / 圆角 / 阴影）取宿主同值：应用 CSS 注入在
  // 宿主样式表之后，同名不同值会把宿主壳一起改掉。这里原先写了一套更紧凑的字号
  // （11 / 12 / 13 / 15 / 18px），与宿主 `.text-xs` 等同名不同值；需要紧凑字号时用
  // 任意值类（如 `text-[12px]`），类名唯一、不会与宿主撞名。
  theme: { extend: hostTailwindTheme() },
  plugins: [],
}
