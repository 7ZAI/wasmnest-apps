# 语音识别公共服务（speech）——设计与实现口径

> **状态**：桌面端已取消本机识别（2026-12-07），双端都只提供远端通道。桌面实现已通过 core / plugin native 单测与前端类型检查；真实麦克风、真实供应商与平台 E2E 仍需在真机 / 真实宿主验证。
> **定位**：`servers/speech`——服务型 wasm（L2 内部业务），给平台内任何应用提供「音频字节 → 文本」的识别服务。
> **真源**：接口 / 权限以 `desktop/plugin.json` 与代码为准；本文档记录设计取舍与行为约定。旧版「本地 = 宿主 host-stt」的取舍已由 ADR 0015 废止。

---

## 0. 三条边界

1. **服务不提供「远程开麦」**。互调 API 只接收调用方给的音频字节；诊断录音（host-audio）只能由服务自己的页面触发，不通过互调暴露。
2. **桌面端没有本机识别**。不安装模型、不调用宿主推理能力；所有识别都经远端供应商完成（OpenAI 兼容 HTTP multipart / 讯飞 RTASR WebSocket）。即使将来需要本机引擎，也必须以独立服务的形式接入，而不是在应用内直接推理。
3. **没有通道路由与回退**。服务只使用设置中的远端供应商；未启用、端点缺失或凭据不全时显性失败，不改道、不静默上传。

---

## 1. 决策一览

| # | 决策 | 理由摘要 |
| --- | --- | --- |
| D1 | **双端仅远端**；保留 `rust/core`（纯逻辑）+ `rust/plugin`（wasm）分层 | 共享纯逻辑核便于跨端复用与单测；桌面不再依赖宿主推理能力 |
| D2 | 远端供应商固定为 OpenAI 兼容与讯飞 RTASR | OpenAI 兼容覆盖自建 / 通用供应商；讯飞提供国内可用的流式实时转写 |
| D3 | API Key 归服务持有，桌面存宿主 secret-store（`auth` 权限） | 否则「公共服务」退化成公共 HTTP 代理，权限面更大 |
| D4 | 输出 final-only；分段带 `isFinal=true` | 服务页与调用方共享同一任务视图；字段为将来预留 |
| D5 | 不缓存可用性；每次请求开始时判定一次 | 避免配置变更后的陈旧状态 |
| D6 | 远端 OpenAI 请求在**调用线程内同步完成**，任务表直接落终态 | wasm 侧没有后台任务通道；调用方需给足互调超时（§7） |
| D7 | 音频传输：远端 multipart 由 wasm 组装后经 `host-http` 的 **`bodyBase64`** 发出 | `body` 只接受字符串；`bodyBase64` 是宿主支持的二进制 JSON 字段，无需改 WIT |
| D8 | 语种：OpenAI 通道取 `remote.language`（`auto` / 2-3 字母 ISO 码）；讯飞取 `remote.xfyun.language`（`auto` / `zh` / `en`） | 两个供应商的语种词表不同，分开存避免非法值到握手阶段才失败 |
| D9 | 单次原始音频 ≤ **8 MiB**，超出报 `audio-too-large` | base64 膨胀 + wasm 内存余量 |
| D10 | 识别结果不持久化；只留元数据记录（无音频、无文本），上限 200 条 | 服务不是转写历史库；记录用于排障 |
| D11 | 诊断录音只允许服务页触发（host-audio，16 kHz 单声道归一） | 不开放「远程触发麦克风」的互调面 |
| D12 | 不做全局快捷键 / 自动粘贴（Handy 式听写产品） | 本服务是「被其他应用调用的识别能力」，不是终端听写产品 |

---

## 2. 目录结构

```
servers/speech/
├── desktop/
│   ├── plugin.json            id=com.wasmnest.speech, platform=desktop, rustLibrary=wasmnest_plugin_speech
│   ├── package.json           build → scripts/build.js（wasm32-wasip3 + Vite 单文件）
│   ├── scripts/{build.js,dev-host.js}
│   ├── vite.config.ts / vitest.config.ts / tailwind.config.js / postcss.config.js
│   ├── icon.svg
│   └── src/
│       ├── entry.ts           mountApp / mountPreview；mountContract = '1'
│       ├── views/SpeechView.vue        远端设置 / 记录 / 诊断录音
│       ├── preview/PreviewCard.vue
│       ├── composables/useSpeechService.ts
│       ├── composables/settingsForm.ts 设置表单校验（纯函数）
│       ├── i18n/{zh-CN,en,index}.ts
│       └── __tests__/{entry,settingsForm,captureLifecycle,xfyunI18n}.test.ts
└── rust/
    ├── core/                  纯逻辑核（serde / serde_json / base64 / thiserror）
    │   └── src/{lib,audio,error,request,settings,share}.rs + {xfyun,mobile}/
    └── plugin/                wasm 插件（SDK wasm feature）
        └── src/{lib,api,commands,host,jobs,records,remote,capture,settings,replay_cache}.rs + xfyun/
```

