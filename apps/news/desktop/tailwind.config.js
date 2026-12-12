import { hostTailwindTheme } from '../../../scripts/lib/style-layering.mjs'

/** @type {import('tailwindcss').Config} */
export default {
  // 桌面挂载包自带依赖，Tailwind 类名自编译（宿主不扫描本仓）。
  // node_modules 那条必须保留：app 吃发布物时 SDK 源码在 node_modules 里。
  content: [
    './index.html',
    './src/**/*.{vue,js,ts,jsx,tsx}',
    './node_modules/@binblink/wasmnest-plugin-sdk-desktop/src/**/*.{vue,js,ts,jsx,tsx}',
    '../../packages/plugin-sdk-desktop/src/**/*.{vue,js,ts,jsx,tsx}',
  ],
  darkMode: 'class',
  // 设计 token → 语义工具类。
  //
  // 这些别名必须由本工程生成：宿主已不扫描 wasm-apps 树，`rounded-input` /
  // `shadow-input-focus` / `border-brand` 这类 token 别名没人代生。宿主定义过的名字取
  // 宿主同值（应用 CSS 注入在宿主样式表之后，同名不同值会把宿主壳一起改掉）；下面两个
  // 是本应用自己追加的别名，宿主没有同名类。
  theme: {
    extend: {
      ...hostTailwindTheme(),
      colors: {
        ...hostTailwindTheme().colors,
        hover: 'var(--bg-hover)',
        input: 'var(--bg-input)',
      },
    },
  },
  plugins: [],
}
