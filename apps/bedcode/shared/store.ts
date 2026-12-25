/**
 * BedCode 共享根 store（桌面 / 移动共用）
 *
 * 只承载「应用外壳与基础面」需要的能力：路由、locale / 主题跟随、服务状态、
 * 调色板、链路加密、更新检查、toast 与返回键分发。各业务域（配对 / Agent /
 * 项目 / 终端 / 任务）在 `shared/<domain>/` 里自持状态，根 store 不膨胀。
 *
 * 所有宿主访问经 `HostBridge`：命令走 `appInvoke`，设置走 `app.storage.*`，
 * 事件走 `onPluginEvent`，导航回报走 `reportRoute`。
 */
import { computed, setTheme, signal, type Accessor, type Signal } from "nsh";
import {
  createHostBridge,
  type AppUpdateCheck,
  type HostBridge,
  type LinkCryptoMode,
  type LinkCryptoPolicy,
} from "../../../shared/nsh-sdk/index";
import { createTranslator, normalizeLocale, translate, type BedcodeLocale, type Translate } from "./i18n";
import { createPairingStore, type PairingStore } from "./pairing/store";
import { createCommandAdapter, type CommandAdapter } from "./platform/commands";
import { createAgentsStore, type AgentsStore } from "./agents/store";
import { createProjectsStore, type ProjectsStore } from "./projects/store";
import { createTasksStore, type TasksStore } from "./tasks/store";
import { paletteTheme } from "./theme/palettes";
import {
  DEFAULT_PALETTE,
  isMobilePlatform,
  isAppPalette,
  type AppPalette,
  type AppRoute,
  type BackHandler,
  type ServerStatus,
  type ToastState,
} from "./types";

/** 路由表：静态页 + 两类动态段 */
export type RouteName =
  | "agents"
  | "skill-preview"
  | "skill-editor"
  | "session-log-detail"
  | "projects"
  | "project-workbench"
  | "orchestrations"
  | "orchestration-detail"
  | "tasks"
  | "pairing"
  | "history"
  | "settings"
  | "server"
  | "terminal-window"
  | "not-found";

export interface RouteState {
  name: RouteName;
  path: string;
  params: Record<string, string>;
}

const STATIC_ROUTES: Record<string, RouteName> = {
  "/agents": "agents",
  "/agents/skills": "agents",
  "/agents/logs": "agents",
  "/projects": "projects",
  "/orchestrations": "orchestrations",
  "/tasks": "tasks",
  "/pairing": "pairing",
  "/history": "history",
  "/settings": "settings",
  "/server": "server",
};

/** 解析应用内路径；未匹配 → not-found（fail-visible，不白屏） */
export function parseRoute(raw: string): RouteState {
  const path = (raw || "").split("?")[0] ?? "";
  const normalized = path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (normalized === "" || normalized === "/" || normalized === "/sessions") {
    return { name: "agents", path: "/agents", params: {} };
  }
  const staticName = STATIC_ROUTES[normalized];
  if (staticName) return { name: staticName, path: normalized, params: {} };
  const skillMatch = /^\/agents\/skills\/(preview|edit)\/([^/]+)$/.exec(normalized);
  if (skillMatch) {
    return {
      name: skillMatch[1] === "edit" ? "skill-editor" : "skill-preview",
      path: normalized,
      params: { id: decodeURIComponent(skillMatch[2]!) },
    };
  }
  const logMatch = /^\/agents\/logs\/(\d+)$/.exec(normalized);
  if (logMatch) {
    return { name: "session-log-detail", path: normalized, params: { id: logMatch[1]! } };
  }
  const projectMatch = /^\/projects\/([^/]+)$/.exec(normalized);
  if (projectMatch) {
    return {
      name: "project-workbench",
      path: normalized,
      params: { id: decodeURIComponent(projectMatch[1]!) },
    };
  }
  const orchestrationMatch = /^\/orchestrations\/([^/]+)$/.exec(normalized);
  if (orchestrationMatch) {
    return {
      name: "orchestration-detail",
      path: normalized,
      params: { id: decodeURIComponent(orchestrationMatch[1]!) },
    };
  }
  const terminalMatch = /^\/terminal-window\/([^/]+)$/.exec(normalized);
  if (terminalMatch) {
    return {
      name: "terminal-window",
      path: normalized,
      params: { id: decodeURIComponent(terminalMatch[1]!) },
    };
  }
  return { name: "not-found", path: normalized, params: {} };
}

