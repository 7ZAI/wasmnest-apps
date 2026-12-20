/**
 * 已接入认证中心的应用清单（声明式登记）
 *
 * 清单登记消费方的互调调用关系：BedCode 设备中心使用设备中心 / 可信设备 /
 * 连接记录 / 密钥轮换；File Transfer 使用首连确认 / 信任列表。
 *
 * 页面不能只靠宿主清单反查消费方：`plugin_list_loaded` 只回插件元数据与运行态，
 * 不带各插件声明的 api 面。新增 / 移除消费方时必须同步这里，否则会漏展示或
 * 展示已退出的接入方。
 */
import type { AuthCenterConsumer, HostPluginInfo } from "./types";

export const AUTH_CENTER_CONSUMERS: readonly AuthCenterConsumer[] = [
  {
    id: "com.wasmnest.bedcode",
    name: "BedCode",
    surfaces: ["device-center", "trust", "history", "keys"],
  },
  {
    id: "com.wasmnest.file-transfer",
    name: "File Transfer",
    surfaces: ["consent", "trust"],
  },
];

/** 运行态（宿主 PluginState + 本页的「未安装 / 读不到」） */
export type ConsumerPresence =
  | "activated"
  | "loaded"
  | "activating"
  | "degraded"
  | "needsApproval"
  | "error"
  | "deactivated"
  | "missing"
  | "unknown";

const KNOWN_STATES: readonly ConsumerPresence[] = [
  "activated",
  "loaded",
  "activating",
  "degraded",
  "needsApproval",
  "error",
  "deactivated",
];

/** NSH 宿主 `PluginState` wire 值 → 本页展示态（旧值原样保留） */
function mapHostState(raw: string): ConsumerPresence {
  switch (raw) {
    case "active":
      return "activated";
    case "enabled":
      return "loaded";
    case "disabled":
      return "deactivated";
    case "needs_approval":
      return "needsApproval";
    default:
      return KNOWN_STATES.includes(raw as ConsumerPresence)
        ? (raw as ConsumerPresence)
        : "unknown";
  }
}

/**
 * 宿主条目 → 展示态
 *
 * `missing`（清单在、该应用不在 = 未安装）与 `unknown`（清单本身读不到 / 状态值
 * 不可判读）必须分开：前者是「这台机器没有这个应用」，后者是「查不到」。
 */
export function consumerPresence(info: HostPluginInfo | undefined): ConsumerPresence {
  if (!info) return "missing";
  const raw = typeof info.state === "string" ? info.state : info.state?.state;
  return typeof raw === "string" && raw !== "" ? mapHostState(raw) : "unknown";
}

/** 降级 / 激活失败条目的原因（其余状态没有可展示原因） */
export function consumerStateError(info: HostPluginInfo | undefined): string | null {
  if (!info || typeof info.state === "string") return null;
  const presence = consumerPresence(info);
  if (presence !== "degraded" && presence !== "error") return null;
  return info.state?.error || null;
}
