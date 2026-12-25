/**
 * BedCode 应用外壳（桌面侧边栏工作台 / 移动底部导航 + 页签容器）
 *
 * 切片 1 提供：六项导航（移动四项）、路由分发、返回键、主题 / i18n 跟随、
 * Toast、服务状态与设置基础面。业务页面由后续切片替换占位组件。
 */
import { cleanup, safeArea, Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "./store";
import type { MenuItem } from "./types";
import {
  Button,
  Card,
  ConfirmDialog,
  IconButton,
  RefreshGlyph,
  SettingsGlyph,
  SidebarGlyph,
  StatusDot,
  TextField,
} from "./ui";
import { SettingsPage } from "./pages/SettingsPage";
import { ServerPage } from "./pages/ServerPage";
import { PairingPage } from "./pages/PairingPage";
import { ConnectionHistoryPage } from "./pages/ConnectionHistoryPage";
import { MobileConnectionPage } from "./pages/MobileConnectionPage";
import { AgentsPage } from "./agents/AgentsPage";
import { SkillPreviewPage } from "./agents/SkillPreviewPage";
import { SkillEditorPage } from "./agents/SkillEditorPage";
import { SessionLogDetailPage } from "./agents/SessionLogDetailPage";
import { ProjectsPage } from "./projects/ProjectsPage";
import { ProjectWorkbenchPage } from "./projects/ProjectWorkbenchPage";
import { TerminalPage } from "./terminal/TerminalPage";
import { TasksPage } from "./tasks/TasksPage";
import { MobileTasksPage } from "./mobile/tasks/MobileTasksPage";
import { OrchestrationsPage } from "./orchestration/OrchestrationsPage";
import { OrchestrationDetailPage } from "./orchestration/OrchestrationDetailPage";

const AGENTS_ICON =
  "M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12H3m18 0h-1.5m-15 3.75H3m18 0h-1.5M8.25 19.5V21M12 3v1.5m0 15V21m3.75-18v1.5m0 15V21m-9-1.5h10.5a2.25 2.25 0 002.25-2.25V6.75a2.25 2.25 0 00-2.25-2.25H6.75A2.25 2.25 0 004.5 6.75v10.5a2.25 2.25 0 002.25 2.25zm.75-12h9v9h-9v-9z";
const PROJECTS_ICON =
  "M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.688-6.75l-.75-1.5a2.25 2.25 0 00-2.013-1.25H6.75A2.25 2.25 0 004.5 5.25v4.5m17.25 3v6.75a2.25 2.25 0 01-2.25 2.25H4.5a2.25 2.25 0 01-2.25-2.25v-6.75";
const ORCHESTRATIONS_ICON =
  "M7.217 10.907a2.25 2.25 0 1 0 0 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186 9.566-5.314m-9.566 7.5 9.566 5.314m0 0a2.25 2.25 0 1 0 3.935 2.186 2.25 2.25 0 0 0-3.935-2.186Zm0-12.814a2.25 2.25 0 1 0 3.933-2.185 2.25 2.25 0 0 0-3.933 2.185Z";
const TASKS_ICON =
  "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01";
const PAIRING_ICON =
  "M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z";
const SETTINGS_ICON =
  "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z";
const CONNECTION_ICON =
  "M5 17h14a2 2 0 002-2V9a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2z M12 17v4 M8.5 21h7 M9 2h6v4H9z";

export const DESKTOP_MENU: readonly MenuItem[] = [
  { id: "agents", path: "/agents", labelKey: "hub.sidebar.title", icon: AGENTS_ICON, order: 100 },
  { id: "projects", path: "/projects", labelKey: "project.sidebar.title", icon: PROJECTS_ICON, order: 190 },
  {
    id: "orchestrations",
    path: "/orchestrations",
    labelKey: "orchestration.sidebar.title",
    icon: ORCHESTRATIONS_ICON,
    order: 207,
  },
  { id: "tasks", path: "/tasks", labelKey: "task.historyTitle", icon: TASKS_ICON, order: 210 },
  { id: "pairing", path: "/pairing", labelKey: "pairing.sidebar.title", icon: PAIRING_ICON, order: 9000 },
  { id: "settings", path: "/settings", labelKey: "sidebar.settings", icon: SETTINGS_ICON, order: 9999 },
];

const MOBILE_NAV: readonly { id: string; labelKey: string; icon: string }[] = [
  { id: "connection", labelKey: "app.nav.connection", icon: CONNECTION_ICON },
  { id: "projects", labelKey: "app.nav.projects", icon: PROJECTS_ICON },
  { id: "tasks", labelKey: "app.nav.tasks", icon: TASKS_ICON },
  { id: "settings", labelKey: "app.nav.settings", icon: SETTINGS_ICON },
];

function NavGlyph(props: { path: string; class?: string; testID?: string }) {
  return (
    <View testID={props.testID} class={`h-5 w-5 shrink-0 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <SvgPath d={props.path} />
    </View>
  );
}

/** NSH 无内置 svg：以 View 组合的极简几何图形表达各菜单语义（不依赖字体/图标库）。 */
function SvgPath(props: { d: string }) {
  const kind = props.d;
  if (kind === AGENTS_ICON) {
    return (
      <View class="h-4 w-4 items-center justify-center rounded-sm border border-muted-foreground">
        <View class="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
      </View>
    );
  }
  if (kind === PROJECTS_ICON) {
    return <View class="h-3.5 w-4 rounded-sm border border-muted-foreground" />;
  }
  if (kind === ORCHESTRATIONS_ICON) {
    return (
      <View class="shrink-0 flex-row items-center">
        <View class="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
        <View class="h-0.5 w-2 bg-muted-foreground" />
        <View class="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
      </View>
    );
  }
  if (kind === TASKS_ICON) {
    return (
      <View class="h-4 w-3.5 items-center justify-center rounded-sm border border-muted-foreground">
        <View class="h-0.5 w-2 bg-muted-foreground" />
      </View>
    );
  }
  if (kind === PAIRING_ICON) {
    return <View class="h-4 w-2.5 rounded-sm border border-muted-foreground" />;
  }
  if (kind === CONNECTION_ICON) {
    return (
      <View class="items-center gap-0.5">
        <View class="h-2 w-4 rounded-sm border border-muted-foreground" />
        <View class="h-1 w-0.5 bg-muted-foreground" />
      </View>
    );
  }
  if (kind === SETTINGS_ICON) {
    return <SettingsGlyph />;
  }
  return (
    <View class="h-4 w-4 items-center justify-center rounded-full border border-muted-foreground">
      <View class="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

function Sidebar(props: { store: BedcodeStore; collapsed: boolean; onToggle: () => void }) {
  const store = props.store;
  const items = () => [...DESKTOP_MENU].sort((a, b) => a.order - b.order);
  const isActive = (path: string) =>
    store.route().path === path || store.route().path.startsWith(`${path}/`);
  return (
    <View
      testID="bedcode-sidebar"
      class={`flex-col border-r border-border bg-secondary ${props.collapsed ? "w-14" : "w-56"}`}
    >
      <Scroll class={`flex-1 ${props.collapsed ? "px-2" : "px-3"} py-4`}>
        <View class="gap-1">
          <View
            class={`flex-row items-center gap-1 ${
              props.collapsed ? "justify-center" : "justify-between px-3.5 mb-2"
            }`}
          >
            <If when={!props.collapsed}>
              <Text class="text-xs font-normal text-muted-foreground">
                {store.t("sidebar.navigation")}
              </Text>
            </If>
            <IconButton
              size="sm"
              accessibilityLabel={
                props.collapsed ? store.t("sidebar.expand") : store.t("sidebar.collapse")
              }
              tooltip={
                props.collapsed ? store.t("sidebar.expand") : store.t("sidebar.collapse")
              }
              testID="sidebar-toggle"
              onPress={props.onToggle}
            >
              <SidebarGlyph />
            </IconButton>
          </View>
          <Each of={items()} key={(item) => item.id}>
            {(item) => (
              <Button
                variant="ghost"
                size="md"
                compact={props.collapsed}
                justify={props.collapsed ? "center" : "start"}
                testID={`nav-${item().id}`}
                accessibilityLabel={store.t(item().labelKey)}
                tooltip={props.collapsed ? store.t(item().labelKey) : undefined}
                selected={isActive(item().path)}
                onPress={() => store.navigate(item().path)}
                class={props.collapsed ? "w-full gap-0" : "w-full gap-2.5"}
              >
                <NavGlyph testID={`nav-glyph-${item().id}`} path={item().icon} />
                <If when={!props.collapsed}>
                  <Text class="text-sm font-medium">{store.t(item().labelKey)}</Text>
                </If>
              </Button>
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}

function MobileNav(props: { store: BedcodeStore; active: string; onSelect: (id: string) => void }) {
  const store = props.store;
  return (
    <View
      testID="bedcode-mobile-nav"
      class="flex-row shrink-0 border-t border-border bg-card px-1 pt-1"
      style={{ paddingBottom: Math.max(safeArea().bottom, 4) }}
    >
      <Each of={MOBILE_NAV} key={(tab) => tab.id}>
        {(tab) => (
          <Button
            variant="ghost"
            size="sm"
            testID={`mobile-nav-${tab().id}`}
            accessibilityLabel={store.t(tab().labelKey)}
            selected={props.active === tab().id}
            onPress={() => props.onSelect(tab().id)}
            class="flex-1 flex-col items-center gap-1 py-2 min-h-11"
          >
            <NavGlyph path={tab().icon} />
            <Text class="text-xs">{store.t(tab().labelKey)}</Text>
          </Button>
        )}
      </Each>
    </View>
  );
}

function ToastView(props: { store: BedcodeStore }) {
  const store = props.store;
  const toneClass = () => {
    const tone = store.toast()?.tone;
    if (tone === "success") return "border-success/40 bg-success-light text-success-ink";
    if (tone === "error") return "border-destructive/40 bg-danger-light text-danger-ink";
    return "border-border bg-card text-foreground";
  };
  return (
    <If when={store.toast() !== null}>
      <View
        testID="app-toast"
        role="alert"
        class={`absolute bottom-4 left-1/2 -translate-x-1/2 rounded-(--radius) border px-3 py-2 shadow-lg ${toneClass()}`}
      >
        <Text class="text-xs leading-5">{store.toast()?.message ?? ""}</Text>
      </View>
    </If>
  );
}

/** 路由页面渲染（切片 1：设置 / 诊断 / 占位） */
function RouteView(props: { store: BedcodeStore }) {
  const store = props.store;
  const route = () => store.route();
  return (
    <View testID="bedcode-route" class="min-h-0 flex-1 flex-col overflow-hidden">
      <If when={route().name === "settings"}>
        <SettingsPage store={store} />
      </If>
      <If when={route().name === "server"}>
        <If when={store.isMobile}>
          <MobileUnavailablePage store={store} titleKey="server.title" />
        </If>
        <If when={!store.isMobile}>
          <ServerPage store={store} />
        </If>
      </If>
      <If when={route().name === "agents"}>
        <If when={store.isMobile}>
          <MobileUnavailablePage store={store} titleKey="hub.sidebar.title" />
        </If>
        <If when={!store.isMobile}>
          <AgentsPage store={store} />
        </If>
      </If>
      <If when={route().name === "skill-preview" || route().name === "skill-editor"}>
        <If when={store.isMobile}>
          <MobileUnavailablePage store={store} titleKey="hub.sidebar.title" />
        </If>
        <If when={!store.isMobile}>
          <If when={route().name === "skill-preview"}>
            <SkillPreviewPage store={store} skillDir={route().params.id ?? ""} />
          </If>
          <If when={route().name === "skill-editor"}>
            <SkillEditorPage store={store} skillDir={route().params.id ?? ""} />
          </If>
        </If>
      </If>
      <If when={route().name === "session-log-detail"}>
        <If when={store.isMobile}>
          <MobileUnavailablePage store={store} titleKey="hub.sidebar.title" />
        </If>
        <If when={!store.isMobile}>
          <SessionLogDetailPage store={store} sessionId={route().params.id ?? ""} />
        </If>
      </If>
      <If when={route().name === "projects"}>
        <ProjectsPage store={store} />
      </If>
      <If when={route().name === "project-workbench"}>
        <ProjectWorkbenchPage store={store} projectId={route().params.id ?? ""} />
      </If>
      <If when={route().name === "orchestrations"}>
        <If when={store.isMobile}>
          <MobileUnavailablePage store={store} titleKey="orchestration.sidebar.title" />
        </If>
        <If when={!store.isMobile}>
          <OrchestrationsPage store={store} />
        </If>
      </If>
      <If when={route().name === "orchestration-detail"}>
        <OrchestrationDetailPage store={store} orchestrationId={route().params.id ?? ""} />
      </If>
      <If when={route().name === "tasks"}>
        <If when={store.isMobile}>
          <MobileTasksPage store={store} />
        </If>
        <If when={!store.isMobile}>
          <TasksPage store={store} />
        </If>
      </If>
      <If when={route().name === "pairing"}>
        <If when={store.isMobile}>
          <MobileConnectionPage store={store} />
        </If>
        <If when={!store.isMobile}>
          <PairingPage store={store} />
        </If>
      </If>
      <If when={route().name === "history"}>
        <ConnectionHistoryPage store={store} />
      </If>
      <If when={route().name === "terminal-window"}>
        <TerminalPage store={store} sessionId={route().params.id ?? ""} />
      </If>
      <If when={route().name === "not-found"}>
        <View class="flex-1 items-center justify-center gap-2 p-6">
          <Text class="text-base font-semibold text-foreground">{store.t("notFound.title")}</Text>
          <Text class="text-sm text-muted-foreground">{store.t("notFound.body")}</Text>
          <Button variant="primary" onPress={() => store.navigate("/agents")}>
            {store.t("notFound.back")}
          </Button>
        </View>
      </If>
    </View>
  );
}


/** 桌面主壳：侧栏 + 内容；移动主壳：内容 + 底部导航 */
function mobileTabForRoute(route: { name: string }): string {
  if (route.name === "pairing" || route.name === "history") return "connection";
  if (
    route.name === "projects" ||
    route.name === "project-workbench" ||
    route.name === "terminal-window"
  ) {
    return "projects";
  }
  if (route.name === "tasks") return "tasks";
  return "settings";
}

/** 移动端不提供的业务面：显性说明，不渲染一个只会报命令错误的空页。 */
function MobileUnavailablePage(props: { store: BedcodeStore; titleKey: string }) {
  const store = props.store;
  return (
    <View testID="bedcode-mobile-unavailable" class="flex-1 items-center justify-center gap-2 p-6">
      <Text class="text-base font-semibold text-foreground">{store.t(props.titleKey)}</Text>
      <Text class="text-sm text-muted-foreground">{store.t("app.mobileFeatureUnavailable")}</Text>
    </View>
  );
}

export function AppShell(props: { store: BedcodeStore }) {
  const store = props.store;
  const collapsed = signal(false);
  const mobileConnected = signal(false);

  const isTerminalRoute = () => store.route().name === "terminal-window";
  const showMobileTopBar = () => {
    const name = store.route().name;
    return store.isMobile && (name === "tasks" || name === "settings");
  };
  const mobileTopTitle = () =>
    store.route().name === "tasks" ? store.t("app.nav.tasks") : store.t("app.title");

  async function refreshMobileTunnel(): Promise<void> {
    if (!store.isMobile) return;
    try {
      const status = await store.commands.invoke<{ started?: boolean }>("bedcode.tunnel-status", {});
      mobileConnected.set(status?.started === true);
    } catch (e) {
      mobileConnected.set(false);
      console.warn("[BedCode] mobile tunnel status unavailable", e);
    }
  }
  if (store.isMobile) {
    queueMicrotask(() => void refreshMobileTunnel());
    const offTunnel = store.commands.on("bedcode-tunnel-event", () => void refreshMobileTunnel());
    cleanup(offTunnel);
  }

  const unregisterBack = store.registerBack(() => {
    const current = store.route();
    if (current.name === "skill-preview" || current.name === "skill-editor") {
      store.navigate("/agents/skills");
      return true;
    }
    if (current.name === "session-log-detail") {
      store.navigate("/agents/logs");
      return true;
    }
    if (current.name === "project-workbench") {
      store.navigate("/projects");
      return true;
    }
    if (current.name === "orchestration-detail") {
      store.navigate("/orchestrations");
      return true;
    }
    if (current.name === "terminal-window") {
      store.navigate("/projects");
      return true;
    }
    return false;
  });
  cleanup(unregisterBack);

  const mobileTab = () => mobileTabForRoute(store.route());

  const onMobileSelect = (id: string) => {
    if (id === "connection") store.navigate("/pairing");
    else if (id === "projects") store.navigate("/projects");
    else if (id === "tasks") store.navigate("/tasks");
    else store.navigate("/settings");
  };

  return (
    <View
      testID="bedcode-root"
      class="relative flex-1 flex-col overflow-hidden bg-background text-foreground"
    >
      <If when={!store.isMobile}>
        <View class="min-h-0 flex-1 flex-row overflow-hidden">
          <Sidebar
            store={store}
            collapsed={collapsed()}
            onToggle={() => collapsed.set(!collapsed())}
          />
          <Scroll class="min-w-0 flex-1 bg-background">
            <RouteView store={store} />
          </Scroll>
        </View>
      </If>

      <If when={store.isMobile}>
        <View
          class="min-h-0 flex-1 flex-col overflow-hidden"
          style={{ paddingTop: isTerminalRoute() ? 0 : safeArea().top }}
        >
          <If when={showMobileTopBar()}>
            <View testID="bedcode-mobile-topbar" class="flex-row items-center gap-2 px-4 pb-2 pt-1 shrink-0">
              <View class="min-w-0 flex-1 flex-row items-center gap-1.5">
                <Text role="header" class="text-base font-semibold text-foreground">
                  {mobileTopTitle()}
                </Text>
                <StatusDot tone={mobileConnected() ? "ok" : "idle"} />
                <Text class="text-xs text-muted-foreground" testID="mobile-topbar-status">
                  {mobileConnected()
                    ? store.t("app.status.connected")
                    : store.t("app.status.disconnected")}
                </Text>
              </View>
              <IconButton
                size="md"
                testID="mobile-topbar-refresh"
                accessibilityLabel={store.t("app.refresh")}
                onPress={() => void refreshMobileTunnel()}
              >
                <RefreshGlyph />
              </IconButton>
            </View>
          </If>
          <If when={isTerminalRoute()}>
            <TerminalPage store={store} sessionId={store.route().params.id ?? ""} />
          </If>
          <If when={!isTerminalRoute()}>
            <Scroll class="min-w-0 flex-1">
              <RouteView store={store} />
            </Scroll>
          </If>
          <MobileNav store={store} active={mobileTab()} onSelect={onMobileSelect} />
        </View>
      </If>

      <ToastView store={store} />
    </View>
  );
}

export { ConfirmDialog, TextField, Card };