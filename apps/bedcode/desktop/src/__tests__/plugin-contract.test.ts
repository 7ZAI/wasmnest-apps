/**
 * com.wasmnest.bedcode 工程契约测试（票 03；桌面宿主前端下沉后改写）
 *
 * 被测契约（全部是外部可见产物与边界，不测内部实现）：
 * - C1 身份一致：manifest.id / 构建脚本 PLUGIN_ID / manifest.rustLibrary /
 *   构建脚本 RUST_LIB_NAME / Cargo 包名与 crate-type 五处对齐——任一处改名而
 *   另一处未跟，宿主按目录绑定与库名解析即加载失败（票 06 改 id 时的护栏）
 * - C2 构建链收口：Rust 侧只经仓库共享配置取 target 与 pinned toolchain，
 *   脚本不得自带 `wasm32-wasip3` / `RUSTUP_TOOLCHAIN` 字面量（D2「沿用同一份配置」）
 * - C3 入口契约（下沉改写）：bootstrap 入口（main.ts）+ app 直连上下文形状 +
 *   静态路由表——取代旧「activate/deactivate + 贡献面注册」形态
 * - C4 退役锁（D8 fail-visible）：插件运行时回接 needle 零命中 +
 *   `plugin_invoke` 只经 app 命令通道 + `/plugins` `/shell` 路由不存在
 * - C5 静态侧边栏菜单表与设置分组表（D3/D4）：路由/顺序/文案 key 单表断言
 * - C6 前端调用面与后端/文案同源：命令分派臂、文案 key（宿主机制 + app 域
 *   两个消息集）、旧命令 id 不残留
 */

import { describe, it, expect, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import router, { DEFAULT_ROUTE } from '@/router'
import { messages } from '@/i18n'
import { mechanismZhCN, mechanismEn } from '@/i18n/mechanism'
import { createAppContext } from '@/appContext'
import { COMMANDS } from '@/commands'
import { sidebarMenuItems, MENU_ORDERS } from '@/composables/useSidebarMenu'
import { settingsSections, SECTION_ORDERS } from '@/composables/useSettingsSections'

// happy-dom 下 import.meta.url 不是 file: 协议，无法 fileURLToPath；
// vitest 以 app 工程根为 cwd（独立 vitest.config.ts），PLUGIN_ROOT = cwd
const PLUGIN_ROOT = resolve(process.cwd())
const manifest = JSON.parse(readFileSync(resolve(PLUGIN_ROOT, 'plugin.json'), 'utf-8'))
const buildScript = readFileSync(resolve(PLUGIN_ROOT, 'scripts/build.js'), 'utf-8')
const cargoToml = readFileSync(resolve(PLUGIN_ROOT, 'rust/Cargo.toml'), 'utf-8')

/** 剔除注释后的代码正文（needle 只约束可执行代码——注释里说明「旧机制已退役」是合法文档） */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

/** 前端源码清单（排除测试自身；代码正文剔除注释，避免断言里的正则字面量自匹配） */
function frontendSources(): { file: string; code: string }[] {
  const srcDir = resolve(PLUGIN_ROOT, 'src')
  return readdirSync(srcDir, { recursive: true })
    .map((p) => String(p))
    .filter((p) => /\.(ts|vue)$/.test(p) && !p.includes('__tests__'))
    .map((p) => ({ file: p, code: stripComments(readFileSync(join(srcDir, p), 'utf-8')) }))
}

/** 消息树全部叶子 key（机制文案 + app 域消息两个集合的并集） */
function flattenKeys(node: unknown, prefix: string, out: Set<string>): void {
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    for (const [key, value] of Object.entries(node)) {
      flattenKeys(value, prefix ? `${prefix}.${key}` : key, out)
    }
  } else if (prefix) {
    out.add(prefix)
  }
}

const DECLARED_MESSAGE_KEYS = new Set<string>()
flattenKeys(messages['zh-CN'], '', DECLARED_MESSAGE_KEYS)
flattenKeys(mechanismZhCN, '', DECLARED_MESSAGE_KEYS)

