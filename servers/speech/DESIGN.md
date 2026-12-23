# Speech 设计系统（NSH 版）

`servers/speech` 双端 NSH 界面的设计与动效基线。桌面端含远端配置、分享二维码（60 秒销毁）、诊断录音（100 ms 拉取）与记录；移动端含远端配置、分享载荷粘贴导入、记录与「页内测试录音暂不支持」的显性说明。

## 设计目标

- **远端唯一通道**：界面只呈现远端供应商配置（讯飞 RTASR / OpenAI 兼容），没有本地识别或模式切换控件。
- **截图/录音凭据红线**：API Key / 讯飞 APPID+APIKey 只显示已保存占位，不回显明文；分享二维码只在用户确认风险后展示，60 秒自动隐藏，可立即关闭。
- **失败可见**：命令失败、草稿校验、导入载荷错误、采集/任务失败分类都显性呈现，不显示假的成功或空数据。
- **桌面诊断录音**：实时文本区分已定稿 / 未定稿；`setActive(false)` 暂停 100 ms 轮询，`cleanup` 时中止采集并释放定时器；任务轮询 600 ms。
- **移动端诚实缺口**：宿主无麦克风采集能力时明确提示「当前平台不支持页内测试录音」；扫码入口明确提示暂不可用，保留分享链接粘贴导入路径。

## 主题与 token

`theme.json` 复用 monitor / auth-center / net-config / vision 的暖色语义 token（浅 / 深两套）。
展示代码只用语义 token class（`bg-card`、`text-danger-ink`、`border-border` 等），不写裸色值与任意圆角。
分享二维码 Canvas 使用固定黑/白模块（QR 可扫性要求高对比度，属数据色而非主题色），静区 2 模块。

## `ui` 层（`shared/ui/`）

`Button`（primary / secondary / ghost / danger，sm / md，busy / disabled / selected）、`TextField`
（单行 / 多行 / 密码 `masked`）、`Switch`（完整 track / thumb）、`Card`、`SectionHeader`、
`FieldLabel`、`Hint`、`Tag`、`ErrorNotice`、`EmptyState`。页面只组合这些组件。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 保存 / 解析 / 导入 busy | Button `busy` / `disabled` 状态 | 即时 | 即时 |
| 供应商 / 语种 / 模式选择 | `selected` 样式切换 | 150ms ease-out | 即时 |
| 开关切换（启用、清除凭据、允许明文） | `Switch` track / thumb transition | 150ms ease-out | `motion-reduce:transition-none` |
| 分享确认框展示 | 条件渲染 | 即时 | 即时 |
| 二维码出现 / 60 秒倒计时 / 自动销毁 | Canvas 按矩阵重绘 + 1s 计时器 | 无动画（数据驱动） | 无动画 |
| 录音状态 / 实时文本更新 | 条件渲染 + 文本绑定 | 即时 | 即时 |
| 任务状态标签 / 结果出现 | 条件渲染 | 即时 | 即时 |
| 保存成功提示 | 定时器 + 条件渲染 | 4s | — |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

## UI 逐屏对齐 Tauri（2026-12-22）

本轮按 Tauri `desktop/src/views/SpeechView.vue` + `style.css`、`mobile/src/components/{SpeechSurface,ScanPanel}.vue`
逐屏重排双端界面，只改版式 / 尺寸 / 间距 / 字号 / 圆角与语义 token 绑定，不改业务命令、状态机与既有 testID。
`theme.json` 补 `radius-card`（桌面 12px / 移动 16px）与 `radius-button`（桌面 10px / 移动 12px）；`shared/ui`
新增卡片式单选 `Choice`、`MetaGrid` / `MetaItem`，`Button` 增 `lg`（44px 触控）、`Switch` / `TextField` 增 `touch`。

桌面逐屏（对照 Tauri `.speech-wrap` 单列 1180 内容列 / `.speech-card` 16/18 内边距 / `.speech-input` 38px / `.speech-btn` 34px）：

| 屏 / 区块 | 对齐结论 |
| --- | --- |
| 页头（标题 / 说明 / 远端通道徽标 / 刷新） | 已对齐：`1180px` 内容列、标题 `text-xl`、说明 `max-w-3xl` 弱化、徽标 + 刷新右对齐 |
| 远端配置（供应商 / 端点 / 模型 / 凭据 / 语种 / 就绪） | 已对齐：供应商与语种改 Tauri `.speech-choice` 卡片式单选（auto-fit 190px、选中描边 primary + primary/10 底色、radio 圆点）；端点 / 模型全宽字段；讯飞凭据分组；就绪探测徽标在卡片底部 |
| 分享二维码（风险确认 / 60s 倒计时 / 关闭） | 已对齐：确认框 warning 底 + 风险文案；二维码白底 padding 12 + meta auto-fit 栅格；`shareExpires` 倒计时与关闭按钮；60s 自动销毁（store 计时器） |
| 诊断录音 / 实时文本定稿区分 | 已对齐：开始/停止/放弃按钮 + 录音徽标；采集 `bytes · 电平%` + 电平进度条；实时文本区分已定稿（foreground）/ 未定稿（弱化）；会话状态徽标 + 任务块（状态/供应商/模型/耗时/重试） |
| 记录列表 | 已对齐：改 Tauri 表格版式（时间/供应商/模型/字节/字符/耗时 六列 + 行内错误种类），等宽数字 |
| 保存成功提示 | 已对齐：`speech-save-status` 成功态文本（success-ink，live region） |

