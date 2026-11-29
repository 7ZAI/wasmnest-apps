/**
 * 助手附件挑选前端适配（桌面）
 *
 * 系统选择框、逐文件文本门禁都在插件命令里；本模块只发起 `assistant.attach-pick`、
 * 持有已读入的附件 chips 状态，并把逐文件拒绝理由映射成本地化文案（点名文件，
 * 不静默丢弃）。附件内容只在前端内存，随消息内联后清空，不进日志。
 */

import { ref } from 'vue'
import type { Ref } from 'vue'
import {
  ASSISTANT_ATTACH_PICK_COMMAND,
  type AssistantInvoke,
  type AttachPickResult,
  type RejectedAttachment,
  type TextAttachment,
} from '../types'

let attachmentSeq = 0

function nextAttachmentId(): string {
  attachmentSeq += 1
  return `attach-${attachmentSeq}`
}

/** 逐文件拒绝理由 → 本地化短句（调用方负责拼装成整段提示）。 */
export function describeRejection(reason: string, t: (key: string) => string): string {
  switch (reason) {
    case 'too-large':
      return t('assistant.chat.attachRejectTooLarge')
    case 'unreadable':
      return t('assistant.chat.attachRejectUnreadable')
    case 'empty':
      return t('assistant.chat.attachRejectEmpty')
    case 'too-many':
      return t('assistant.chat.attachRejectTooMany')
    default:
      return t('assistant.chat.attachRejectUnreadable')
  }
}

/** 把逐文件拒绝汇总成一行提示：`a.txt：超过大小上限；b.png：仅支持文本文件`。 */
export function describeRejections(
  rejected: RejectedAttachment[],
  t: (key: string) => string,
): string {
  return rejected
    .map((item) => `${item.name}：${describeRejection(item.reason, t)}`)
    .join('；')
}

export interface AttachmentsController {
  items: Ref<TextAttachment[]>
  picking: Ref<boolean>
  /** 弹系统选择框并把通过门禁的文件加入列表；返回逐文件拒绝清单 */
  pick: () => Promise<RejectedAttachment[]>
  remove: (id: string) => void
  clear: () => void
}

export function useAttachments(invoke: AssistantInvoke): AttachmentsController {
  const items = ref<TextAttachment[]>([])
  const picking = ref(false)

  async function pick(): Promise<RejectedAttachment[]> {
    if (picking.value) return []
    picking.value = true
    try {
      const result = await invoke<AttachPickResult>(ASSISTANT_ATTACH_PICK_COMMAND, {})
      const known = new Set(items.value.map((item) => item.path))
      for (const attachment of result.attachments ?? []) {
        if (known.has(attachment.path)) continue
        known.add(attachment.path)
        items.value.push({ ...attachment, id: nextAttachmentId() })
      }
      return result.rejected ?? []
    } finally {
      picking.value = false
    }
  }

  function remove(id: string): void {
    items.value = items.value.filter((item) => item.id !== id)
  }

  function clear(): void {
    items.value = []
  }

  return { items, picking, pick, remove, clear }
}
