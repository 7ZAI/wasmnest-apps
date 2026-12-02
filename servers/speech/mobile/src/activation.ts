/**
 * 激活期状态
 *
 * `activate` 在注册运行面前初始化凭据密钥；失败原因放这里供运行面显示。
 * 单独成模块，避免运行面与入口互相 import 形成循环。
 */
import { ref } from 'vue'

/** 凭据密钥初始化失败原因（`null` = 成功或尚未尝试） */
export const cryptoInitError = ref<string | null>(null)
/** 凭据密钥是否已持久化（false = 仅本次会话有效） */
export const credentialKeyPersisted = ref(true)