describe('C1 工程身份五处一致', () => {
  it('manifest id 与构建脚本 PLUGIN_ID、默认产物目录与 --out 语义一致', () => {
    expect(manifest.id).toBe('com.wasmnest.bedcode')
    expect(buildScript).toContain(`const PLUGIN_ID = 'com.wasmnest.bedcode'`)
    // G2（宿主运行时可分发化）：默认产物写**本仓** `.build/plugins`，写平台宿主 resources
    // 必须显式 `--out`。落点刻意不在 vite outDir（dist）内——dist 每次前端构建都被清空，
    // 产物落在里面等于每构建一次就自己删掉自己。
    expect(buildScript).toContain("const DEFAULT_PLUGINS_DIR = join('.build', 'plugins')")
    expect(buildScript).toContain(
      'const PLUGINS_DIR = resolve(ROOT, OUT_DIR_ARG || DEFAULT_PLUGINS_DIR)',
    )
    expect(buildScript).toContain('const RESOURCES_DIR = resolve(PLUGINS_DIR, PLUGIN_ID)')
    // 构建链不得再引平台仓路径解析器（platform-paths 只留给 CI / 平台集成脚本，见 G2 导入锁）
    expect(buildScript).not.toContain('platform-paths')
    expect(buildScript).not.toContain('desktopHostResourcesDir')
    expect(buildScript).not.toContain('../../../../../wasmnest')
  })

  it('rustLibrary 与构建脚本 RUST_LIB_NAME 与 Cargo 包名一致', () => {
    expect(manifest.rustLibrary).toBe('bedcode_plugin_terminal_session')
    expect(buildScript).toContain(`const RUST_LIB_NAME = 'bedcode_plugin_terminal_session'`)
    expect(cargoToml).toContain('name = "bedcode-plugin-terminal-session"')
  })

  it('产物形态：full + cdylib（wasip3 直出 Component），sandbox 字段已退役', () => {
    expect(manifest.pluginType).toBe('full')
    // `sandbox` 已退役（审计票 06 裁决 2）：前端不做隔离，安全边界只在 Rust 端与 WASM 端。
    // 产物 manifest 不得再声明它——否则等于把「沙箱模式」重新写成安全承诺
    expect('sandbox' in manifest).toBe(false)
    // main 字段：宿主前端整体下沉后 lib 产物（dist/index.js）在桌面端退役（D2），
    // 该字段是 manifest schema 必填位的遗留值（Rust 侧不消费前端产物），保留不改
    expect(manifest.main).toBe('index.js')
    expect(cargoToml).toContain('crate-type = ["cdylib"]')
  })

  it('权限与 api/commands 声明面（八域权限 + 廿九项 api + 任务域/Agent管理命令族）', () => {
    // 权限清单与 D2 能力映射一一对应（auth / peer / storage / connection:read /
    // session:read / pty:* / ui:* / broadcast / fs:* / network:http / process:run /
    // task:run / terminal:input / timer:schedule / ws:server / app:path /
    // audio:capture（终端语音输入采集））。
    // 清单按 manifest-gen 的排序口径（ASCII 升序）落定：release 构建路径会重排，
    // 人工写成别的顺序即「构建一次即 git dirty」的漂移。
    expect(manifest.permissions).toEqual([
      // Agent 管理域（原 agent-hub 并入）：Node 引导经 host-app register-path
      'app:path',
      // 终端语音输入：host-audio 麦克风采集（仅用户按下语音按钮期间持有）
      'audio:capture',
      // 采集状态与帧环读取（停止阶段拉空音频）
      'audio:io',
      'auth',
      'broadcast',
      'connection:read',
      // Agent 管理域（原 agent-hub 并入）：工作目录/用量来源/技能本地导入选取框
      'fs:pick',
      'fs:read',
      'fs:write',
      'network:http',
      'peer',
      'process:run',
      // 排序形态 = manifest-gen 的 `[...permissions].sort()`（生成物口径）：
      // pty:io 必在 pty:spawn 前，重建产物即归一
      'pty:io',
      'pty:spawn',
      'session:read',
      'storage',
      'task:run',
      'terminal:input',
      'timer:schedule',
      // T06/T07：host-tunnel 服务端原语（expose / unexpose / issue-pairing-ticket）。
      // 桌面是被访问方，不声明 tunnel:connect（声明即越权）。
      'tunnel:serve',
      'ui:input',
      'ui:settings',
      'ui:sidebar',
      // 内嵌 worker（符号大纲）提交 job
      'worker:run',
      'ws:server',
    ])
    expect(manifest.api).toEqual([
      'com.wasmnest.bedcode.pairing-code-generate',
      'com.wasmnest.bedcode.pairing-code-status',
      'com.wasmnest.bedcode.pairing-code-verify',
      'com.wasmnest.bedcode.pairing-code-clear',
      'com.wasmnest.bedcode.qr-code-generate',
      'com.wasmnest.bedcode.qr-code-status',
      'com.wasmnest.bedcode.qr-code-verify',
      'com.wasmnest.bedcode.qr-code-clear',
      'com.wasmnest.bedcode.trust-list',
      'com.wasmnest.bedcode.trust-revoke',
      'com.wasmnest.bedcode.consent-decide',
      'com.wasmnest.bedcode.config-list',
      'com.wasmnest.bedcode.config-upsert',
      'com.wasmnest.bedcode.config-delete',
      'com.wasmnest.bedcode.quick-actions-import',
      'com.wasmnest.bedcode.auth-records-import',
      'com.wasmnest.bedcode.devices-list',
      'com.wasmnest.bedcode.history-list',
      'com.wasmnest.bedcode.connection-touch',
      'com.wasmnest.bedcode.connection-close',
      // v32（ADR 0031）：组合式认证原语 `auth-method-invoke` 的转发目标——宿主
      // `invoke_auth_method` 按 `format!("{}.auth-grant", center_owner)` 组装请求 topic，
      // 「未声明 api 不可调」门禁会直接拒掉它。**必须**在此声明，否则其他插件的
      // 组合式认证调用会在总线门禁处静默失败（无声明 = 没有 API 面）
      'com.wasmnest.bedcode.auth-grant',
      'com.wasmnest.bedcode.session-create',
      'com.wasmnest.bedcode.session-restart',
      'com.wasmnest.bedcode.session-remove',
      'com.wasmnest.bedcode.session-rename',
      'com.wasmnest.bedcode.session-resize',
      'com.wasmnest.bedcode.annotate',
      'com.wasmnest.bedcode.devices-connect-list',
      // 会话引擎下沉 P1：登记域读取面（宿主窄转发层真源切换时的取数口，形状 = SessionInfoView）
      'com.wasmnest.bedcode.session-list',
      'com.wasmnest.bedcode.session-get',
      // 会话引擎下沉 P1-b：停止（登记 Stopping + host-pty.kill）与输入写入
      'com.wasmnest.bedcode.session-close',
      'com.wasmnest.bedcode.session-input',
      // 票 08（websocket 业务下沉）：一次性历史快照（宿主不再直读会话输出环）
      'com.wasmnest.bedcode.session-history',
      // 票 09b：WS 会话控制词表分派（宿主 /ws/event SessionControl 的声明式路由接线）
      'com.wasmnest.bedcode.session-ws-control',
    ])
    // 桥接锚点：宿主 auth_center 以 trust-list 探活（配对 / trust / policy 同一桥接门），
    // 改名即两侧失联（永久静默降级）
    expect(manifest.api).toContain('com.wasmnest.bedcode.trust-list')
    // 消费方契约：file-transfer 经互调消费这两条（未声明 api 不可调，缺一即整片被拒）
    expect(manifest.api).toContain('com.wasmnest.bedcode.consent-decide')
    // manifest.api 与 Rust trait 的 `#[api(...)]` 声明同源（宏在编译期比对，
    // 此处守「源码在但清单漏项」这一侧，避免宿主按旧清单调用）
    const apiDeclarations = readFileSync(
      resolve(PLUGIN_ROOT, 'rust/src/entry/contract/mod.rs'),
      'utf-8',
    )
    for (const api of manifest.api as string[]) {
      const short = api.replace('com.wasmnest.bedcode.', '')
      expect(apiDeclarations, `trait 缺 #[api("${short}")]`).toContain(`#[api("${short}")]`)
    }
    // 命令面声明与后端 dispatch 分支同源（缺 declaration 的命名）
    expect(manifest.contributes.commands.map((c: { id: string }) => c.id)).toEqual([
      'session.status',
      'session.trust.list',
      'session.trust.revoke',
      'session.consent.decide',
      'session.config.list',
      'session.config.upsert',
      'session.config.delete',
      'session.create',
      'session.close',
      'session.list',
      'session.get',
      'session.input',
      'session.environment.wsl-distros',
      'session.action.restart',
      'session.action.remove',
      'session.action.rename',
      'session.action.resize',
      'session.output.pull',
      'session.output.ack',
      'session.output.watermarks',
      'session.annotate',
      'session.voice.probe',
      'session.voice.start',
      'session.voice.stop',
      'session.voice.cancel',
      'session.voice.status',
      'session.voice.preview',
      'session.voice.retry',
      'session.devices.connect-list',
      'session.devices.paired-list',
      'session.devices.revoke',
      'session.devices.history-list',
      'session.devices.history-clear',
      'session.pairing.generate',
      'session.pairing.status',
      'session.pairing.clear',
      'session.qr.generate',
      'session.qr.info',
      'session.qr.clear',
      'session.tunnel.prepare',
      'session.tunnel.status',
      'session.tunnel.unexpose',
      'session.network.info',
      'session.settings.ttl.get',
      'session.settings.ttl.set',
      'session.auth.rotate-key',
      'session.auth.center-status',
      'task.cleanup-project-hooks',
      'task.get-status',
      'task.history-list',
      'task.history-stats',
      'task.log-session',
      'task.running-sessions',
      'task.set-platform',
      'task.set-auto-mode',
      'task.session-settings',
      'task.supported-agents',
      'task.session-configs',
      'task.config-queues-list',
      'task.config-queue-start',
      'task.config-queue-set-auto',
      'task.targets',
      'task.preset-list',
      'task.preset-create',
      'task.preset-delete',
      'task.preset-update',
      'task.preset-enqueue',
      'task.preset-enqueue-queue',
      'task.queue-list',
      'task.queue-add',
      'task.create-and-enqueue',
      'task.queue-cancel',
      'task.queue-remove',
      'task.queue-clear',
      'task.queue-update',
      'task.queue-reorder',
      // 票 16：定时任务域（scheduled）四条
      'task.scheduled-list',
      'task.scheduled-create',
      'task.scheduled-delete',
      'task.scheduled-reset',
      // T18：网络配置中心消费面（只读投影 + 迁移状态）
      'session.relay.config',
      'session.relay.migration',
      // Agent 管理域（原 agent-hub 并入）：hub/mod.rs 分派臂逐条对应；
      // `agent.add/remove-usage-source-path` 为并入时补齐的漏声明（旧 agent-hub
      // manifest 未登记但路由在，生产不可调）
      // ADR 0003 / issue #23：项目容器命令面（新能力只进 project.* / run.*；
      // session.* 冻结为运行的兼容投影，不再新增）
      'project.create',
      'project.file-content',
      'project.file-diff',
      'project.file-stat',
      'project.file-tree',
      'project.get',
      'project.git-log',
      'project.git-status',
      'project.list',
      'project.open',
      'project.pick-dir',
      'project.remove',
      'project.rename',
      'code.outline',
      'code.definition',
      'run.agent.options',
      'run.agent.set',
      'run.events',
      'run.diagnostics',
      'run.list',
      'run.send',
      'run.start',
      'agent.add-custom-source',
      'agent.add-usage-source',
      'agent.add-usage-source-path',
      'agent.apply-mirror',
      'agent.apply-provider',
      'agent.bootstrap-env',
      'agent.cancel-bootstrap',
      'agent.cancel-run',
      'agent.check-updates',
      'agent.clear-usage-data',
      'agent.delete-preset',
      'agent.delete-skill',
      'agent.describe-install',
      'agent.detect',
      'agent.distribute-skill',
      'agent.fetch-models',
      'agent.get-backup-plan',
      'agent.get-bootstrap-state',
      'agent.get-install-state',
      'agent.get-providers-state',
      'agent.get-resume-command',
      'agent.get-restore-plan',
      'agent.get-run-output',
      'agent.get-skills-state',
      'agent.get-state',
      'agent.get-usage-state',
      'agent.get-usage-stats',
      'agent.import-presets',
      'agent.import-providers',
      'agent.import-skill',
      'agent.install',
      'agent.install-github-skill',
      'agent.list-agents',
      'agent.list-usage-sessions',
      'agent.list-usage-sources',
      'agent.pick-backup-dir',
      'agent.pick-restore-file',
      'agent.pick-source-dir',
      'agent.read-skill',
      'agent.read-usage-session',
      'agent.remove-custom-source',
      'agent.remove-env',
      'agent.remove-usage-source',
      'agent.remove-usage-source-path',
      'agent.request-auth',
      'agent.restore-npmrc',
      'agent.run-backup',
      'agent.run-restore',
      'agent.save-preset',
      'agent.save-skill',
      'agent.scan-skills',
      'agent.scan-usage',
      // skills.sh 联网搜索（Skills 分区搜索行）
      'agent.search-skills',
      'agent.speed-test',
      'agent.uninstall',
      // ACP 结构化运行（Codex / Claude）：探测 / 安装 / 总开关
      'agent.acp.state',
      'agent.acp.install',
      'agent.acp.set-enabled',
      // Agent 编排（v1）：命令面 + 宿主定时器回调（manifest_gen 以 invoke_command
      // 匹配臂为准；这里锁 declaration 顺序与 Rust 分派面同步）
      'agent.profile.list',
      'agent.profile.create',
      'agent.profile.update',
      'agent.profile.delete',
      'agent.profile.usage',
      'agent.profile.options',
      'orchestration.meta',
      'orchestration.list',
      'orchestration.get',
      'orchestration.create',
      'orchestration.create-task',
      'orchestration.plan',
      'orchestration.update-plan',
      'orchestration.approve',
      'orchestration.start',
      'orchestration.pause',
      'orchestration.resume',
      'orchestration.cancel',
      'orchestration.delete',
      'orchestration.retry-node',
      'orchestration.skip-node',
      'orchestration.events',
      'orchestration.command-status',
      'orchestration.inbox',
      'orchestration.gate-answer',
      'orchestration.set-gate-policy',
      'orchestration.rollup',
      'orchestration.explain',
      'orchestration.set-limits',
      'orchestration.set-scheduling',
      'orchestration.checkpoint-list',
      'orchestration.checkpoint-diff',
      'orchestration.checkpoint-rollback',
      'orchestration.worktree-list',
      'orchestration.worktree-diff',
      'orchestration.worktree-clean',
      'orchestration.worktree-merge',
    ])
    // ABI v29（HTTP 路由代码注册下沉）：manifest `contributes.httpEndpoints` 静态声明面
    // 已退役（用户裁定 ④：不通过声明配置路由，插件代码运行时注册）。
    // 新单一事实源 = `rust/src/entry/http/routes.rs` 的 ROUTES 表（内部端点段 + host 别名 +
    // 档位；宿主侧契约由 http_routes.rs 自身测试锁：自洽 / none 档可交代 / 别名与旧
    // 网关表逐字一致）。此处守「退役面不得复燃 + 分派源在 Rust」两侧。
    expect(manifest.contributes.httpEndpoints).toBeUndefined()
    const httpRoutesSource = readFileSync(
      resolve(PLUGIN_ROOT, 'rust/src/entry/http/routes.rs'),
      'utf-8',
    )
    expect(httpRoutesSource).toContain('pub const ROUTES: &[HttpRouteDecl]')
    // ROUTES 表必须覆盖旧静态清单的内部段（业务 10 + 任务 17；认证 7 条已随
    // 认证中心迁出，issue #6 切换），并新增 sessions REST 7 + terminal-bg 1
    for (const endpoint of [
      'configs',
      'quick-actions',
      'file-tree',
      'file-tree-children',
      'file-content',
      'diff-tree',
      'file-diff',
      'git/branches',
      'git/status',
      'git/checkout',
      'task-status',
      'session-mode',
      'session-settings',
      'task-history/current',
      'task-history/list',
      'supported-agents',
      'task-queue/add',
      'task-queue/remove',
      'task-queue/list',
      'task-queue/clear',
      'task-queue/update',
      'task-queue/reorder',
      'task-queue/cancel',
      'scheduled-jobs/create',
      'scheduled-jobs/list',
      'scheduled-jobs/remove',
      'scheduled-jobs/reset',
    ]) {
      expect(httpRoutesSource, `http_routes::ROUTES 缺内部段 ${endpoint}`).toContain(
        `"${endpoint}"`,
      )
    }
    // 认证七条必须**不在**本插件路由表里（否则与认证中心抢全局唯一的 host 别名）
    for (const endpoint of [
      'auth/pairing',
      'auth/verify',
      'auth/qr-connect',
      'auth/reauth',
      'auth/biometric-challenge',
      'auth/biometric-verify',
      'auth/biometric-bind',
    ]) {
      expect(
        httpRoutesSource,
        `auth 端点已迁至认证中心，不得残留在 ROUTES: ${endpoint}`,
      ).not.toContain(`"${endpoint}"`)
    }
    // 免凭证档位（none）只剩环回 hook 两条 + terminal-bg（CSS 无凭证）
    for (const endpoint of ['task-status', 'session-mode', 'terminal-bg']) {
      // 每条 none 档声明都要能在这份源码里找到（`"auth": NONE` 形态），否则即 401 漂移
      expect(httpRoutesSource).toContain(`"${endpoint}"`)
    }
    // sessions REST 模板别名与 terminal-bg 必须在册（移动端 URL 锚点）
    expect(httpRoutesSource).toContain('"/api/sessions"')
    expect(httpRoutesSource).toContain('"/api/sessions/{id}/stop"')
    expect(httpRoutesSource).toContain('"/static/terminal-bg"')
  })
})