`rust/core/src/audio.rs` 负责：容器白名单（wav/mp3/m4a/webm/ogg/pcm）、8 MiB 上限、base64 编解码、WAV(PCM 16-bit) 解析与裸 PCM 包装、PCM 形状校验（16 kHz / 单声道 / 偶数长度）。
`rust/plugin/src/host.rs` 只包装 `host-audio`（采集流 / 帧环 / 电平）；桌面不再调用 `host-stt`。

---

## 3. `plugin.json` 摘要（desktop）

- 权限：`audio:capture` / `audio:io` / `auth` / `fs:read` / `fs:write` / `network:http` / `storage` / `ws:client`。
- 互调 API（12 条）：`transcribe-submit` / `transcribe-result` / `transcribe-cancel` / `settings-get` / `settings-set` / `channels-probe` / `capture-stream-start|pull|stop|cancel|retry` / `records-list`。
- 页面命令（14 条）：设置 / 分享 / 记录 / 探测 / 任务 / 诊断录音 / 缓存重试（真源 = `plugin.json.contributes.commands`）。
- `type: internal-business`；产物随宿主分发，平台主屏「服务」区可见（路由 `/speech`）。

---

## 4. 互调 API 与页面命令

### 4.1 提交（`transcribe-submit`）

```jsonc
{
  "audio": {
    "container": "wav",        // wav | mp3 | m4a | webm | ogg | pcm
    "sampleRate": 16000,       // 裸 PCM 必填；WAV 由头部提供
    "channels": 1,             // 同上
    "dataBase64": "UklGR..."   // 原始字节
  },
  "language": "auto",          // auto | zh | en（可省）
  "contextPrompt": null,       // 可选；OpenAI 兼容作为 prompt
  "callerTag": "bedcode"       // 可选；写入记录便于排障
}
```

返回：任务视图（`state` 为 `running` / `completed` / `failed`）。讯飞流式任务在提交后返回 `running`，用 `transcribe-result` 轮询；OpenAI 兼容在调用线程内同步落终态。

`preference` / `mode` 已退役：桌面没有本机通道，请求里的旧字段按未知字段忽略。

### 4.2 查询 / 取消

```jsonc
// transcribe-result
{
  "jobId": "sp-1",
  "state": "running" | "completed" | "failed" | "cancelled",
  "channel": "remote",
  "modelId": "rtasr",                 // 供应商模型名
  "language": "zh" | null,
  "text": "..." | null,               // completed 时给全文
  "segments": [ { "text": "...", "startMs": 0, "endMs": 4200, "isFinal": true } ],
  "error": { "kind": "...", "message": "..." } | null,
  "elapsedMs": 1234,
  "audioBytes": 32000
}
```

- `transcribe-result` 会推进讯飞流式会话并返回最新快照；OpenAI 兼容任务提交时已终态。
- `transcribe-cancel` 只对讯飞在途任务生效；其他任务返回 `cancelled: false`。
- 未知 job：`Err("job not found: ...")`。

### 4.3 设置 / 记录 / 探测

- `settings-get` 返回 `{ settings, hasKey, hasAppId, hasApiKey }`——**永不回传凭据明文**。
- `settings-set` 接收补丁；`apiKey` 字段缺省 = 不改、空串 = 删除、非空 = 覆盖（只写 secret-store，不进 settings blob）。
- `channels-probe` 只做**就绪判定**（启用、端点非空、模型非空、凭据齐全；讯飞另需可信系统时间），不发真实请求，避免打开页面就触网。
- `records-list` 返回最近记录（默认 50，上限 200）。

---

## 5. 设置模型

```jsonc
{
  "remote": {
    "enabled": true,
    "provider": "xfyun-rtasr",          // xfyun-rtasr | openai
    "endpoint": "wss://rtasr.xfyun.cn/v1/ws",
    "adapter": "openai-compatible",     // 仅 OpenAI 分支参与判定
    "model": "rtasr",
    "language": "auto",                 // OpenAI 兼容通道语种
    "xfyun": {
      "language": "auto"                // auto | zh | en
    }
  }
}
```

旧 blob 里的 `mode` / `local` / `local.modelId` 按未知字段忽略，读入后不再写回；不再有 `local-only` / `auto` 路由。

---

## 6. 远端通道

### 6.1 OpenAI 兼容

- 端点：`settings.remote.endpoint`（http/https，必填）。
- 传输：wasm 内组装 `multipart/form-data`（字段 `model` / 可选 `language` / 可选 `prompt` / 文件 `file`），整体编码为 base64 放入 `host-http` 请求 JSON 的 **`bodyBase64`**；宿主解码为字节后发出。
- 鉴权：`Authorization: Bearer <secret-store 中的 Key>`。
- 音频：WAV/MP3/M4A/WEBM/OGG 原样上传；裸 PCM 自动包一层 WAV 头再上传。
- 成功（2xx）：JSON 需含 `text` 或 `segments`（兼容 `startMs`/`endMs` 与秒制 `start`/`end`），归一为统一分段。
- `401/403` → `auth-failed`；`429` → `rate-limited`；`408`/`5xx` → `provider-error`；其他非 2xx → `provider-error`；非 JSON 或缺少文本 → `protocol-mismatch`。

