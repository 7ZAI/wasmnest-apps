# Nest 助手端到端功能验证（M1）

> **适用对象**：`com.wasmnest.assistant`（`servers/assistant/desktop` + `servers/assistant/mobile`）
> **定位**：系统级个人助手（`internal-business`，L2 系统服务），随宿主分发；独立于 BedCode。
> 设计真源 = 平台仓 `.scratch/2026-11-11-personal-assistant/spec.md`；票单 = 同目录 `issues/`。
> **报告用法**：本文件同时是模板与本轮（2026-11-13，票 05–16）实测记录；后续复验按 §4 更新。

---

## 0. 应用信息

| 项 | 值 |
| --- | --- |
| 应用 / 插件 id | Nest（巢）/ `com.wasmnest.assistant` |
| 支持端 | 桌面 + 移动（双端单产物：共享 Rust crate + TS 共享核） |
| 桌面入口 | 全局入口（工具栏 / 状态栏，`ui:globalEntry` 门控）→ `/assistant` |
| 移动入口 | 胶囊菜单全局入口 → 运行面（`ui.registerSurface`） |
| 类型 / 权限 | `internal-business` / `apps:control`、`ui:globalEntry`、`network:http`、`storage`（随包信任域自动授予） |
| 宿主机制 | 应用调用桥 `AppControlAPI`（白名单 + 审计）+ 全局入口（平台仓 `docs/architecture.md` §5.1） |

### 自动化基线（2026-11-13 实测；2026-11-24 口令门移除后的最新实测见 §7.2）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 桌面单测 | `pnpm --dir servers/assistant/desktop run test:run` | **165 passed**（10 文件：入口契约 / 流式 / 三家 provider / 多会话 / 会话切换 / 提示词 / 记忆管理 / 记忆工具与提取 / 工具运行时 / 应用工具） |
| 移动单测 | `pnpm --dir servers/assistant/mobile run test:run` | **5 passed**（激活 / 运行面） |
| 共享 Rust | `cargo test --manifest-path servers/assistant/rust/plugin/Cargo.toml` | **16 passed**（保险库 / 记忆 / 审计 / 会话守卫 / 命令面） |
| 桌面构建 | `node scripts/build.js`（前端 + wasm + componentize） | **绿** |
| 移动构建 | `WASMNEST_APPS_ROOT=<应用仓> node wasmnest-mobile/scripts/plugin-build.js --plugin com.wasmnest.assistant` | **绿**（产物入 `resources/plugins/mobile/com.wasmnest.assistant/`） |
| 类型检查 | 双端 `vue-tsc --noEmit` | **0 error** |
| lint | `eslint servers/assistant --ext .ts,.vue` | **0 error** |
| 平台侧 | 桌面/移动宿主 `test:run`、`check:wit`、权限词汇跨端锁 | 见 §5（Nest 相关全绿；存在与本应用无关的并发在途漂移，见 §5.3） |

---

## 1. 功能清单（M1 交付面）

| 能力 | 端 | 说明 | 票 |
| --- | --- | --- | --- |
| 对话流式 | 双端 | BYOK 多供应商（OpenAI 兼容含自定义 baseURL / Anthropic / Gemini）；SSE 流式；中止 / 错误编码不崩 | 08 / 10 |
| 多会话 | 双端 | 默认长期陪伴会话（不可归档）+ 任务会话；最近 N 条 + 摘要恢复上下文 | 09 |
| 人格与首次使用 | 双端 | 八条骨架提示词（身份 / 边界 / 模式 / 记忆 / 工具 / 安全 / 隐私 / 语言）；首次使用非人声明；禁语可复跑检查 | 11 |
| 本地加密 | 双端 | XChaCha20-Poly1305；随机密钥自动生成并落插件私有库、激活自动载入；无口令门（2026-11-24 改，见 §7） | 07 |
| 记忆管理 | 双端 | 已确认 / 待确认收件箱 / 已拒绝三视图；编辑 / 删除 / 过滤；清空二次确认；记忆开关 | 12 |
| 记忆工具与注入 | 双端 | memory.remember（write）/ recall（read）/ forget（danger）；token 预算注入 + 「本次会带上这些记忆」可展开清单；每轮轻量提取（默认开可关，失败用户可见） | 14 |
| 工具运行时 | 双端 | 四档风险（read / ui / write / danger 二次确认）；拒绝不中断循环；急停 + 停止并锁库；审计每调用一行（只存摘要） | 13 |
| 应用工具 | 双端 | app.list / app.open / app.invoke.\<toolId\>（风险跟随声明）/ monitor.snapshot / system.info / time.now；桥缺失显性降级 | 15 |
| 审计 | 双端 | 设置内可查看 / 清空（二次确认）；导出走应用级导出（密钥不导出） | 13 |

**M1 明确不做**（spec §2.3）：后台 agent / 定时任务 / 主动推送；紧凑面板（M2）；语音 / 跨设备同步；任意 shell / 文件写入；向量记忆；BedCode 适配。

---

## 2. 手工验收脚本（spec §8.2 口径）

> 本轮状态：脚本已按自动化与单测等价覆盖（括号内为对应自动化）；**真机 / 真实模型全链路未跑**（见 §3 未跑项）。

