# 远程服务（Remote Services）

`com.wasmnest.net-config` 是 WasmNest 的**远程能力配置中心**：把「本机如何被远程访问」的配置从各业务应用私有设置中提升为跨应用唯一真源。当前接入方式是**内网穿透（自建 relay）**；后续部署在云服务器上的服务接入与本地调用沿用同一入口。

- 插件 id：`com.wasmnest.net-config`
- 装配角色：`internal-business`（L2，先于业务应用就绪）
- 端：桌面 + 移动（Rust 为双端单产物共享 crate）

## 职责边界

- **只统一配置来源，不代业务拨号 / 暴露 / 签发配对票据**。业务仍按自己的 `tunnel:serve` / `tunnel:connect` 权限与时机调用宿主隧道原语。
- 唯一例外是**只读连通性探测**（`tunnel:probe`）：只对已保存的中继地址做一次握手 + PeerId 校验 + ping，不建 reservation、不开暴露面、不写信任。

## 数据

插件私有 KV（`storage`）：

| 键 | 内容 |
| --- | --- |
| `network.relay` | relay 寻址（`version: 1`）：地址列表 / PeerId / 本地复算指纹 / 准入 / 配额 / 导入时间 / 来源 |
| `network.wanPolicy` | 按插件 id 的「是否允许远程访问」注册表 |

损坏语义：只报错、不静默清除；只有显式移除才删键。

## 命令面

页面与互调 api 都经插件命令面读写：

- `net-config.relay.get` / `.save` / `.clear` / `.adopt` / `.probe`
- `net-config.wan-policy.get` / `.set` / `.prune`
- `net-config.status`

互调 api（`plugin.json.api`）：`relay-config` / `wan-policy` 只读；`relay-adopt` 幂等收养；`wan-register` 业务自注册（缺则建、有则不覆盖）。

## 目录

```text
servers/net-config/
├─ desktop/    桌面挂载包（Vue + wasm32-wasip3）
├─ mobile/     移动壳运行面（Vue + wasm32-unknown-unknown 组件化）
├─ shared/     双端共享纯逻辑（导入校验 / 部署文本 / wire 类型）
└─ desktop/rust/  双端单产物 Rust crate（移动经 sharedRustManifest 指向同一份）
```

## 开发与验证

```bash
# 桌面
cd servers/net-config/desktop && pnpm run test:run && pnpm run build

# 移动（依赖平台仓本地构建链）
cd servers/net-config/mobile && pnpm run test:run && pnpm run build
```

桌面端页面入口 `desktop/src/entry.ts`；移动端页面入口 `mobile/src/index.ts`。