/** 更新检查状态（与旧 AppUpdateSettingsSection 同语义） */
export type UpdateStatus = "idle" | "checking" | "ok" | "available" | "error";

const TOAST_MS = 2600;
const STORAGE_PALETTE = "appearance.palette";

export interface BedcodeStore {
  bridge: HostBridge;
  /** 双端命令适配器：页面与域 store 只经它调用插件命令。 */
  commands: CommandAdapter;
  isMobile: boolean;
  locale: Signal<BedcodeLocale>;
  t: Translate;
  themeResolved: Accessor<string>;
  route: Signal<RouteState>;
  navigate(path: string): void;
  /** 注册二级页返回处理器（后注册者优先）；返回注销函数 */
  registerBack(handler: BackHandler): () => void;
  /** 请求应用内返回；true = 已消费 */
  requestBack(): boolean;
  toast: Signal<ToastState | null>;
  showToast(message: string, tone?: ToastState["tone"]): void;
  dismissToast(): void;
  /** 服务状态（侧边栏指示灯 / 诊断页共用；NSH 下由插件命令 `session.network.info` 投影，失败显性 stopped） */
  serverStatus: Signal<ServerStatus>;
  serverStatusError: Signal<string>;
  serverPort: Signal<number>;
  serverIps: Signal<string[]>;
  serverInfo: Signal<Record<string, unknown> | null>;
  refreshServerStatus(): Promise<void>;
  palette: Signal<AppPalette>;
  paletteLoaded: Signal<boolean>;
  loadPalette(): Promise<void>;
  setPalette(value: AppPalette): Promise<void>;
  linkCrypto: Signal<LinkCryptoPolicy | null>;
  linkCryptoError: Signal<string>;
  loadLinkCrypto(): Promise<void>;
  setLinkCryptoRequired(): Promise<void>;
  updateStatus: Signal<UpdateStatus>;
  updateVersion: Signal<string | null>;
  updateCurrentVersion: Signal<string | null>;
  checkForUpdate(): Promise<void>;
  /** 生命周期订阅清理入口（由 App 根注入 cleanup） */
  dispose(): void;
  setLocale(value: string): void;
  /** 设备配对域状态（配对页 / 连接历史共用同一实例） */
  pairing: PairingStore;
  /** Agent 管理域状态（探测 / 安装 / Skills / 供应商 / 统计共用同一实例） */
  agents: AgentsStore;
  /** 项目 / 运行 / 文件浏览域状态 */
  projects: ProjectsStore;
  /** 任务队列 / 定时任务 / 任务历史域状态 */
  tasks: TasksStore;
}

/** 服务状态投影：`session.network.info` 只返回网络事实，状态按「有任何监听」推导 */
function projectServerStatus(info: unknown): { status: ServerStatus; port: number; ips: string[] } {
  const rec = (info ?? {}) as Record<string, unknown>;
  const port = typeof rec.port === "number" ? rec.port : 0;
  const rawIps = Array.isArray(rec.localIps)
    ? rec.localIps
    : Array.isArray(rec.local_ips)
      ? rec.local_ips
      : Array.isArray(rec.addresses)
        ? rec.addresses
        : [];
  const ips = rawIps.filter((x): x is string => typeof x === "string");
  const explicit = rec.status;
  const status: ServerStatus =
    explicit === "running" || explicit === "starting" || explicit === "stopped"
      ? explicit
      : port > 0
        ? "running"
        : "stopped";
  return { status, port, ips };
}