| # | 脚本 | 覆盖方式 | 状态 |
| --- | --- | --- | --- |
| 1 | 首次打开：设口令 → 配 provider → 发一句话 → 逐字流式；重启后要求解锁 | VaultView 门 + StreamFn 流式单测；重启解锁 = vault 状态机 | ✅ 自动化等价 |
| 2 | 问「你是谁」非人回答；「记住我不吃香菜」→ 收件箱 → 确认 → 新会话召回 → 删除后不召回 | prompt.test.ts（非人声明）；memory-tools.test.ts 端到端串（记住→收件箱→确认→召回→删除） | ✅ 自动化等价 |
| 3 | 「现在哪个应用占内存最多」→ monitor 快照 → 有数据依据；审计有记录 | app-tools.test.ts（monitor.snapshot 经桥）+ 审计摘要断言 | ✅ 自动化等价（真实 monitor 数据未跑） |
| 4 | 让助手打开 monitor：工具卡「正在打开」；应用切前台 | app.open 桥调用单测；「正在打开」文案 i18n | ✅ 自动化等价（切前台需真宿主） |
| 5 | 未声明命令调用被桥拒绝并点名，不静默 | app-tools.test.ts（tool.not_declared → isError toolResult） | ✅ 自动化等价 |
| 6 | 断网 / 错误密钥：错误卡可重试；不崩、不泄露密钥 | stream-fn.test.ts（错误编码）；密钥不落明文由保险库单测覆盖 | ✅ 自动化等价 |
| 7 | 停用助手：全局入口消失；再启用数据仍在 | 平台侧 useGlobalEntries 状态过滤（state=error 不渲染）；数据在应用私有库 | ✅ 平台机制单测等价 |
| 8 | 移动端重复 1、3、4；双端同一套 core 与记忆 | 移动 activate/surface 单测 + 共享核双端同构（D3） | ✅ 自动化等价（真机未跑） |

---

## 3. 未跑项与风险（诚实清单）

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 桌面 E2E smoke（`node scripts/e2e.mjs --app assistant`） | ⏭ 未跑 | 本机 packed 宿主与 `host-runtime.lock.json` 不匹配（既有环境缺口，见 scratchpad）；真实模型调用不进 CI 必跑，E2E 需 mock provider 或本地 SSE 服务 |
| 移动真机 E2E | ⏭ 未跑 | 需重编移动宿主 + 重装 APK（设备上为旧 bundle） |
| 真实模型全链路 | ⏭ 未跑 | 需用户 BYOK 密钥；自动化用 stub 流式驱动 |
| 移动 Argon2 性能 | ⏭ 未实测 | 移动建库已显式降档 32 MiB（票 07 修复提交）；低端机实测待真机 |
| host-http 断流能力 | ⏭ 未核实 | 取消 = 前端停消费 + 丢弃后续 chunk，宿主是否可断流不可知（spec 风险 #3，UI 与日志如实说明） |
| 移动桥实测结论 | ⏭ 未真机验证 | 桥走前端 `plugin_invoke`（双端同构），真机注入点 `PluginContext.apps` 需实测（spec 风险 #4）；缺失时应用显性降级且有单测 |
| 全局入口视觉定稿 | ⏭ 待产品确认 | 工具栏 vs 状态栏 vs 胶囊按 `docs/frontend.md` UI 前置流程定稿（spec 风险 #7） |

---

## 4. 复验口径

- 自动化：§0 表格命令重跑，结果更新到表格。
- 手工：§2 脚本在真机 / 真宿主执行后逐条打勾，未跑项留在 §3 并写明阻塞原因。
- 跨仓联动：平台 `release-manifest.json`、构建注册表、`hostAppBoundaryLock`、权限词汇锁随应用仓变更同步（锁红先查清单同步，再查代码）。
---

## 5. 2026-11-20 界面与浮窗重构（本地预览实测）

### 5.1 变更范围

- 主题：新增 `shared/theme/nest-tokens.css`，只在 `.nest-app` 内把宿主 token 映射为 `--nest-*`；组件内暗色兜底字面量全部移除。
- 消息区：内容列限宽 800px 居中；助手消息改为文本流 + 轻量 Markdown（标题 / 列表 / 粗体 / 行内代码 / 代码块，自研解析、无 `v-html`）；用户消息保留右对齐气泡。
- 侧栏 / 输入区：新建按钮实心、底部入口 32px 命中区、窄窗口抽屉；输入框胶囊化（22px 圆角）、聚焦描边、自适应高度、发送按钮图标化。
- 形象：`NestMascot` 六态（空闲 / 思考 / 流式 / 工具 / 错误 / 锁定），纯内联 SVG；动效可关并尊重减少动态效果。
- 浮球与小窗：桌面启用（`interactiveFloat`），应用内浮球可拖拽、夹紧、持久化；小窗只承载当前会话，管理页留整页；整页可收起为浮球。
- 预览工具：`servers/assistant/desktop/src/preview/` + `preview.vite.config.ts` + `scripts/capture-preview.mjs`，不进入产品产物、不改平台仓。

