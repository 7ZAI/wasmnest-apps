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

## `ui` 层（`shared/ui.tsx`）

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

验证记录：

- 桌面：`nsh check` 通过；`nsh test` 28 项通过（纯逻辑 17 + 无头界面 11）；`pnpm run build` 产出 `bundle.js` / `plugin.json` / `icon.svg` / wasm（`wasmHash` 已注入）。
- 移动：`nsh check` 通过；`nsh test` 25 项通过（纯逻辑 17 + 无头移动界面 8）；`pnpm run build` 产出同上。
- Rust：桌面插件 18 项、移动插件 46 项 `cargo test --offline` 通过；双端 `wasm32-wasip3` release 构建通过。
- QR 编码器与 MIT `qrcode` 库对照（byte 模式 / 纠错 M，3 组不同长度载荷）矩阵逐位一致。
- 未执行：真实宿主窗口截图 / 明暗两套视觉核对（仅无头验证）；真实手机扫描分享二维码未验证（本机无真机 / 相机；需后续补验）。
- 已知缺口：移动端页内测试录音受宿主音频采集能力限制（H3）显式标注不支持；移动扫码导入受 H4 限制显式标注暂不可用，保留粘贴分享链接导入；移动真机验收受 Android 嵌套 `AppView`（H7）平台前置阻塞。