export function createBedcodeStore(bridge: HostBridge = createHostBridge()): BedcodeStore {
  const isMobile = isMobilePlatform(bridge.params.platform);
  const commands = createCommandAdapter(bridge, isMobile);
  const locale = signal<BedcodeLocale>(normalizeLocale(bridge.params.locale));
  const t = createTranslator(() => locale());
  const themeResolved = signal<string>(bridge.params.theme.resolved);
  const route = signal<RouteState>(parseRoute(bridge.params.initialRoute ?? "/agents"));
  const toast = signal<ToastState | null>(null);
  const serverStatus = signal<ServerStatus>("stopped");
  const serverStatusError = signal("");
  const serverPort = signal(0);
  const serverIps = signal<string[]>([]);
  const serverInfo = signal<Record<string, unknown> | null>(null);
  const palette = signal<AppPalette>(DEFAULT_PALETTE);
  const paletteLoaded = signal(false);
  const linkCrypto = signal<LinkCryptoPolicy | null>(null);
  const linkCryptoError = signal("");
  const pairing = createPairingStore({ bridge, commands, t });
  const agents = createAgentsStore({ bridge, commands, t });
  const projects = createProjectsStore({ bridge, commands, t });
  const tasks = createTasksStore({ bridge, commands, t });
  const updateStatus = signal<UpdateStatus>("idle");
  const updateVersion = signal<string | null>(null);
  const updateCurrentVersion = signal<string | null>(null);

  const backHandlers: BackHandler[] = [];
  const disposers: Array<() => void> = [];
  let toastTimer: number | null = null;
  let toastSeq = 0;
  let disposed = false;
  let statusTimer: number | null = null;

  function showToast(message: string, tone: ToastState["tone"] = "info"): void {
    if (!message) return;
    const id = ++toastSeq;
    toast.set({ id, message, tone });
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toast()?.id === id) toast.set(null);
      toastTimer = null;
    }, TOAST_MS) as unknown as number;
  }

  function dismissToast(): void {
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = null;
    toast.set(null);
  }

  function navigate(path: string): void {
    const next = parseRoute(path);
    route.set(next);
    bridge.reportRoute(next.path);
  }

  function registerBack(handler: BackHandler): () => void {
    backHandlers.push(handler);
    return () => {
      const index = backHandlers.indexOf(handler);
      if (index >= 0) backHandlers.splice(index, 1);
    };
  }

  function requestBack(): boolean {
    for (let i = backHandlers.length - 1; i >= 0; i -= 1) {
      try {
        if (backHandlers[i]!()) return true;
      } catch {
        // 一个界面的返回失败不应让整个返回键失效
      }
    }
    return false;
  }

  async function refreshServerStatus(): Promise<void> {
    try {
      if (!commands.supports("session.network.info")) {
        serverStatus.set("stopped");
        serverPort.set(0);
        serverIps.set([]);
        serverInfo.set(null);
        serverStatusError.set(t("server.mobileNoServer"));
        return;
      }
      const info = await commands.invoke("session.network.info", {});
      const projected = projectServerStatus(info);
      serverStatus.set(projected.status);
      serverPort.set(projected.port);
      serverIps.set(projected.ips);
      serverInfo.set(
        info && typeof info === "object" ? (info as Record<string, unknown>) : null,
      );
      serverStatusError.set("");
    } catch (e) {
      serverStatus.set("stopped");
      serverPort.set(0);
      serverIps.set([]);
      serverInfo.set(null);
      serverStatusError.set(t("server.statusUnavailable"));
      console.warn("[BedCode] server status unavailable:", e);
    }
  }

  async function loadPalette(): Promise<void> {
    if (paletteLoaded()) return;
    paletteLoaded.set(true);
    try {
      const saved = await bridge.storageGet<string>(STORAGE_PALETTE);
      const next = isAppPalette(saved) ? saved : DEFAULT_PALETTE;
      setTheme(paletteTheme(next));
      palette.set(next);
    } catch (e) {
      console.warn("[BedCode] palette load failed, using default:", e);
      try {
        setTheme(null);
      } catch (themeError) {
        console.warn("[BedCode] palette theme restore failed:", themeError);
      }
    }
  }

  async function setPalette(value: AppPalette): Promise<void> {
    try {
      setTheme(paletteTheme(value));
    } catch (e) {
      console.error("[BedCode] palette theme apply failed:", e);
      throw e;
    }
    palette.set(value);
    try {
      await bridge.storageSet(STORAGE_PALETTE, value);
    } catch (e) {
      console.error("[BedCode] palette save failed:", e);
      throw e;
    }
  }

  async function loadLinkCrypto(): Promise<void> {
    try {
      linkCrypto.set(await bridge.linkCryptoGet());
      linkCryptoError.set("");
    } catch (e) {
      linkCryptoError.set(t("linkCrypto.unavailable"));
      console.warn("[BedCode] link crypto read failed:", e);
    }
  }

  async function setLinkCryptoRequired(): Promise<void> {
    try {
      const policy = await bridge.linkCryptoSet("required" as LinkCryptoMode, false);
      linkCrypto.set(policy);
      linkCryptoError.set("");
    } catch (e) {
      linkCryptoError.set(t("linkCrypto.saveFailed"));
      console.error("[BedCode] link crypto save failed:", e);
      throw e;
    }
  }

  async function checkForUpdate(): Promise<void> {
    updateStatus.set("checking");
    try {
      const result: AppUpdateCheck = await bridge.checkForUpdate();
      updateCurrentVersion.set(result.current_version);
      if (result.available) {
        updateStatus.set("available");
        updateVersion.set(result.latest_version);
      } else {
        updateStatus.set("ok");
        updateVersion.set(result.latest_version);
      }
    } catch (e) {
      updateStatus.set("error");
      console.warn("[BedCode] update check failed:", e);
    }
  }

  function setLocale(value: string): void {
    locale.set(normalizeLocale(value));
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const off of disposers.splice(0)) {
      try {
        off();
      } catch {
        // 清理失败不阻断其余清理
      }
    }
    if (toastTimer !== null) clearTimeout(toastTimer);
    if (statusTimer !== null) clearInterval(statusTimer);
    pairing.dispose();
    agents.dispose();
    projects.dispose();
    backHandlers.length = 0;
    toastTimer = null;
    statusTimer = null;
  }

  // 宿主事实跟随：locale / 主题 / 前台态 / 返回键 / 路由同步
  disposers.push(bridge.onLocaleChange((next) => setLocale(next)));
  disposers.push(
    bridge.onThemeChange((theme) => {
      themeResolved.set(theme.resolved);
    }),
  );
  disposers.push(
    bridge.onRouteChange((next) => {
      route.set(parseRoute(next));
    }),
  );
  disposers.push(
    bridge.onBackRequest((requestId) => {
      void bridge.backResult(requestId, requestBack());
    }),
  );

  // 服务状态轻量轮询（5s，与旧侧边栏一致；页面不可见不轮询由 active 控制）
  let active = true;
  disposers.push(
    bridge.onActiveChange((next) => {
      active = next;
      if (next) void refreshServerStatus();
    }),
  );
  void refreshServerStatus();
  statusTimer = setInterval(() => {
    if (active) void refreshServerStatus();
  }, 5000) as unknown as number;

  return {
    bridge,
    commands,
    isMobile,
    locale,
    t,
    pairing,
    agents,
    projects,
    tasks,
    themeResolved,
    route,
    navigate,
    registerBack,
    requestBack,
    toast,
    showToast,
    dismissToast,
    serverStatus,
    serverStatusError,
    serverPort,
    serverIps,
    serverInfo,
    refreshServerStatus,
    palette,
    paletteLoaded,
    loadPalette,
    setPalette,
    linkCrypto,
    linkCryptoError,
    loadLinkCrypto,
    setLinkCryptoRequired,
    updateStatus,
    updateVersion,
    updateCurrentVersion,
    checkForUpdate,
    dispose,
    setLocale,
  };
}

export { translate };