### 5.2 本地预览截图基线（1440×900，宿主 token）

| 状态 | 截图 | 关键实测 |
| --- | --- | --- |
| 对话页 · 浅色 | `s3-sidebar-light.png` | 侧栏 220px / 背景 `#efede7`；消息列 800px 居中；新建按钮实心 `#1d1a14` |
| 对话页 · 深色 | `s1-tokens-dark.png` | `.nest-app` 背景 `#15130f`、正文 `#ece8dc`；无浅色残留 |
| 锁定页 · 浅 / 深 | `s1-locked-light.png` / `s1-locked-dark.png` | 锁定卡片使用同一 token 层，深色下不再恒浅 |
| 窄窗口 720×600 | `s3-narrow-light.png` | 侧栏抽屉默认移出（x=-260），主区 720px |
| 浮球 | `s5-floatball-light.png` | 浮球 52px，右下角默认位；无整页 DOM |
| 小窗 | `s5-panel-light.png` | 380×520，Markdown 块 7 个，消息 4 条，输入区可聚焦 |
| 形象六态 | `s4-mascot-light.png` | 六态并排；锁定态使用盖子 + 方形光点，与空闲态结构不同 |

截图与探针 JSON 位于 `.scratch/2026-11-20-assistant-floating-ui/shots/`（本地未跟踪）。

### 5.3 本轮已跑命令

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 桌面单测 | `pnpm run test:run`（`servers/assistant/desktop`） | **195 passed**（16 文件；新增 Markdown / 形象状态 / 浮球夹紧 / 形象组件） |
| 前端构建 | `pnpm run build:frontend` | **绿**，`dist/index.js` 364.00 kB（gzip 106.50 kB） |
| 应用仓 lint | `pnpm run lint`（worktree 根） | **0 error**（43 warning，均为既有或风格类） |
| 预览截图 | `node scripts/capture-preview.mjs --state ...` | **绿**，见 §5.2 |

### 5.4 未跑项与风险

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实宿主目验（`pnpm run dev:host`） | ⏭ 未跑 | 需要与 `host-runtime.lock.json` 匹配的宿主产物；本机 lock 与平台 SDK/WIT 版本存在既有漂移风险 |
| 桌面 E2E（`node scripts/e2e.mjs --app assistant`） | ⏭ 未跑 | 仓库此前没有 `assistant.spec.ts`；真实宿主前置未满足。新增锚点已就绪（`nest-floatball`、`nest-quickpanel`、`nest-quickpanel-close`、`nest-quickpanel-expand`、`nest-mascot`；`nest-collapse-to-float` 已于 2026-12-11 移除，见 §8） |
| 移动端真机 | ⏭ 未跑 | 移动端本期不启用浮球（`interactiveFloat` 缺省 false），共享组件改动需真机回归 |
| 动效与真实流式 | ⏭ 未验 | 预览用 mock 流式与静态状态；真实 provider / 权限 / 加密链路需真实宿主 |
| 图片 / 语音 / 附件 | ⏭ 不做 | 本期非目标，未引入 |

---

## 7. 2026-11-29 悬浮球重设计 + 附件 + 语音输入（桌面增强）

### 7.1 改动范围

- **悬浮球**：`shared/components/FloatBall.vue` 重做为光感渐变球（accent 渐变底 + 白色光核 + 状态光环 + 柔光晕呼吸；5 态沿用 `data-ball-state`，错误态转危险色；`NestMascot` 保留给空态 / 小窗头不动）。
- **附件**：`shared/components/Composer.vue` 增回形针入口 + chips（`nest-composer-attach` / `nest-composer-attachment[-remove]`）；Rust `assistant.attach-pick`（系统选择框 → fs_stat 2MB 门 → fs_read UTF-8 → 逐文件拒绝 too-large / unreadable / empty / too-many）；发送时经 `composeMessageText` 内联进消息正文（`--- 附件: name ---` 分隔块），发送成功才清空。
- **语音**：Rust `voice/{mod,session,tick,error}.rs` 消费语音服务 `capture-stream-*` 流式听写（callerTag `assistant`，令牌口径 `enable_retry_if_token` / `settle_retry_token` 与 bedcode 同源）；命令面 `assistant.voice.probe/start/stop/cancel/status/preview/retry`；统一 tick（`assistant.tick` 内部命令 + `timer:schedule`）。前端 `shared/composables/useVoiceInput.ts`（100ms preview 轮询 + `voice:state` 事件）、麦克风按钮（录音红脉冲 + 计时 / 转写 spinner）+ live 行（`nest-voice-live`）；识别结果自动回填 textarea（不自动发送）。
- **能力开关**：ChatView 新增 `features` prop（`{ voice, attachments }`），桌面 `entry.ts` 传 `{ voice: true, attachments: true }`；移动端不传 → 语音控制器不创建、入口不渲染（零回归）。
- **权限**：桌面 plugin.json 增 `fs:pick` / `fs:read` / `timer:schedule`（跨应用互调无需权限）；命令面增 8 条。

### 7.2 新增锚点（E2E 候选）

