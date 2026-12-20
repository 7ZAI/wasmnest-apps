/**
 * BedCode 共享类型（切片 1：应用外壳与基础面）
 *
 * 页面路由与应用级状态是双端一致的业务事实，集中在本文件；后续切片的域模型
 * 按域拆到 `shared/<domain>/types.ts`，不堆进本文件。
 */

/** 侧边栏 / 深链路由（应用内存路由，宿主只记 lastRoute） */
export type AppRoute =
  | "/agents"
  | "/projects"
  | "/orchestrations"
  | "/tasks"
  | "/pairing"
  | "/history"
  | "/settings"
  | "/server";

/** 侧边栏菜单项（桌面六项 + 移动四项的共享定义） */
export interface MenuItem {
  id: string;
  path: AppRoute;
  labelKey: string;
  /** SVG path（24x24，Heroicons outline 风格） */
  icon: string;
  /** 排序值，升序即视觉顺序 */
  order: number;
}

/** 应用调色板（旧前端 `APP_PALETTES`；主题只作用于应用根容器） */
export const APP_PALETTES = ["warm", "cool", "forest", "ocean", "sunset", "violet"] as const;
export type AppPalette = (typeof APP_PALETTES)[number];
export const DEFAULT_PALETTE: AppPalette = "warm";

export function isAppPalette(value: unknown): value is AppPalette {
  return typeof value === "string" && (APP_PALETTES as readonly string[]).includes(value);
}

/** 服务状态（宿主 `get_server_status` 投影） */
export type ServerStatus = "stopped" | "starting" | "running";

export interface ServerStatusInfo {
  status: ServerStatus;
  port: number;
  local_ips: string[];
  uptime_secs: number | null;
}

/** Toast（应用自绘，替代 vue-sonner） */
export interface ToastState {
  id: number;
  message: string;
  tone: "info" | "success" | "error";
}

/** 应用内二级页返回处理器（后注册者优先，与旧 `backRequest.ts` 同语义） */
export type BackHandler = () => boolean;

/** 判断是否为移动平台（布局与触控目标差异） */
export function isMobilePlatform(platform: string): boolean {
  const p = platform.toLowerCase();
  return p === "android" || p === "ios" || p === "harmonyos" || p === "iphone" || p === "ipad";
}

/** 移动端一级页签 */
export type MobileTab = "connection" | "projects" | "tasks" | "settings";

export const MOBILE_TABS: readonly { id: MobileTab; labelKey: string; order: number }[] = [
  { id: "connection", labelKey: "app.nav.connection", order: 0 },
  { id: "projects", labelKey: "app.nav.projects", order: 100 },
  { id: "tasks", labelKey: "app.nav.tasks", order: 200 },
  { id: "settings", labelKey: "app.nav.settings", order: 300 },
];

export const DEFAULT_MOBILE_TAB: MobileTab = "connection";