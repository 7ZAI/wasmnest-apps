/**
 * `.vue` 单文件组件的模块声明
 *
 * `tsc --noEmit` 不展开 SFC；`vue-tsc` 会覆盖这条声明做真实类型检查。
 * 这里只保证纯 `tsc` 检查（CI 的快速通道）不因 SFC 导入报 TS2307。
 */
declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>
  export default component
}