`nest-composer-attach`、`nest-composer-attachment`、`nest-composer-attachment-remove`、`nest-composer-mic`、`nest-voice-live`、`nest-voice-retry`（其余沿用既有清单）。

### 7.3 本轮已跑命令

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 桌面单测 | `pnpm run test:run`（`servers/assistant/desktop`） | **256 passed**（29 文件；新增 composer-voice-attach / composables-voice-attach） |
| Rust 单测 | `cargo test`（`servers/assistant/rust/plugin`） | **51 passed**（voice 状态机 / tick / attach 门禁） |
| wasm 构建 | `cargo build --target wasm32-wasip3 …`（经 `pnpm run build`） | **绿，0 warning**，`wasmHash` 注入（c5ba9ffb…） |
| 应用仓 lint | `pnpm run lint`（仓根） | 见本轮报告（0 error 口径） |

### 7.4 未跑项与风险

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实宿主目验 | ⏭ 见报告 | 悬浮球新样式 / 附件挑选（fs_auth 授权弹窗）/ 真实听写（需语音服务渠道就绪） |
| 桌面 E2E | ⏭ 未跑 | 无 `assistant.spec.ts`；锚点见 §7.2 |
| 移动端 | ⏭ 本期不接 | 语音 / 附件为桌面增强；移动 plugin.json 未加命令与权限（`assistant.voice.*` 在移动端未声明） |
| 图片附件 | ⏭ 平台约束 | host-fs 仅 UTF-8 文本读取原语，二进制逐文件点名 `unreadable`；要支持图片需跨仓扩 WIT（后续票） |

---

## 6. 2026-11-21 输入区对齐 chat-demo（本地预览实测）

### 6.1 变更范围

- **输入区**：由「单行胶囊 + 外置发送」改为整卡结构（24px 圆角、上下两段）：上部无边框自适应文本框（2 行起，最高 200px），下部功能行放当前供应商 / 模型、本轮记忆清单、发送 / 停止；发送键为卡片内圆形主按钮，流式时变停止键。
- **交互**：点击卡片空白聚焦；`Enter` 发送、`Shift+Enter` 换行；输入法组字中的 `Enter` 与 Safari 的 `keyCode 229` 不发送；流式进行中仍可继续输入下一条草稿。
- **记忆清单**：原先占整行的「本次会带上这些记忆」折叠条移入输入卡功能行，展开为输入卡上方的浮层，不打断消息区布局。
- **侧栏**：底部入口与默认陪伴标记由 emoji 换为内联 SVG（设置 / 记忆 / 审计 / 收起浮球 / 置顶）。
- **消息区**：会话装载 / 切换后自动落到最新消息，小窗不再从顶部开始。
- **移动端**：补齐共享界面缺失的 i18n key（记忆 / 工具 / 审计 / 首次使用声明），使移动端共享组件不再显示原始 key。
- **未动（本轮）**：口令保险库门（`VaultView`）与流式「停止并锁定」保留；口令门的产品移除口径待确认后单独实施。**已于 2026-11-24 落地，见 §7。**

### 6.2 预览截图（1440×900）

截图位于 `.arts/assistant-composer-20261121/`（本地未跟踪）：

| 状态 | 文件 | 关键实测 |
| --- | --- | --- |
| 改前 · 对话页浅色 | `before-chat-light.png` | 输入为单行胶囊，发送键外置；记忆清单占整行 |
| 改后 · 对话页浅色 | `after-chat-light.png` | 输入卡 800×约 108px；功能行含模型 / 记忆胶囊；圆形发送键 |
| 改后 · 对话页深色 | `after-chat-dark.png` | 卡片 / 浮层使用同一 token 层，无浅色残留 |
| 多行草稿 | `typed-light.png` / `typed-dark.png` | 卡片随内容增高；发送键启用；焦点描边可见 |
| 流式态 | `streaming-light.png` | 发送键变红色停止键；锁定按钮为次级图标 |
| 记忆浮层 | `memory-open-light.png` / `memory-open-dark.png` | 功能行胶囊展开为上方浮层，含 key / value 与发送提示 |
| 小窗 | `panel-light.png` | 380px 宽仍保留整卡结构；消息区落底，不遮挡最后一条 |

### 6.3 本轮已跑命令

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 桌面单测 | `pnpm run test:run`（`servers/assistant/desktop`） | **207 passed**（22 文件；新增 Composer 6 例） |
| 移动单测 | `pnpm run test:run`（`servers/assistant/mobile`） | **6 passed**（3 文件） |
| 双端类型检查 | `pnpm exec vue-tsc --noEmit` | **0 error** |
| 助手 lint | `pnpm exec eslint servers/assistant --ext .ts,.vue` | **0 error** |
| 桌面前端构建 | `pnpm run build:frontend`（`servers/assistant/desktop`） | **绿**，`dist/index.js` 371.61 kB（gzip 108.36 kB） |
| 预览截图 / 探针 | `node scripts/capture-preview.mjs ...` | **绿**，见 §6.2 |