describe('C2 构建链收口到共享配置', () => {
  /** 去注释后的脚本正文：护栏只约束可执行代码，注释里说明 target 名称不受限 */
  const buildCode = buildScript
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')

  it('从仓库共享配置引入 WASM_TARGET / wasip3CargoEnv', () => {
    // import 块内允许夹带其他共享配置项（如 WASM_TARGET_DIR），但必需的两个名字与
    // 「来自仓库单一真源」这两点不能变——2026-09-26 target 目录治理新增
    // WASM_TARGET_DIR，import 因此变多行且中间多一个名字，原先的相邻断言会误红
    expect(buildScript).toMatch(
      /import\s*\{[^}]*\bWASM_TARGET\b[^}]*\bwasip3CargoEnv\b[^}]*\}\s*from\s*'[^']*plugin-wasm-config\.mjs'/,
    )
    expect(buildCode).toContain('cargo build --target ${WASM_TARGET}')
  })

  it('产物落点也走共享配置（不写死 per-crate target 路径）', () => {
    // wasm 应用共享 target 目录：构建参数与产物路径都取自共享配置；脚本内不得出现
    // crate 根的 `rust/target/...` 字面量（否则绕开共享目录，重复编译依赖图）
    expect(buildScript).toMatch(/import\s*\{[^}]*\bWASM_TARGET_DIR\b[^}]*\}/)
    expect(buildCode).toContain('--target-dir ${WASM_TARGET_DIR}')
    expect(buildCode).not.toContain('rust/target/')
  })

  it('app 代码不自带 target 与 toolchain 字面量（漂移即红）', () => {
    expect(buildCode).not.toMatch(/wasm32-/)
    expect(buildCode).not.toContain('RUSTUP_TOOLCHAIN')
    expect(buildCode).not.toContain('nightly-')
  })
})

