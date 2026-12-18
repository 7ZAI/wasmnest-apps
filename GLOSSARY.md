# wasmnest-apps

应用仓（wasm 应用业务主场）的领域词汇。只收本仓特有的概念，不收通用编程词汇与实现细节。

## Language

**环境（Environment）**：
宿主机器上的 Node.js 运行时（含 npm）。bedcode 的 Agent 管理域（原 agent-hub）只认这一种编程环境。
shell 侧的三取值（linux / wsl2 / windows）**不叫环境**，见「执行环境」。
_Avoid_: 依赖、工具链、开发环境、runtime

**探测（Probe）**：
只读采集某样东西在宿主机上是否存在及其版本，不产生任何安装副作用。
_Avoid_: 检测、扫描

**未安装（Not installed）**：
探测成功，并且确认目标不存在。
_Avoid_: 未检测到、缺失、未找到

**探测失败（Probe failed）**：
探测本身没有得到结论（进程失败、超时、输出无法解析），目标是否存在未知。
_Avoid_: 未安装、error、失败

**引导（Bootstrap）**：
把环境装到宿主机上并让它在 PATH 上可见的过程。
_Avoid_: 安装（用于 CLI）、部署、环境初始化

**安装（Install）**：
把某个 agent CLI 装到宿主机上。
_Avoid_: 引导（用于 node）

**就绪（Ready）**：
探测成功、版本满足最低要求、且对后续命令可见。
_Avoid_: 已安装、ok

## 项目与运行（bedcode 桌面主线）

**项目（Project）**：
BedCode 桌面的一级容器：一个本地目录 + 一个执行环境。同一目录在不同执行环境下是两个项目。
_Avoid_: 工作区、workspace、仓库、repo

**执行环境（Execution environment）**：
`linux` / `wsl2` / `windows` 三取其一，描述命令在哪种 shell 里执行。项目的身份维度之一。
_Avoid_: 环境（与 Node 环境混用）、平台、系统

**运行（Run）**：
一次 agent 进程的启动及其之后的全部对话。一个运行 = 一条 PTY + 一个会话。取代旧称「终端会话」。
_Avoid_: 会话、终端、session（用于本义）、任务

**会话（Session）**：
**只指 agent 自己的会话**（pi 的 session id、opencode 的 `ses_*`），存在 agent 账本里，BedCode 只引用不拥有。
_Avoid_: 用于 BedCode 的 PTY 运行

**账本（Ledger）**：
agent 自己持久化的事件记录（pi 的 JSONL、opencode 的 SQLite）。BedCode 只读，从不代写。
_Avoid_: 日志、log、记录、历史

**桥接（Bridge）**：
注入到项目目录里的 agent 原生扩展：把 agent 事件推给 BedCode，把 BedCode 的命令拉下去执行。
_Avoid_: 钩子、hook、插件（与 agent 自己的插件区分）

**驱动（Driver）**：
每个 agent 一份的适配声明：怎么探测、怎么启动、注入哪份桥接、支持哪些能力（流式粒度 / 写入 / 权限代传 / 恢复）。
_Avoid_: 适配器、adapter、profile、agent 类型（用于泛指）

**归一事件（Normalized event）**：
跨 agent 统一的事件形状（`kind` + `payload`），前端只认它，不认任何一家的原始格式。
_Avoid_: 消息、message、日志行

## 工程文件阅读面（bedcode 桌面）

**工程文件阅读面（Code reading surface）**：
项目工作台「工程文件」主视图的全部内容——文件树、标签页、只读代码视图，以及长在其上的导航能力。
永久只读：不含任何修改用户源码的路径，改代码是 agent 的事。
_Avoid_: 编辑器、代码编辑器、IDE、viewer

**符号大纲（Outline）**：
当前文件按语言语法组织出的结构视图（Rust 的 impl / trait / fn、TS 的 class 与方法、HTML 的 DOM 层级）。
只描述**单文件**结构，不是跨文件的调用层级。
_Avoid_: 结构树、目录树、方法列表、outline view

**定义跳转（Go to definition）**：
从一处符号引用走到它的声明位置。同文件精确，跨文件按符号名 best-effort；出现多个命中时给候选让人选，不猜。
_Avoid_: 调用跳转、跳转、navigation（泛指时）