### 6.2 讯飞 RTASR

- 桌面端点 `wss://rtasr.xfyun.cn/v1/ws`；移动端官方 `ws://` 端点。
- 握手签名使用宿主当前时间；时间不可信时报 `clock-unavailable`，不伪造时间。
- 桌面流式为边采边出字：采集帧 → PCM 分帧 → WebSocket binary 帧 → 实时文本合并（已定稿段 + 未定稿尾串）。
- 凭据：APPID（8 位）/ APIKey（32 位）。
- 失败分类经 `xfyun/error_map.rs` 映射为稳定 kind，错误消息脱敏后只留长度摘要。

---

## 7. 音频来源

1. **调用方字节**（互调 API 的唯一入口）：容器 + 采样率 + 声道 + base64 数据。
2. **诊断录音**（仅服务页）：`host-audio` 打开默认输入设备 → 宿主归一为 16 kHz 单声道 S16LE → 环形缓冲按游标拉取 → 讯飞流式会话 → `capture-stop` 时排空并创建任务。录音状态住 wasm 内存，服务页关闭 / 插件停用即回收。
3. 音频采集不进互调 API：其他应用不能远程触发本服务开麦。

---

## 8. 错误分类

| kind | 触发 | 来源 |
| --- | --- | --- |
| `audio-too-large` | 原始字节 > 8 MiB | core |
| `audio-invalid` | 容器非法 / base64 非法 / WAV 非 16-bit PCM / PCM 形状不合法 | core |
| `no-channel` | 远端通道未就绪 | core / plugin |
| `invalid-settings` | 语种非法 / 远端启用但端点、模型、适配器缺失或 scheme 不符 | core |
| `provider-not-configured` | 远端禁用 / 端点空 / 凭据未设置 | plugin |
| `auth-failed` / `rate-limited` / `provider-error` / `protocol-mismatch` / `network` | 远端 HTTP 与响应归一 | plugin |
| `capture-already-running` / `capture-not-running` / `capture-busy` | 诊断录音状态错配 | plugin |
| `clock-unavailable` | 讯飞签名所需系统时间不可信 | plugin |
| `internal` | 其他 | core / plugin |

`audio-unsupported-local` / `local-unavailable-on-mobile` 保留为历史记录与移动端分类词汇，桌面不再产生前者。

前端把 `kind` 映射到 `speech.errors.<kind>` 的 i18n 文案；宿主日志只落结构化摘要，不落音频/文本。

---

## 9. 持久化

- **设置**：`storage` 键 `speech.settings`（JSON）。
- **Key**：桌面 secret-store（`speech.remote.key` 与讯飞凭据分键），不进 settings blob、不进日志。
- **记录**：`storage` 键 `speech.records`（JSON 数组），上限 200 条，FIFO 裁剪；字段 = 任务 id / 时间 / 通道 / 模型 / 语种 / 音频字节 / 文本字符数 / 耗时 / 错误 kind / callerTag。**不存音频、不存文本**。
- 任务表住 wasm 内存，不持久化。

---

## 10. 状态与未完成项

已完成：

- 桌面端移除本机识别：设置模型、服务页、插件命令与互调 API 都不再有本地模型 / 本地推理入口。
- 远端供应商双端可用：OpenAI 兼容 HTTP multipart 与讯飞 RTASR 流式。
- 桌面端诊断录音、实时文本、失败音频缓存重试、记录与分享二维码。

未完成 / 待验证：

1. **真实供应商 / 真实麦克风 / 宿主目验 / E2E**：服务页、权限提示、录音指示与真实识别质量需在真实宿主目验。
2. **远端异步**：OpenAI 兼容任务同步执行；长音频 / 慢供应商需调用方加大互调超时。异步 job 未实现。
3. **移动端限制**：WebSocket 只支持 `ws://`；讯飞只接受 16 kHz 单声道 PCM / PCM WAV；其他容器显性报 `audio-invalid`。
4. **发布**：lib / app 的 tag 与平台 `release-manifest.json` 的同步按发布流程执行。

---

## 11. 引用

- host-audio 契约与适配器：`wasmnest-audio-engine/wit/audio.wit`、`wasmnest-desktop/src-tauri/src/plugin/audio.rs`。
- `host-http` 二进制体：`wasmnest-server-http/src/plugin_binding/egress.rs`（`bodyBase64`）。
- 平台应用登记：`useShellApps.ts` / `router/index.ts` / `plugin-build.js` / `plugin-precheck.mjs` / `release-manifest.json`。
- 相关 ADR：0007（旧本地通道，已被 0010 取代）、0009（base64 传输，已修订）、0010（host-stt 本地通道，已被 0015 废止）、0015（桌面取消本地通道）。