/** 测试用挂载环境（命令/存储经 mock 桩；页面注入契约逐字验证） */
function makeEnv(overrides: Partial<Parameters<typeof createAppContext>[0]> = {}) {
  return {
    appId: 'com.wasmnest.bedcode',
    mountContract: '1',
    invoke: vi.fn(async () => ({ ui: { terminal_font_size: 14, terminal_letter_spacing: 0 } })),
    appInvoke: vi.fn(async () => ({})),
    appStorageGet: vi.fn(async () => undefined),
    appStorageSet: vi.fn(async () => {}),
    appStorageDelete: vi.fn(async () => {}),
    locale: 'zh-CN',
    theme: 'dark',
    // 宿主传入的应用内路由（默认落地面；用户裁定：首页即 Agent Hub 概览）
    initialRoute: '/agents',
    ...overrides,
  }
}

describe('C3 入口契约（挂载包形态：mountApp + 直连上下文 + 内存路由）', () => {
  it('app 直连上下文提供与旧 PluginContext 同形的取数面', () => {
    const ctx = createAppContext(makeEnv()) as any
    expect(ctx.id).toBe('com.wasmnest.bedcode')
    // 命令通道：execute 走 app 命令通道（无前端 handler 注册表）
    expect(typeof ctx.commands.execute).toBe('function')
    // i18n：t 自动补 com.wasmnest.bedcode.* 命名空间（D5 静态化）
    expect(ctx.i18n.t('session.sidebar.title')).toBe('终端会话')
    expect(ctx.i18n.t('session.sidebar.title', {})).toBe('终端会话')
    // 机制文案（错误信封 errors.*）经顶层 key 直查（app 自持机制副本，不再带宿主壳文案）
    expect(ctx.i18n.getI18n().global.t('errors.host.internal')).toBe('操作未完成，请稍后重试')
    // 存储 / 事件 / 窗口原语四件在场
    expect(typeof ctx.storage.get).toBe('function')
    expect(typeof ctx.storage.set).toBe('function')
    expect(typeof ctx.events.on).toBe('function')
    expect(typeof ctx.session.openTerminal).toBe('function')
    expect(typeof ctx.session.closeTerminal).toBe('function')
    expect(typeof ctx.session.isTerminalOpen).toBe('function')
    expect(typeof ctx.session.predictTerminalSize).toBe('function')
    // 贡献面注册 / http 端点注册随插件运行时退役，不得提供
    expect(ctx.ui).toBeUndefined()
    expect(ctx.http).toBeUndefined()
  })

  it('静态路由表：菜单项 + 诊断/深链页 + not-found 兜底（内存路由，宿主 history 归宿主）', () => {
    const routes = router.getRoutes()
    const byName = new Map(routes.map((r) => (r.name ? [r.name, r] : [null, r])))
    // 菜单页（D3 静态表）
    expect(byName.get('pairing')?.path).toBe('/pairing')
    // 项目（ADR 0003：一级容器）+ 项目工作台（id = 项目 id）
    expect(byName.get('projects')?.path).toBe('/projects')
    expect(byName.get('project-workbench')?.path).toBe('/projects/:id')
    // 终端会话面已于 2026-11-06 停用（路由整条注释保留以便回滚）；宿主落地目录
    // 仍登记 `/sessions`，app 侧显式重定向到落地页（首页 = Agent Hub 概览）
    expect(byName.get('sessions')).toBeUndefined()
    expect(byName.get('sessions-legacy')?.redirect).toBe('/agents')
    // Agent 管理域（原 agent-hub 并入）
    expect(byName.get('agents')?.path).toBe('/agents')
    // Agent 编排（v1）：列表 + 详情
    expect(byName.get('orchestrations')?.path).toBe('/orchestrations')
    expect(byName.get('orchestration-detail')?.path).toBe('/orchestrations/:id')
    expect(byName.get('tasks')?.path).toBe('/tasks')
    expect(byName.get('settings')?.path).toBe('/settings')
    // 诊断页（URL 直达不进导航）
    expect(byName.get('server')?.path).toBe('/server')
    // 深链页
    expect(byName.get('history')?.path).toBe('/history')
    expect(byName.get('terminal-window')?.path).toBe('/terminal-window/:id')
    expect(byName.get('terminal-window')?.meta.bareWindow).toBe(true)
    // 默认落地 = Agent Hub（用户裁定：首页即 Agent Hub 的「概览」分区；
    // 宿主 '/' 壳主屏由宿主路由表承载）
    const root = routes.find((r) => r.path === '/')
    expect(root?.redirect).toBe('/agents')
    expect(DEFAULT_ROUTE).toBe('/agents')
    // 遗留深链：/settings/authorization 显性重定向到 /settings（授权管理归宿主 /sys/perms）
    expect(byName.get('settings-authorization-legacy')?.redirect).toBe('/settings')
    // not-found 兜底在位（D3 fail-visible）
    expect(byName.get('not-found')).toBeTruthy()
  })

  it('挂载入口（entry.ts）导出 mountApp 契约主干（宿主 useAppMount 装载）', () => {
    const entry = stripComments(readFileSync(resolve(PLUGIN_ROOT, 'src/entry.ts'), 'utf-8'))
    // 契约：export mountApp + unmount/setRoute/setLocale 句柄
    expect(entry).toContain('export async function mountApp(')
    expect(entry).toContain("app.provide('pluginContext'")
    expect(entry).toContain('app.mount(root)')
    expect(entry).toContain('unmount()')
    expect(entry).toContain('setRoute(')
    // 旧插件生命周期导出 / 共享运行时全局不得残留
    expect(entry).not.toContain('pluginLoader')
    expect(entry).not.toContain('setupSharedRuntime')
    expect(entry).not.toContain('__WASMNEST_SHARED__')
    // 本包自带依赖（无外部化）——vite 构建不再依赖宿主全局
    expect(readFileSync(resolve(PLUGIN_ROOT, 'vite.config.ts'), 'utf-8')).not.toContain(
      'wasmnestPlugin()',
    )
    // 挂载契约版本（宿主 MOUNT_CONTRACT 比对；分发化后版本不再天然一致）
    expect(entry).toContain('mountContract: string')
    expect(entry).toContain("export const mountContract = '1'")
  })
})

