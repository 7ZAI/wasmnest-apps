# 平台提供通用「应用窗口」机制，应用不自持 Tauri 窗口

**状态**：accepted（2026-12-17）

## 背景与问题

烂笔头便签需要 OS 级独立悬浮窗（ADR 0016），未来 Nest AI 也要用同类独立窗口。
现状只有 bedcode 终端窗的做法：每个应用自己加一条宿主 `bareWindow` 路由，应用包自己
`@tauri-apps/api/webviewWindow` 开窗、自己管生命周期。这条路径无法复用，也绕不开
「窗口恢复 / 位置尺寸持久化 / 权限门禁 / capability 窗口清单」等平台职责。

## 决定

平台新增通用「应用窗口」机制（桌面端）：

1. **声明式**：manifest 新增 `contributes.windows`，每项声明窗口类型：
   `id` / `title` / `width` / `height` / `minWidth?` / `minHeight?` / `resizable?` /
   `decorations?` / `alwaysOnTop?` / `restorable?`。声明受新权限词 `ui:appWindow` 门控。
2. **宿主桥**：宿主向 `mountApp` 注入 `env.windows`（`open(id)` / `close(id)` /
   `setAlwaysOnTop(id, on)` / 查询）；`appId` 由宿主绑定，只接受声明过的 window id。
   应用不直接调用 Tauri 窗口 API。
3. **通用裸窗路由**：宿主只加一条 `/app-window/:appId/:windowId`（`meta.bareWindow`），
   窗口里挂该应用整包、经 `initialRoute` 把 windowId 交给应用，由应用决定渲染什么。
   capability 的 `windows` 清单加入对应 label 通配（如 `app-window-*`）；窗口 label 由宿主生成。
4. **宿主级窗口注册表**：宿主持久化打开过的窗口（appId、windowId、位置 / 尺寸 / 置顶态）；
   boot 时对「应用仍启用、已安装、权限仍在」的窗口先激活应用再开窗（不抢焦点）；停用 / 卸载
   删记录；恢复失败只留日志、不阻塞启动、记录保留待下次重试；关窗（用户关 / 应用 `close`）
   从记录移除。
5. **一期单例**：按 `(appId, windowId)` 唯一，重复 `open` = 聚焦已有窗口；多实例
   （`instanceKey`）以后再加。

## 理由

- 烂笔头与 Nest AI 共用一套声明 / 开窗 / 恢复 / 持久化能力，避免每个应用复制 bedcode 的
  私有做法；窗口生命周期与恢复本就属于宿主职责。
- 声明式 + 宿主桥把 appId 与窗口 id 的信任边界收在宿主侧（只认声明过的 id），比应用直接持
  Tauri 窗口 API 更可控。
- 一条通用路由 + 宿主生成的窗口 label，免去每应用改宿主路由表与 capability 清单。

## 后果

- 平台仓要新增 manifest 字段、权限词 `ui:appWindow`、宿主桥、通用路由、窗口注册表与恢复、
  capability 窗口清单与相应测试；`wasmnest-lib` SDK 的 manifest 类型同步。
- 旧 bedcode 终端窗暂保留现状（私有 bareWindow 路由 + 自开窗），后续可迁到该机制。
- 应用侧双窗同步（主应用 + 悬浮窗）走 Tauri 事件广播 + 重读，last-write-wins。
