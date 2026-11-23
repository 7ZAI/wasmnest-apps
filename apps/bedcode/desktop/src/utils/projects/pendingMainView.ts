/**
 * 一次性主视图意图通道
 *
 * 项目列表页点卡片入口时，用户要求首帧就落在目标视图（进入=终端，查看项目=工程文件）。
 * 主视图偏好存在 KV 里，但异步读回会先渲染一帧终端；若把意图写进路由 query，KeepAlive 又会按
 * fullPath 缓存出第二个工作台实例，终端、文件树与标签状态会分裂。因此这里用
 * 模块级内存通道：列表页写入，工作台初始化时读取即删除，只消费一次。
 */

export type MainView = 'terminal' | 'files'

const intents = new Map<string, MainView>()

/** 写入意图；同项目重复写入以最后一次为准 */
export function requestMainView(projectId: string, view: MainView): void {
  if (!projectId) return
  intents.set(projectId, view)
}

/** 读取并删除意图；没有则返回 null */
export function takeMainViewIntent(projectId: string): MainView | null {
  if (!projectId) return null
  const view = intents.get(projectId)
  if (!view) return null
  intents.delete(projectId)
  return view
}

/** 清空全部意图（测试隔离 / 应用卸载） */
export function clearMainViewIntent(): void {
  intents.clear()
}