describe('C4 退役锁（D8 fail-visible：插件运行时回接零命中）', () => {
  /** D8 锁 1：插件运行时回接 needle（贡献面注册 / loader / 共享运行时全局） */
  const NEEDLES: { name: string; pattern: RegExp }[] = [
    { name: '宿主插件模块别名 @/plugin/', pattern: /@\/plugin\// },
    { name: 'pluginLoader', pattern: /pluginLoader/ },
    { name: 'registerSidebarPanel', pattern: /registerSidebarPanel/ },
    { name: 'registerPage', pattern: /registerPage\b/ },
    { name: 'registerSettingsSection', pattern: /registerSettingsSection/ },
    { name: 'registerTerminalToolbarItem', pattern: /registerTerminalToolbarItem/ },
    { name: '共享运行时全局 __WASMNEST_SHARED__', pattern: /__WASMNEST_SHARED__/ },
    { name: 'SDK getRouter（宿主共享 router 读取）', pattern: /getRouter/ },
  ]

  for (const needle of NEEDLES) {
    it(`源码零命中：${needle.name}`, () => {
      const hits = frontendSources()
        .filter((f) => needle.pattern.test(f.code))
        .map((f) => f.file)
      expect(hits, `回接插件运行时的文件: ${hits.join(', ')}`).toEqual([])
    })
  }

  it('plugin_invoke 不在 app 前端出现（命令通道经宿主 env.appInvoke 注入，app 零直调）', () => {
    const hits = frontendSources()
      .filter((f) => /plugin_invoke/.test(f.code))
      .map((f) => f.file)
    expect(
      hits,
      `app 前端直调 plugin_invoke 的文件（应经 env.appInvoke）: ${hits.join(', ')}`,
    ).toEqual([])
    // 防空转：env 适配层在场（appContext 的 commands.execute 走 env.appInvoke）
    const ctx = createAppContext(makeEnv() as any) as any
    expect(typeof ctx.commands.execute).toBe('function')
  })

  it('D8 锁 2：/plugins 与 /shell 路由不存在（退役面 fail-visible）', () => {
    for (const route of router.getRoutes()) {
      expect(route.path.startsWith('/plugins')).toBe(false)
      expect(route.path.startsWith('/shell')).toBe(false)
      expect(route.path.startsWith('/plugin/')).toBe(false)
    }
  })
})

describe('C5 静态侧边栏菜单表与设置分组表（D3/D4）', () => {
  it('侧边栏 = 静态表：六项（终端会话已停用）、顺序槽位、路由与路由表一一对应', () => {
    expect(sidebarMenuItems.map((i) => i.id)).toEqual([
      'agents',
      'projects',
      'orchestrations',
      'tasks',
      'pairing',
      'settings',
    ])
    // sessions 槽位（200）保留在常量里但表中无项：2026-11-06 停用终端会话面
    expect(sidebarMenuItems.map((i) => i.order)).toEqual([100, 190, 207, 210, 9000, 9999])
    expect(sidebarMenuItems.map((i) => i.path)).toEqual([
      '/agents',
      '/projects',
      '/orchestrations',
      '/tasks',
      '/pairing',
      '/settings',
    ])
    // 槽位常量即表内 order（改常量不改表 = 漂移，锁同值）
    expect(MENU_ORDERS).toEqual({
      agents: 100,
      projects: 190,
      sessions: 200,
      orchestrations: 207,
      tasks: 210,
      pairing: 9000,
      settings: 9999,
    })
    // 菜单路径全部命中路由表（静态表与静态路由互为真源）
    const paths = new Set(router.getRoutes().map((r) => r.path))
    for (const item of sidebarMenuItems) {
      expect(paths.has(item.path), `菜单 ${item.id} 的路由 ${item.path} 不在路由表`).toBe(true)
    }
    // 菜单 key 一律为 app 域相对键（渲染处经 useAppI18n 补命名空间）
    // 首项 = Agent Hub（hub.* 键随 i18n 三件套并入）
    expect(sidebarMenuItems[0].labelKey).toBe('hub.sidebar.title')
    // 项目是一级容器（ADR 0003）
    expect(sidebarMenuItems[1].labelKey).toBe('project.sidebar.title')
    expect(sidebarMenuItems[2].labelKey).toBe('orchestration.sidebar.title')
    expect(sidebarMenuItems[3].labelKey).toBe('task.historyTitle')
    // 设备配对下移至设置之上（倒数第二项）
    expect(sidebarMenuItems[4].labelKey).toBe('pairing.sidebar.title')
    expect(sidebarMenuItems[5].labelKey).toBe('sidebar.settings')
  })

  it('设置分组 = 静态表：业务七分组、order 升序、带标题 key（平台分组归宿主系统页）', () => {
    const sorted = [...settingsSections].sort((a, b) => a.order - b.order)
    expect(sorted.map((s) => s.key)).toEqual([
      'appearance',
      'pairing',
      'relay',
      'linkCrypto',
      'voice',
      'session',
      'appUpdate',
    ])
    expect(sorted.map((s) => s.order)).toEqual([100, 200, 250, 300, 350, 400, 500])
    // 业务分组携带标题 key（仅正文组件，外壳由设置页统一渲染）
    expect(sorted[0].titleKey).toBe('appearance.settings.title')
    expect(sorted[1].titleKey).toBe('pairing.settings.title')
    expect(sorted[2].titleKey).toBe('relay.title')
    expect(sorted[3].titleKey).toBe('linkCrypto.title')
    expect(sorted[4].titleKey).toBe('voice.settings.title')
    expect(sorted[5].titleKey).toBe('session.settings.title')
    expect(sorted[6].titleKey).toBe('settings.appUpdate.title')
    expect(SECTION_ORDERS).toEqual({
      appearance: 100,
      pairing: 200,
      relay: 250,
      linkCrypto: 300,
      voice: 350,
      session: 400,
      appUpdate: 500,
    })
  })
})

describe('C6 前端调用面与后端/文案同源（票 17）', () => {
  // 分派实现已按域下沉到 dispatch/*，不再能靠单个文件的缩进正则解析。单一真源
  // 改为 command_surface 的命令常量；解析失败必须显性报错，不得空集通过。
  const surfaceIds = new Set<string>()
  const surfaceDir = resolve(PLUGIN_ROOT, 'rust/src/entry/command_surface')
  for (const file of readdirSync(surfaceDir)) {
    if (!file.endsWith('.rs')) continue
    const source = readFileSync(resolve(surfaceDir, file), 'utf-8')
    for (const m of source.matchAll(/const [A-Z0-9_]+: &str = "([^"]+)";/g)) {
      const id = m[1]
      // 退役线（`apps-vX.Y.Z`）与命令 id 同形解析，但不在命令面上。
      if (id.startsWith('apps-v')) continue
      surfaceIds.add(id)
    }
  }

  it('前端引用的命令常量都在生成表与 Rust 命令面里（改名/漏臂即红）', () => {
    // 命令调用统一走生成表常量后，不能再靠解析调用点的字符串字面量。这里从代码里
    // 收集 `COMMANDS.<KEY>` 引用：键必须存在于生成物，解析出的 id 必须存在于 Rust
    // 命令面——任何一侧改名漏跟都会在这里点名。
    expect(
      surfaceIds.size,
      'command_surface 常量解析失败（常量形态变了要同步改本用例）',
    ).toBeGreaterThan(100)
    const called = new Set<string>()
    const unknownKeys: string[] = []
    for (const { code } of frontendSources()) {
      for (const m of code.matchAll(/COMMANDS\.([A-Z0-9_]+)/g)) {
        const id = COMMANDS[m[1] as keyof typeof COMMANDS]
        if (typeof id === 'string') called.add(id)
        else unknownKeys.push(m[1])
      }
    }
    expect(unknownKeys, `引用了生成表中不存在的命令常量: ${unknownKeys.join(', ')}`).toEqual([])
    expect(called.size).toBeGreaterThan(20)
    const dangling = [...called].filter((id) => !surfaceIds.has(id))
    expect(dangling, `前端调用了后端不存在的命令: ${dangling.join(', ')}`).toEqual([])
  })

  it('前端 t() 用到的每个文案 key 都在两语言表里（机制集 + app 域集）', () => {
    const used = new Set<string>()
    for (const { code } of frontendSources()) {
      for (const m of code.matchAll(/(?:^|[^A-Za-z0-9_.])t\('([\w.]+)'/g)) used.add(m[1])
    }
    expect(used.size).toBeGreaterThan(100)
    const missing = [...used].filter((k) => !DECLARED_MESSAGE_KEYS.has(k))
    expect(missing, `调用了未登记的文案 key: ${missing.join(', ')}`).toEqual([])
  })

  it('机制文案与 app 域消息双语键集逐字相等（zh-CN / en 同步校验）', () => {
    const zh = new Set<string>()
    const en = new Set<string>()
    flattenKeys(mechanismZhCN, '', zh)
    flattenKeys(mechanismEn, '', en)
    flattenKeys(messages['zh-CN'], '', zh)
    flattenKeys(messages.en, '', en)
    expect([...en].sort()).toEqual([...zh].sort())
  })

  it('任务域调用点不残留旧插件命令 id（票 17 退役判据）', () => {
    // 只扫字符串字面量：注释里被 import 替换掉的旧 auto-task 命令 id（搬迁出处留痕）允许存在；
    // 字面量里的旧命令 id 才是真断裂（后端已无该臂，运行期 unknown command）
    const hits = frontendSources()
      .filter((f) => /['"`]auto-task\.[\w-]+['"`]/.test(f.code))
      .map((f) => f.file)
    expect(hits, `仍引用旧命令 id: ${hits.join(', ')}`).toEqual([])
  })
})