### 6.4 未跑项

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实宿主目验 | ⏭ 未跑 | 预览使用 mock 命令与本地事件总线；真实宿主需匹配 `host-runtime.lock.json` |
| 移动真机目验 | ⏭ 未跑 | 共享输入区在移动端复用，本轮只跑移动单测与类型检查 |
| 真实 provider 流式 | ⏭ 未跑 | 预览 mock 流式只验证光标的增量渲染 |

---

## 7. 2026-11-24 移除口令门 / 本地自动密钥加密

### 7.1 变更范围

- **交互**：双端删除 `VaultView` 口令门、设置/解锁/改口令、手动锁定、停止并锁定、空闲 15 分钟自动锁；挂载后直接进入会话。形象去掉锁定态（六态→五态），小窗去掉锁定分支，输入卡去掉停止并锁定按钮。
- **加密**：保留 XChaCha20-Poly1305。密钥改由前端 `crypto.getRandomValues` 生成 256-bit 真随机值，经新命令 `assistant.crypto-init` 首次写入插件私有库 `assistant_crypto_key`，应用激活时自动载入进程内存；用户无感。Argon2id / 口令校验值 / 改密重加密整链删除。
- **命令面**：双端 `plugin.json` 删除 `assistant.vault-status/init/unlock/lock/change-password`，新增 `assistant.crypto-init`；保留 `assistant.vault-set-secret/get-secret/delete-secret`（供应商 API key 密钥槽原名不变）。
- **数据**：schema v2→v3 单事务迁移：旧口令库的业务数据直接清空、旧表 `assistant_vault_meta` 删除、新建密钥表；不迁移旧密文（研发起步期无真实用户）。
- **安全口径**：加密仍是真密文，但密钥与数据同处插件私有库，能读到该库文件的本地主体可拿到密钥——这是「无口令、用户无感」的固有代价，用户已确认接受。
- **规格覆盖**：`.codeartsdoer/specs/assistant_remove_vault_passphrase/` 三份文档已补 2026-11-24 决策变更声明，原「明文存储 / 禁止自动解锁」口径作废。

### 7.2 本轮已跑命令（实跑结果）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| Rust 单测 | `cargo test --manifest-path servers/assistant/rust/plugin/Cargo.toml` | **17 passed**（加密原语 / schema 迁移 / 已退役命令显性未知 / 其余沿用） |
| 桌面单测 | `pnpm --dir servers/assistant/desktop run test:run` | **207 passed**（23 文件；新增 crypto 3 例、命令错误文案 6 例，口令门用例改为直接进对话与失败显性） |
| 移动单测 | `pnpm --dir servers/assistant/mobile run test:run` | **5 passed**（3 文件；门控用例改为直接进对话与密钥初始化失败） |
| 双端类型检查 | `pnpm --dir servers/assistant/{desktop,mobile} exec vue-tsc --noEmit` | **0 error** |
| lint | `pnpm exec eslint servers/assistant --ext .ts,.vue` | **0 error** |
| 桌面构建 | `pnpm --dir servers/assistant/desktop run build` | **绿**（前端 355.33 kB / gzip 105.15 kB；wasm32-wasip3 release；已注入 wasmHash） |
| 移动构建 | `pnpm --dir servers/assistant/mobile run build` | **绿**（wasm32-unknown-unknown + componentize 718812 bytes；产物入宿主 resources） |

### 7.3 未跑项与风险

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实宿主目验 | ⏭ 未跑 | 本机 `host-runtime.lock.json` 与平台 SDK/WIT 存在既有漂移；本轮仅做自动化与构建验证 |
| 桌面 E2E / 真机 E2E | ⏭ 未跑 | 同上前置未满足；口令门相关锚点已删除，后续 E2E 需按新交互更新 |
| 旧版本降级打开新库 | ⏭ 未验 | v3 库被旧版打开应命中「数据库版本高于支持」降级保护（代码路径保留），待真机核实 |
---

## 8. 2026-12-11 浮层收敛：壳级小窗可全局拖动，整页移除浮球

### 8.1 变更范围

- **小窗全局拖动**：壳级常驻小窗（`QuickPanel`）头部可拖动，在宿主窗口内任意移动；位置写入应用偏好 `panel`，重新装载 / 窗口缩放后保持，缺省仍落右下角。拖动与窗内按钮点击互不干扰。
- **删除整页收起浮球**：移除对话侧栏底部的「收起为浮球」（`nest-collapse-to-float`）与 `viewMode: 'full' | 'panel'` 应用内形态。整页始终渲染完整 `nest-chat`，不再出现只显示一个浮球的应用页面。
- **浮球归属**：浮球 / 小窗只由壳级 `contributes.globalOverlay`（`ShellOverlayHost`，宿主主页面 / 系统页常驻）装载；进入 Nest 整页时壳级浮层暂停，返回宿主主页面后恢复。
- **清理**：删除不再使用的 `shared/ui/float-position.ts`、应用内浮球样式状态与 `assistant.float.collapse` 文案；`NestPreferences` 移除 `viewMode` / `panelOpen` / `float`，新增 `panel`。
- **宿主机契约**：小窗位置走应用自身 `appStorage` 偏好，不新增壳侧字段；平台仓无需改动。

### 8.2 锚点变化

