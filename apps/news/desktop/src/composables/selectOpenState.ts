import { ref } from 'vue'

/**
 * 宿主共享 Select 只发 `open` 事件，没有收起事件，也没有展开态属性。
 * 弹窗无法仅凭事件目标判断「Esc 是在收下拉」还是「Esc 是在关弹窗」：
 * 触发器收起时 Esc 同样冒泡到 document。这里维护「当前下拉是否展开」：
 * - `open` 事件置位；
 * - 遮罩内任意 mousedown（Select 在点击触发器 / 选项 / 外部时收起自身）
 *   与视口缩放后复位。
 * 下拉因滚动收起的情况可能残留一次置位，最多让下一次 Esc 被吞掉，
 * 不会误关整份表单。
 */
const selectOpen = ref(false)

export function noteSelectOpened(): void {
  selectOpen.value = true
}

export function resetSelectOpenState(): void {
  selectOpen.value = false
}

/** 读取并消费：一次展开只领取一次 Esc */
export function consumeOpenSelect(): boolean {
  if (!selectOpen.value) return false
  selectOpen.value = false
  return true
}
