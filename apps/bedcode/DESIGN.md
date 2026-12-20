# BedCode NSH 设计说明（M6 分片迁移）

> 状态：**切片 1–7 已交付**（外壳 / 配对与设置 / Agent 管理 / 项目与文件 / 终端核心 / 任务队列 / 主面内终端窗口）。
> 规范真源：`.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md`；
> 计划：`docs/plans/2026-12-19-nsh-apps-migration.md` 4.6 节。

## 1. 设计系统

- 语义 token 全部来自 `desktop/theme.json` / `mobile/theme.json`（与仓内其他 NSH
  应用同一套暖色语义基座）。页面只消费 `bg-background` / `text-foreground` /
  `border-border` / `bg-card` 等语义类，不写裸色值。
- 组件只组合 `nsh/base` 与应用自有 `shared/ui.tsx`（Button / IconButton / Card /
  SectionHeader / TextField / SelectField / NumberField / Segmented / Switch /
  Modal / ConfirmDialog / Tabs / StatusDot / ProgressBar / Notice / EmptyState）。
- 工作台布局：桌面 = 可折叠侧边栏（六项导航）+ 内容区；移动 = 内容区 + 底部四项导航。
  导航项与路由集中在 `shared/AppShell.tsx` / `shared/types.ts`，双端同构。

## 2. 动效清单

| 位置 | 动效 | 说明 |
| --- | --- | --- |
| 按钮 / 开关 / 输入 | 颜色与位移 150ms ease-out | 只动颜色、透明度、`transform`；`motion-reduce:transition-none` 关闭 |
| 导航选中态 | 底色 / 文字色切换 150ms | 不做位移动画，避免整块工作区抖动 |
| 设置页 / 配对页内容 | 无整页过渡 | 工作台高频切页，按旧应用口径压成瞬时，防止闪屏 |
| Toast | 静态浮层 + 自动消失 | 不引入入场动画，减少合成层 |

reduced-motion：所有 transition 均带 `motion-reduce:transition-none`；没有依赖
动画传递状态语义的交互。

## 3. 验证记录（2026-12-20，切片 1–7）

| 项 | 结果 |
| --- | --- |
| 桌面 `nsh check` | 通过 |
| 桌面 `nsh test tests/index.test.ts` | **47 passed**（外壳 / Agent / 项目 / 终端 / 任务） |
| 桌面 `pnpm run build` | 通过（`bundle.js` / `plugin.json` / `icon.svg` / `bedcode_plugin_terminal_session.wasm` / `wasmHash`） |
| 桌面 `cargo test --offline` | **1468 passed / 1 ignored** |
| 移动 `nsh check` | 通过 |
| 移动 `nsh test tests/index.test.ts` | **47 passed** |
| 移动 `pnpm run build` | 通过（同一 `rustLibrary`，独立 wasm 摘要） |
| 移动 `cargo test --offline` | **81 passed** |

切片 3 的 Agent 域测试覆盖：清单解析（合法 / 缺字段 / 空 / 重复）、失败归因、统计汇总、
概览探测与重试、安装命令参数（`cli` / `mirror`）、Skills 编辑装载与保存、供应商应用目标、
统计时间窗切换、会话日志详情。

切片 4 的项目域测试覆盖：项目卡片与打开工作台、新建项目参数、文件树展开、Markdown 预览、
代码查看器、Git 提交列表、运行启动与停止。

切片 5–7 的终端与任务测试覆盖：UTF-8 跨分片解码（中文 / emoji / 逐字节）、轮询节奏、
`session.output.pull` 参数、`session.close`、任务队列自动选中 / 添加 / 自动模式、
历史与定时任务分区。

## 4. 切片边界与待补验

- 切片 1（应用外壳与基础面）：完成。旧 Vue 源码暂留作后续切片的迁移输入，
  收口阶段统一删除；`package.json` 已切到 NSH 构建链。
- 切片 2（设备配对 / 连接历史 / 设置 / 服务器诊断）：配对码生成 / 状态 / 取消、
  已配对设备在线/离线、连接历史分组与清空、网络信息、链路加密、版本更新完成。
  **QR 二维码展示与扫码尚未接入**（桌面二维码矩阵 + Canvas / 移动扫码 H4 降级），
  登记为待补项。
- 切片 3（Agent 管理）：完成概览 / 安装与更新 / Skills / 供应商 / 使用统计 / 会话日志六个分区，
  以及配置一键备份 / 还原与启动会话、恢复会话弹窗。`plugin.json` 双端已补 `plugin:bedcode:*`
  事件白名单（探测 / 安装 / Node 引导 / Skills / 供应商 / 统计全量状态回流）；安装输出与
  终端输出轮询沿用后端正确性真源。用量趋势使用 NSH `Plot`，会话详情使用 `TextView`。
- 切片 4（项目 / 运行 / 文件）：项目列表与新建 / 重命名 / 移除、工作台运行控制（启动 / 停止）、
  文件树懒加载、只读 `Editor` 代码查看（按文件名识别语言）、Markdown `TextView` 预览、Git 提交列表。
  文件内容由后端做 2 MB / 二进制校验；超大文件显性提示，不伪造空内容。
- 切片 5（终端核心）：NSH `Terminal` 承接 xterm；`session.output.pull` 轮询（快档 50ms /
  空闲 250ms、单 tick 4×16 KiB）、ack 背压（64 KiB / 250ms）、`truncated` 清屏重锚、
  UTF-8 边界解码、resize 120ms 防抖（`needsConfirmation` 时显式二次确认）、
  `session:output-available` 事件仅作加速。scrollback 显式 10000。主题 / 字间距 /
  web-links 按平台组件能力显式收敛（设置面板不提供无效选项）。
- 切片 6（任务队列 / 定时任务 / 历史）：队列按运行维度管理（添加 / 编辑 / 上移下移 /
  移除 / 清空 / 自动执行 / 自动应答）、任务历史、定时任务（创建 / 删除 / 重置）。
  系统通知未接入宿主，界面显式说明不伪造提醒；语音输入在本迁移切片显式不可用。
- 切片 7（独立终端窗口）：独立窗口依赖平台多窗口契约（A2）仍未就绪；终端以主面内
  页面提供，项目工作台的「打开窗口」进入主面终端页，未伪造独立窗口。
- 切片 8（移动端同构）：共享页面（外壳 / 设置 / 配对 / Agent / 项目与文件 / 终端 /
  任务）双端同构，移动端 `nsh check` / `nsh test` / `pnpm run build` 通过；Android
  真机验收受 H7 阻塞，不能以无头结果冒充真机通过。
- **待补项**：配对 QR 二维码展示（纯矩阵 + Canvas）与移动扫码 H4 降级提示；真实宿主
  H-01 / H-02 / H-05 目验；任务完成系统通知；语音输入 `audio:capture` 接入。
- 真实宿主窗口截图与明暗 / reduced-motion 目验未执行（本机无 NSH 播放器窗口
  可用时按无头验证记录）；H-01 / H-02 / H-05 待收口补验。