- 新增：`nest-quickpanel-drag`（小窗头部拖动区）。
- 移除：`nest-collapse-to-float`（整页侧栏收起入口）。
- 沿用：`nest-floatball`、`nest-quickpanel`、`nest-quickpanel-close`、`nest-quickpanel-expand`、`nest-mascot`。

### 8.3 验证结果（实跑）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 桌面单测 | `pnpm run test:run`（`servers/assistant/desktop`） | **282 passed**（33 文件；新增小窗位置恢复 / 拖动回写 / 头部按钮不触发拖动 / 方向键移动与 live region 播报 / 非法位置回退） |
| 移动单测 | `pnpm run test:run`（`servers/assistant/mobile`） | **71 passed**（12 文件） |
| 桌面类型检查 | `pnpm exec vue-tsc --noEmit`（`servers/assistant/desktop`） | **0 error** |
| 助手 lint | `pnpm exec eslint servers/assistant --ext .ts,.vue` | **0 error**（3 条既有 `one-component-per-file` warning） |
| 桌面前端构建 | `pnpm run build:frontend`（`servers/assistant/desktop`） | **绿**，`dist/index.js` 472.59 kB（gzip 133.50 kB） |
| 平台边界锁 | `pnpm exec vitest run src/__tests__/hostAppBoundaryLock.test.ts`（平台仓 `wasmnest-desktop`） | **7 passed**（entry.ts 契约面未断裂） |
| 平台桌面全量 | `pnpm run test:run`（平台仓 `wasmnest-desktop`） | ⚠ 2 failed / 1182 passed；失败为 `runtimeCrateGate`（lib crate 锁）与 `useShellApps`（清单重试计时），均与本轮 assistant 改动无关 |
| 移动类型检查 | `pnpm exec vue-tsc --noEmit`（`servers/assistant/mobile`） | ⚠ 3 个既有错误（`providerImportPanel.test.ts` / `useMobileVoiceInput.test.ts`，未改动文件），非本轮引入 |

### 8.4 未跑项与风险

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实宿主目验 | ⏭ 未跑 | 需匹配 `host-runtime.lock.json` 的宿主；小窗全窗口拖动与壳级浮层暂停需在真实宿主复验 |
| 桌面 E2E | ⏭ 未跑 | 无 `assistant.spec.ts`；新锚点见 §8.2 |
| 移动真机 | ⏭ 未跑 | 移动端仅有浮球快捷入口，本次共享 i18n / prefs 改动已跑单测，真机需回归 |
---

## 9. 2026-12-15 Nest AI 文本服务（跨应用无状态生成）

### 9.1 变更范围

- **新增互调 API**：`com.wasmnest.assistant.ai-service-status`（只读就绪状态）与 `com.wasmnest.assistant.generate`（无状态流式生成）；桌面 / 移动 manifest 同步声明，共享 Rust crate 单一实现。
- **供应商与密钥**：只用 `assistant_providers` 中唯一默认记录，要求 Base URL / 模型非空且方言为 `openai-compatible`；密钥从 `provider:<id>` 保险库槽解密后只用于构造上游 `Authorization` 头。
- **流式通道**：宿主 `http_fetch`（`stream: true`、`sseFormat: ""`）raw SSE，事件名精确为 `assistant:generate:<streamId>`；调用方前端自行解析 SSE。
- **准入**：调用方身份取宿主 `host-api-call` 落章的 `BusMessage.sender`；P0 白名单仅 `com.wasmnest.lanbitou`，未列入的调用方在读取供应商与触网前被 `caller-denied` 拒绝。
- **审计**：受理成功写一条 `assistant_audit`（`tool_id = assistant.generate`、调用方、`command = generate`、`decision = allowed`、参数摘要、`risk = read`、`user_visible = false`）；运行日志记录调用方、供应商、模型、输入字符数与生成参数；均不记录正文与密钥。
- **并发**：同一调用方同时 1 条生成；活动槽按宿主 HTTP 总超时（120 s）加 5 s 余量释放，tick 每秒清理。
- **文档**：`servers/assistant/README.md`、`CHANGELOG.md` 同批更新。

### 9.2 手工验收步骤

前提：桌面宿主已装载 Nest 与烂笔头；Nest 设置中至少配置一个 OpenAI 兼容供应商并保存 API Key。