**阅读索引（Reading index）**：
由工程文件内容派生出的符号表，可随时丢弃重建。**不是任何内容的真源**，也不是「缓存了就算数」的副本。
_Avoid_: 索引数据库、符号库、catalog

**改动标记（Change mark）**：
文件树 / 标签上的状态，表示该文件相对基线发生了变化；基线是最近一次提交，因此 agent 的未提交改动天然全部可见。
_Avoid_: 脏标记、diff 标记、修改状态

## 烂笔头（lanbitou 应用）

**笔记（Note）**：
烂笔头的一等公民：一段正文（Markdown 或纯文本）+ 元数据（id/title/createdAt/updatedAt）。
一个笔记对应磁盘上一个 `.md` 或 `.txt` 文件，但"笔记"是业务概念，"文件"是存储概念。
_Avoid_: 文档、document、文件（用于磁盘实体时见"笔记文件"）

**笔记文件（Note file）**：
笔记在磁盘上的物理载体，路径为 `~/.wasmnest/lanbitou/notes/<id>.md`（Markdown）或 `<id>.txt`（纯文本）。
笔记文件是 UTF-8 编码的纯文本，可被任何编辑器打开。
_Avoid_: 文件（泛指时）、data file

**笔记列表（Note list）**：
烂笔头左侧栏显示的所有笔记索引，按 updatedAt 降序排列。
列表由 `index.json` 元数据 + `notes/` 目录扫描合成，标题取正文首行。
_Avoid_: 文件树、目录、folder

**工作上下文（Working context）**：
用户当前的编辑状态：最后打开的笔记 ID、光标位置、滚动位置、最后编辑时间。
持久化到 `~/.wasmnest/lanbitou/context.json`，用于应用重启后恢复现场。
_Avoid_: 会话、session（与 agent 域冲突）、状态

**时间分隔符（Time divider）**：
按配置位置（顶部 / 末尾 / 光标处，默认末尾）插入的时间标记，格式可配置
（默认 `--- {{date}} {{weekday}} {{time}} ---`）。
触发条件：打开笔记且距上次编辑 > 阈值（默认 5 分钟）。
用户手动删除后，该笔记不再自动插入（记录到工作上下文）。
_Avoid_: 时间戳、timestamp、分隔线

**系统剪贴板（System clipboard）**：
操作系统级的剪贴板能力，跨应用共享。
烂笔头通过后端 WASM 调用宿主提供的 `host-clipboard.read-text` / `write-text`
（权限 `clipboard:read` / `clipboard:write`）。
_Avoid_: 剪贴板（泛指时）、paste buffer

**保存模式（Save mode）**：
笔记的自动保存策略：实时保存（默认，500ms 防抖）/ 失焦保存 / 手动保存。
配置项持久化到 `~/.wasmnest/lanbitou/settings.json`。
_Avoid_: 自动保存、autososave（是保存模式的一种）

**笔记索引（Note index）**：
持久化的元数据缓存，路径 `~/.wasmnest/lanbitou/index.json`。
只存每个笔记的 id/createdAt/updatedAt；标题始终由正文首行派生。
索引损坏时不阻塞启动：整份回退为空索引，列表扫描目录重建（时间戳回退为当前时间）。
_Avoid_: 数据库、catalog、目录

**Markdown 预览（Markdown preview）**：
编辑区右侧的实时渲染视图，使用 marked 库将 Markdown 源码转换为 HTML。
预览独立滚动（同步滚动尚未实现）。
_Avoid_: 渲染、render、WYSIWYG

**笔记格式（Note format）**：
笔记正文的格式档位：Markdown（默认）或纯文本，分别对应 `.md` 与 `.txt` 笔记文件。
_Avoid_: 类型、kind、扩展名

**纯文本模式（Plain-text mode）**：
纯文本笔记的编辑形态：只做纯文本编辑，不渲染 Markdown、不提供预览 / 分屏，标题取正文首行原文。
_Avoid_: 纯文本预览、WYSIWYG

