/**
 * 应用内返回分发（桌面挂载包 ↔ 平台返回键）
 * -----------------------------------------------------------------------------
 * 平台工具栏 / 悬浮导航的「返回」在应用前台时先调本应用 `AppMountHandle.back()`，
 * 入口把请求转到这里，由「当前有可退状态的界面」消费：
 * - 处理器返回 true = 收掉一层（弹窗 / 二级页 / 目录上一级），平台不再退面；
 * - 全部返回 false / 没有处理器 = 应用已在根页面，平台兜底（回进入应用前的面）。
 *
 * 后注册者优先（深层视图晚于根组件挂载）。注册点分散在组件里，所以用模块级单例
 * 而不是 props / inject：返回是平台级输入，宿主只认识入口，不关心应用内部结构。
 * 独立挂载包各自持有一份（应用不自带共享运行时），语义与平台契约一一对应。
 */
type AppBackHandler = () => boolean

const handlers: AppBackHandler[] = []

/** 注册返回处理器；返回值 = 注销（组件卸载 / 应用重挂载时调用） */
export function registerAppBack(handler: AppBackHandler): () => void {
  handlers.push(handler)
  return () => {
    const index = handlers.indexOf(handler)
    if (index >= 0) handlers.splice(index, 1)
  }
}

/**
 * 请求应用内返回：true = 本次已被应用消费。
 *
 * 单个处理器抛错不波及其余处理器（与平台侧的异常隔离同口径）；全部未消费时
 * 返回 false，由平台退面。
 */
export function requestAppBack(): boolean {
  for (let i = handlers.length - 1; i >= 0; i -= 1) {
    try {
      if (handlers[i]()) return true
    } catch {
      // 一个界面的返回失败不应让整个返回键失效
    }
  }
  return false
}