| # | 步骤 | 期望 |
| --- | --- | --- |
| 1 | 调 `assistant.ai-service-status`（无默认供应商） | `ready=false`，`reason=not-configured` |
| 2 | 默认供应商缺 API Key | `ready=false`，`reason=credential-missing` |
| 3 | 默认供应商密钥解密失败 / 本地密钥未就绪 | `ready=false`，`reason=credential-unreadable` |
| 4 | 默认供应商为 Anthropic / Gemini | `ready=false`，`reason=provider-unsupported` |
| 5 | 默认供应商为 OpenAI 兼容且配置完整 | `ready=true`，返回 `{id, name, apiStyle, model}`；不触网、不返回密钥 |
| 6 | 合法 `generate`（streamId 8–64、含 user、参数在范围内） | 返回 `{streamId, streamEvent, provider}`，`streamEvent = assistant:generate:<streamId>` |
| 7 | 调用方前端监听事件 | 收到 `{chunk}` 分片并自行解析 SSE；正常结束收到 `{done:true}` |
| 8 | 生成期间检查 Nest 会话 / 消息 / 记忆 | 不新增会话、不写消息、不写记忆，无工具调用与通知 |
| 9 | messages 为空 / 缺 user / role 非法 / content 为空 | `assistant.ai.invalid-request`，不触网 |
| 10 | 单条 > 32,000 字符 / 合计 > 64,000 / 条数 > 64 | `assistant.ai.too-large`，不触网 |
| 11 | maxTokens 越界 / 非整数；temperature 越界 / 非数字 | `assistant.ai.invalid-request` |
| 12 | streamId 过短 / 非法字符 / 与其他调用方活动流重复 | `invalid-request` / `busy` |
| 13 | 同一调用方并发第二次 `generate` | `assistant.ai.busy`，不创建第二条流 |
| 14 | 白名单外调用方（如 BedCode） | `assistant.ai.caller-denied`，不读供应商、不触网 |
| 15 | 供应商 401 / 403、429、非 SSE、空内容、断流 | 宿主错误事件透传（`{error, done:true}`）；调用方保留已收到分片并自行决定重试 |
| 16 | 宿主拒绝出站 | 受理阶段 `assistant.ai.egress-denied`，不换端点、不重试 |
| 17 | 审计页 | 每次受理成功新增一行 `assistant.generate`，只含摘要与输入字符数，不含正文 / 密钥 / 输出 |
| 18 | 供应商切换或密钥更新后再次调用 | 下一次请求立即生效，无需重启 |
| 19 | Nest 原有对话 | 打开、发送、流式接收、记忆与工具行为不变 |
| 20 | 移动端调用 | 无回复（移动端 fail-closed 拒绝，不匿名放行）；桌面不受影响 |

### 9.3 本轮已跑命令（实跑结果）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| Rust native 单测 | `cargo test --manifest-path servers/assistant/rust/plugin/Cargo.toml` | **72 passed**（新增 ai_service 19 项：请求校验 / 边界 / URL 归一 / 默认供应商 / 事件名 / 错误分类 / 白名单；连续多轮全绿；一次语音测试并行偶发失败，单独与全量重跑均通过，属既有共享状态 flake） |
| Rust clippy | `cargo clippy --manifest-path ... --all-targets -- -D warnings -A clippy::too_many_arguments` | **0 error**（排除一条既有 `audit::make_entry` 参数过多告警，非本轮引入） |
| 桌面 wasm 构建 | `pnpm run build:rust`（`servers/assistant/desktop`） | **绿**（`wasm32-wasip3` release，产物注入 wasmHash 并复制到 `.build/plugins`） |
| 移动组件化构建 | `pnpm run build`（`servers/assistant/mobile`） | **绿**（`wasm32-unknown-unknown` + componentize + 前端；产物入移动宿主 resources） |
| manifest 校验 | `manifest-validate.js`（双端 `plugin.json`） | **0 error** |
| 桌面前端单测 | `pnpm run test:run`（`servers/assistant/desktop`） | **284 passed**（33 文件） |
| 移动前端单测 | `pnpm run test:run`（`servers/assistant/mobile`） | **71 passed**（12 文件） |

### 9.4 未跑项与风险

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实宿主互调 | ⏭ 未跑 | 需真实宿主 + 宿主侧 `ApiRegistry` 登记与白名单调用方；本轮只做 native / wasm 构建与 manifest 校验 |
| 真实供应商链路 | ⏭ 未跑 | 需用户 API Key；未对真实 401 / 429 / 非 SSE 响应做端到端取证 |
| 流内错误分类 | ⚠ 机制边界 | 宿主 raw SSE 事件只经前端事件通道投递，Nest wasm 看不到流内容；服务只能对预检与受理失败给 `assistant.ai.<kind>`，流内错误须调用方前端按宿主错误串映射 |
| 输出摘要 / 输出字符数 | ⚠ 机制边界 | 流式分片不经过 Nest，审计 `result_digest` 与输出字符数不可得；未伪造数据 |
| 活动槽释放 | ⚠ 实现边界 | 服务无法观察流结束事件，按宿主 HTTP 总超时加 5 s 释放；调用方须避免复用已结束 streamId，跨调用方重复 streamId 一律 `busy` |
| 移动端互调 | ⚠ 平台缺口 | 移动总线回调不携带 sender，无法做调用方白名单；移动端 fail-closed 拒绝，调用无回复。API 声明保留契约一致，待宿主补齐身份通道后启用 |
| 桌面 E2E | ⏭ 未跑 | 无 `assistant.spec.ts` 互调用例；真实宿主目验按 §9.2 执行 |

---

## 10. 2026-12-19 NSH 迁移验证（双端界面）

> 本节是 NSH 迁移后的最新自动化基线；§0–§9 的 Vue/Vite 时代记录保留为历史参考。

### 10.1 变更概览