**便签（Sticky note）**：
烂笔头里纯文本（txt）笔记的统称，均可悬浮到便签悬浮窗做全局快速记录。
_Avoid_: 便签条、贴纸、sticky、便签文档

**便签悬浮窗（Sticky window）**：
承载当前悬浮便签的操作系统级独立窗口，不依附 WasmNest 主窗口。
_Avoid_: 全局浮层（壳级 `globalOverlay`）、浮球、小窗、悬浮球

**悬浮便签（Floated note）**：
当前显示在便签悬浮窗里的那一篇便签；同一时间只有一篇。
_Avoid_: 钉住、当前便签、选中的便签

**置顶（Always on top）**：
便签悬浮窗的图钉态：窗口始终位于其它窗口之上，且不随 WasmNest 主窗口隐藏。
_Avoid_: 钉住、钉死、固定

## 语音识别（speech 服务）

**识别任务（Transcription job）**：
一次「音频字节 → 文本」的请求生命周期，从 `transcribe-submit` 到终态（completed / failed / cancelled）。桌面端已取消本机识别，任务全部由远端供应商完成；OpenAI 兼容任务在提交时同步落终态，讯飞流式任务由回调 / 轮询推进。
_Avoid_: 请求、record、转写（用于任务本身）、session

**通道（Channel）**：
识别实际发生的路径。本服务当前只有 `remote`（外部供应商）；桌面端旧的 `local`（宿主 host-stt 本地推理）已退役，历史记录里仍可能出现该值。
_Avoid_: 方式、模式、mode、provider（provider 指厂商，不等同通道）

**远端识别（Remote inference）**：
音频字节交给外部供应商识别：OpenAI 兼容的 `/v1/audio/transcriptions`（HTTP multipart）或讯飞实时语音转写 RTASR（WebSocket）。桌面端不安装模型、不在宿主进程内推理；本机部署的识别能力也必须封装成独立服务后接入。
_Avoid_: 本地识别、本机推理、离线服务（offline 指无网络，不等同远端）

**远端就绪（Readiness）**：
发起识别前对远端通道的判定：启用、端点非空、模型非空、凭据齐全；讯飞另需可信系统时间。结果分 `not-enabled` / `not-configured` / `missing-credentials` / `clock-unavailable` / `ready` / `last-failed`。就绪判定不发真实请求。
_Avoid_: 回退（fallback 在本服务**不存在**）、优先级、failover

**识别分段（Segment）**：
一段连续语音的识别结果单元，带起止毫秒与 `isFinal`。v1 全部分段 `isFinal=true`（无流式）；该字段是为将来的流式预留。
_Avoid_: 句子、chunk、片段

**音频片段（Audio clip）**：
调用方交给服务的音频字节及其描述（容器格式、采样率、声道）。互调 API **只认字节**；服务只在自己的页面内用 host-audio 做诊断录音，不对外提供开麦入口。
_Avoid_: 录音（暗示已采集）、voice、audio file

## 新闻聚合（news）

**信息条（Item）**：
从某个源取回的一条内容：标题、来源、发布时间、摘要或正文引用、原文地址。它是本地副本，不是原文。
_Avoid_: 文章（原文本体在源站）、新闻、feed 条目、article

**源（Source）**：
可周期性获取信息的一类具名入口，由用户增删改并归属到圈子。取回方式由源的种类决定（订阅流、公开接口、榜单页），不由用户手写解析脚本决定。
_Avoid_: 爬虫、站点、feed（用于泛指）、订阅（指用户与源的关系时）

**圈子（Circle）**：
用户命名的兴趣分组，下挂一组源并带权重；它决定今日页按圈子筛选时的内容集合，并影响排序权重，不是内容标签。
_Avoid_: 分类、标签、频道、分组、topic
**公开源（Public source）**：
无需用户身份态即可读取的源：订阅流、公开接口、公开榜单页。
_Avoid_: 开源、open source（与开源软件混淆）、免费源

**授权源（Authorized source）**：
需要用户自备身份态（登录凭据）才能读取的源。凭据只存在本机、由用户提供；凭据失效时该源整体失败并显性报告，不降级成公开数据、不静默返回空。
_Avoid_: 私密源、登录源、账号源、private feed