移动逐屏（对照 Tauri `SpeechSurface.vue` 单列、卡片 16px 圆角 14px 内边距、分段 / 按钮 48px）：

| 屏 / 区块 | 对齐结论 |
| --- | --- |
| 页头（标题 20px + 副标 + 底部分隔线） | 已对齐 |
| 就绪状态卡（标题 / 重新检查 / 就绪徽标 / 缺失原因 / 本地不可用说明） | 已对齐：新增 `speech-status` 卡（probe 按钮触发既有 `speech.channels-probe`、`speech-readiness` 徽标、`reason.*` 列表、`speech-local-unavailable` 虚线警告说明） |
| 从桌面导入（扫码显式不可用 + 粘贴链接解析 + 预览 + 确认/取消） | 已对齐：扫码按钮点击显式提示暂不可用（H4），保留粘贴分享链接导入；预览两列元信息栅格；导入失败显性错误并保留预览 |
| 远端配置（供应商分段 / 启用 / 适配器 / 连接 / 凭据 / 保存） | 已对齐：分段 / 供应商改 48px 卡片式单选，字段 / 按钮 ≥44pt，分组顺序贴近 Tauri |
| 页内测试录音显式不可用 | 已对齐：`speech-test` 卡显式提示「当前平台不支持页内测试录音」（H3） |
| 记录列表 | 已对齐：卡片式，时间 + 结果徽标 + 两列元信息（供应商/模型/语种/字节/字符/耗时/调用方） |

验证记录（本轮实跑）：

- 桌面：`nsh check` 通过；`nsh test` **30 项通过**（纯逻辑 17 + 无头界面 13，新增「记录表格列头与行元信息」「录音电平统计与录音徽标」2 项）；`node scripts/build.js` 构建成功，`wasmHash` = `7534639bbd09dcd1ae5f46a8e8a414ec5f7cfc48be757e6172412dabca0831c1`。
- 移动：`nsh check` 通过；`nsh test` **28 项通过**（纯逻辑 17 + 无头移动界面 11，新增「就绪状态卡 probe / 本地不可用」「记录卡片元信息」「导入后端失败保留预览并显式报错」3 项）；`node scripts/build.js` 构建成功，`wasmHash` = `2d0b3f69c77eff9883e316ce01e7dea64f29c9c904359384b24220f5499fefaf`。
- 静态检查：`biome lint servers/speech` 0 error（仅 store.ts 既有未用类型警告，未改动该文件）。
- Rust：桌面插件 18 项、移动插件 46 项 `cargo test --offline` 覆盖未回归（本轮未改后端，产物 wasm 正常编译）。
- QR 编码器与 MIT `qrcode` 库对照（byte 模式 / 纠错 M，3 组不同长度载荷）矩阵逐位一致。

遗留差异 / 平台阻塞：

- Tauri 基线实跑截图与 NSH 真实宿主已于 2026-12-22 补证（见下方「G1 补证」节）；移动真机仍为 H7。
- H3：移动宿主无插件音频采集，页内测试录音显式不可用（不伪造）。
- H4：移动相机扫码不可用，显式提示并保留粘贴分享链接导入路径（不伪造扫码）。
- H7：移动真机验收受 Android 嵌套 `AppView` 平台前置阻塞，本轮仅完成 `nsh check` / `nsh test` / 构建，未冒充真机通过。

## G1 补证：Tauri 基线 + NSH 真实宿主（2026-12-22）

- **Tauri 基线**：`tauri-version/servers/speech/desktop` 的 `pnpm run build:frontend` 产出旧挂载包，经临时预览页
  `.scratch/2026-12-21-ui-parity/preview/tauri-speech.html`（mock `speech.settings-get` / `channels-probe` /
  `records-list` / `share-create` / `capture-start` / `capture-pull`）实跑截图：1440×900 明暗、1280×800 明、
  滚动段（诊断 + 记录表格）、分享风险确认、分享二维码、诊断录音中、未启用空态，共 8 张；索引与 Tauri 组件 ↔
  NSH testID 对照见 `.scratch/2026-12-21-ui-parity/shots/speech/INDEX.md`。
- **NSH 真实宿主**：`node scripts/nsh-host-integration.mjs --only=speech` **PASS 1/1**（4005ms），并隔离 XDG 补拍
  `host-1280x800-light.png` / `host-1440x900-dark.png`（隔离环境为默认未启用态，渲染正常）。
- **平台依赖记录**：真实宿主 JS 运行时缺 `crypto`（未启用 nsh-platform-linux `crypto` feature，详见
  `servers/assistant/DESIGN.md` 的 G1 补证）；本页保存凭据 / 分享票据生成会调用 `randomHex`，在真实宿主当前
  版本会显性报 `crypto.getRandomValues is unavailable`（不伪造成功）；待平台开启 `crypto` feature 后复验该路径。