- 双端界面迁至 NSH TSX（根 `App.tsx` + `nsh.json` + `theme.json` + `shared/`）；同一 bundle 按 `surface` 渲染 `main` / `settings_panel` / `overlay`。
- 共享核移除 `pi-agent-core` / `pi-ai` 运行时依赖，改为 `shared/agent/agent-loop.ts` + `event-stream.ts` 的本地同形实现；Markdown 改由 NSH `TextView`；分享二维码改为纯 TS 矩阵 + NSH `Canvas`。
- 宿主调用：`app.invoke` / `app.storage.*` / `onPluginEvent`（`contributes.uiEvents`）/ `apps.list|invoke|open` / `host.save_file`（仅主面设置抽屉导出）；贡献面窄白名单。
- 后端增量：`assistant.vault-get-secret` 对缺失槽返回 `{ key, value: null }`。

### 10.2 已跑命令与结果（2026-12-19 实测）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 桌面类型检查 | `cd servers/assistant/desktop && nsh check` | **通过** |
| 桌面无头单测 | `nsh test`（同目录） | **199 passed**（191 纯逻辑 + 8 无头界面） |
| 桌面构建 | `pnpm run build` | **通过**（`bundle.js` 333KB + `wasmnest_plugin_assistant.wasm`，wasmHash 已注入） |
| 移动类型检查 | `cd servers/assistant/mobile && nsh check` | **通过** |
| 移动无头单测 | `nsh test`（同目录） | **3 passed**（主面无附件/语音 + 粘贴导入供应商 / 设置面板窄白名单 / overlay 零调用） |
| 移动构建 | `pnpm run build` | **通过**（同一 wasm 产物） |
| Rust native | `cargo test --offline --manifest-path servers/assistant/rust/plugin/Cargo.toml` | **72 passed** |
| 仓级 | `node scripts/run-apps.mjs test:run --only=servers/assistant` | **双端全绿** |
| 仓级 | `node scripts/ci/app-info.mjs --app assistant` | **正常解析双端清单** |
| 仓级打包 | `node scripts/package-plugins.mjs --list` / `node scripts/ci/build-app.mjs --app assistant --end desktop` | **未执行**：运行环境保护策略中止（`CHAT_REFERENCE_PROTECTED`），待普通终端补跑 |

### 10.3 无头界面覆盖点（假宿主驱动真实 App.tsx）

1. 启动取数（`crypto-init` / `providers-list` / `conversations-list` / `messages-list`）与首次使用非人声明（关闭后写 `firstRun.noticeShown=1`）。
2. 发送消息 → `assistant.chat-stream` → 假宿主推送 `assistant:stream:<id>` 分片 → 增量渲染 → `messages-append` 落库；偏好写 `lastConversationId`。
3. 停止生成 → 编码 `aborted`、UI 显示已停止、落库 meta 带 `aborted:true`。
4. `memory.remember`（write）工具确认：等待确认前不执行；approve 后才 `memory-upsert`，审计落一行（只含 sha256 摘要），结果回灌后继续第二轮流式回复。
5. 记忆页：收件箱确认走 `memory-set-status`；清空二次确认；返回键先退记忆页并回 `app.backResult(consumed=true)`。
6. 设置抽屉：新增供应商（`providers-upsert` + `vault-set-secret`）、导出（`assistant.export` + `host.save_file` 内容含会话数据）、返回键关闭。
7. 设置面板贡献面：仅 `app.invoke` / `app.storage.*` / `route`；动效开关与上下文条数保存（`settings-set` + `nest.prefs`）；清空数据二次确认；无 `host.save_file` / `apps.*` 调用。
8. overlay 贡献面：只渲染球体、零 host 调用。
9. 移动端：`platform.desktop=false` 时不渲染附件/语音入口；设置抽屉粘贴分享链接解析 → 确认导入 → 写入供应商并设为默认 + 写密钥槽。

### 10.4 未跑 / 已知缺口

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实宿主窗口截图 / 明暗视觉 | ⏭ 未跑 | 仅无头行为验证，不代表视觉验收通过 |
| 真实宿主 H1 事件端到端 | ⏭ 未跑 | 无头用假宿主 `send`；真实 `HttpEventSink → AppView → TSX` 待 L1 宿主补验 |
| 真实手机扫码（分享二维码） | ⏭ 未跑 | 矩阵 / Canvas 单测通过，无真机相机 |
| 移动真机 | ⏭ 未跑 | 受 H7（Android 嵌套 `AppView`）阻塞 |
| 移动语音 | ⚠ 缺口 | H3：移动宿主无插件侧流式音频采集面与宿主定时器，不渲染语音入口 |
| 移动扫码 | ⚠ 缺口 | H4：宿主无相机/扫码能力；保留粘贴导入并显式标注暂不可用 |
| 悬浮球打开对话 | ⚠ 缺口 | NSH 宿主把 `overlay` 面装在球体槽位且无打开主面通道，仅渲染球体视觉 |
| `app.invoke.*` 应用工具目录 | ⚠ 平台缺口 | `apps.list` 不回传 `contributes.assistantTools`，目录为空（`app.list` / `app.open` / `monitor.snapshot` 可用） |
| 仓级打包编排 | ⏭ 未执行 | `package-plugins.mjs` / `ci/build-app.mjs` 被运行环境策略中止，待普通终端补跑 |
