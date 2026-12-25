/**
 * BedCode 无头测试假宿主：内存 KV / 命令记录 / 网络事实。
 */
import type { HostBridge } from "../../../../shared/nsh-sdk/index";

export const APP_ID = "com.wasmnest.bedcode";

export interface FakeCall {
  name: string;
  data: any;
}

export function hostError(code: string, params?: Record<string, unknown>) {
  return Object.assign(new Error(JSON.stringify({ code, request_id: "r-test", params })), {
    code: "ERR_NSH_HOST_ERROR",
  });
}

export function openParams(platform = "linux", overrides: Record<string, unknown> = {}) {
  return {
    appId: APP_ID,
    uiContract: "nsh-ui/1",
    initialRoute: "/agents",
    locale: "zh-CN",
    theme: { preset: "default", mode: "system", resolved: "light" as const },
    platform,
    surface: "main",
    contribution: false,
    appsControl: false,
    assets: [],
    ...overrides,
  };
}

export interface FakeBackendOptions {
  storage?: Record<string, unknown>;
  failCommands?: Record<string, string>;
  networkInfo?: Record<string, unknown> | null;
  linkCryptoMode?: "off" | "preferred" | "required";
  updateAvailable?: { version: string };
  orchestrations?: unknown[];
  skills?: unknown[];
  sessionDetail?: unknown;
}

const AGENT_NAMES = [
  { id: "pi", displayName: "Pi", binary: "pi", capabilities: { install: true, provider: true, skills: true, usage: true } },
  {
    id: "opencode",
    displayName: "OpenCode",
    binary: "opencode",
    capabilities: { install: true, provider: true, skills: false, usage: true },
  },
  {
    id: "codex",
    displayName: "Codex CLI",
    binary: "codex",
    capabilities: { install: true, provider: true, skills: false, usage: true },
  },
  {
    id: "claude",
    displayName: "Claude Code",
    binary: "claude",
    capabilities: { install: true, provider: true, skills: true, usage: true },
  },
];

function projectView() {
  return {
    id: "p1",
    environment: "linux",
    wslDistro: null,
    workingDir: "/home/user/demo",
    name: "Demo 项目",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-20T09:00:00Z",
    lastOpenedAt: "2026-12-20T09:00:00Z",
    activeRuns: 1,
    runCount: 2,
    lastActivityAt: "2026-12-20T09:00:00Z",
    lastAgentId: "pi",
  };
}

function runView() {
  return {
    id: "run-1",
    projectId: "p1",
    configId: "cfg-1",
    agentId: "pi",
    agentSessionId: null,
    title: null,
    name: "Pi 运行",
    status: "running",
    launchMode: "terminal",
    adapterName: null,
    adapterVersion: null,
    failureCode: null,
    failureSummary: null,
    model: null,
    createdAt: "2026-12-20T09:00:00Z",
    startedAt: "2026-12-20T09:00:01Z",
    stoppedAt: null,
    updatedAt: "2026-12-20T09:05:00Z",
    active: true,
    truncated: false,
    bridgeSeenAt: null,
    bridgeConnected: false,
  };
}

function detectionState() {
  return {
    authGranted: true,
    envStatus: "ok",
    env: {
      os: "linux",
      node: "v22.11.0",
      npm: "10.9.0",
      pnpm: "9.12.0",
      registry: "https://registry.npmjs.org/",
      python: "3.12.0",
      arch: "x86_64",
      osVersion: "Linux 6.8",
      shell: "/bin/bash",
    },
    clis: {
      pi: {
        installed: true,
        version: "0.42.0",
        method: "npm-global",
        paths: ["/usr/bin/pi"],
        dual: false,
        status: "ok",
        error: null,
      },
      opencode: {
        installed: true,
        version: "0.9.1",
        method: "native",
        paths: ["/usr/bin/opencode"],
        dual: false,
        status: "ok",
        error: null,
      },
      codex: {
        installed: false,
        version: null,
        method: "unknown",
        paths: [],
        dual: false,
        status: "not-installed",
        error: null,
      },
      claude: {
        installed: null,
        version: null,
        method: "unknown",
        paths: [],
        dual: false,
        status: "unavailable",
        error: "timeout",
      },
    },
    seq: 1,
  };
}

function installState() {
  return {
    active: null,
    last: {
      cli: "pi",
      action: "install",
      command: "npm i -g pi",
      ok: true,
      cancelled: false,
      exitCode: 0,
      timedOut: false,
      error: null,
      output: "added 1 package",
      finishedAt: Date.now(),
    },
    updates: {},
    mirror: {
      speed: {
        status: "ok",
        sources: [
          { id: "npmjs", url: "https://registry.npmjs.org/", ms: 120, reachable: true },
          { id: "npmmirror", url: "https://registry.npmmirror.com/", ms: 30, reachable: true },
        ],
        recommend: "npmmirror",
        error: null,
        testedAt: Date.now(),
      },
      npmrc: { backupExists: false, fileRegistry: null },
      customSources: [],
    },
  };
}

function skillsState(skillsOverride?: unknown[]) {
  return {
    status: "ready",
    error: null,
    scannedAt: Date.now(),
    scanStartedAt: null,
    libraryRoot: "/home/user/.bedcode/skills",
    importing: false,
    deleting: null,
    skills: skillsOverride ?? [
      {
        dir: "demo-skill",
        path: "/home/user/.bedcode/skills/demo-skill",
        name: "demo-skill",
        description: "演示技能",
        allowedTools: null,
        files: [{ path: "SKILL.md", hash: "abc" }],
        hash: "abc",
        error: null,
        distribution: { pi: { status: "distributed", missingFiles: [], staleFiles: [] } },
      },
    ],
    targets: { pi: { root: "/home/user/.pi/skills", exists: true } },
    github: { last: null },
    import: { last: null },
  };
}

function providersState() {
  return {
    presets: [
      {
        id: 1,
        name: "demo",
        baseUrl: "https://api.example.com/v1",
        apiStyle: "openai",
        models: ["gpt-4o"],
        modelsUrl: "",
        keyMask: "sk-…1234",
        notes: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    claude: {
      env: { baseUrl: null, model: null, authTokenMask: null },
      bridge: { providerConfigSh: false, anthropicBridgeMjs: false },
    },
    codex: { model: null, modelProvider: null, providers: [] },
    import: { last: null },
    apply: { last: null },
  };
}

function usageState() {
  return {
    status: "ok",
    error: null,
    syncedAt: Date.now(),
    authGranted: true,
    home: "/home/user",
    adapters: { pi: { files: 1, parsed: 1, skipped: 0, sessions: 2, error: null } },
    sources: [{ name: "pi", paths: [{ path: "/home/user/.pi/sessions", removable: false }], builtin: true }],
  };
}

function usageStats() {
  return {
    window: { days: 30, now: Date.now() },
    total: {
      sessions: 2,
      tokens_in: 1000,
      tokens_out: 500,
      tokens_cache_read: 0,
      tokens_cache_write: 0,
      tokens_reasoning: 0,
      duration_ms: 120000,
      cost_total: 0.01,
      active_days: 1,
      projects: 1,
      models: 1,
      first_at: Date.now() - 1000,
      last_at: Date.now(),
    },
    byDay: [{ day: "2026-12-20", sessions: 2, tokens_in: 1000, tokens_out: 500, tokens_cache_read: 0, tokens_cache_write: 0, tokens_reasoning: 0, duration_ms: 120000, cost_total: 0.01 }],
    byCli: [{ adapter: "pi", sessions: 2, tokens_in: 1000, tokens_out: 500, tokens_cache_read: 0, tokens_cache_write: 0, tokens_reasoning: 0, duration_ms: 120000, cost_total: 0.01, last_at: Date.now() }],
    byProject: [],
    byModel: [{ model: "gpt-4o", sessions: 2, messages: 10, tokens_in: 1000, tokens_out: 500, tokens_cache_read: 0, tokens_cache_write: 0, tokens_reasoning: 0 }],
    byHour: [],
  };
}

function usageSessions() {
  return {
    sessions: [
      {
        id: 7,
        adapter: "pi",
        cli_session_id: "s-7",
        project: "/home/user/project",
        title: "修复登录",
        started_at: Date.now() - 60000,
        ended_at: Date.now(),
        duration_ms: 60000,
        model: "gpt-4o",
        tokens_in: 100,
        tokens_out: 50,
        tokens_cache_read: 0,
        tokens_cache_write: 0,
        tokens_reasoning: 0,
        cost_total: null,
      },
    ],
    total: 1,
    offset: 0,
    limit: 15,
  };
}

export function makeBackend(options: FakeBackendOptions = {}) {
  const storage: Record<string, unknown> = { ...(options.storage ?? {}) };
  const state = {
    storage,
    failCommands: { ...(options.failCommands ?? {}) },
    linkCryptoMode: options.linkCryptoMode ?? "off",
    orchestrations: options.orchestrations,
    backResults: [] as any[],
    updateChecks: 0,
    routeReports: [] as any[],
    networkCalls: 0,
    terminalPulls: 0,
  };

  const handlers: Record<string, unknown> = {
    route: (data: any) => {
      state.routeReports.push(data);
      return undefined;
    },
    "app.backResult": (data: any) => {
      state.backResults.push(data);
      return { ok: true };
    },
    "app.storage.get": (data: any) => {
      const key = String(data?.key ?? "");
      const value = state.storage[key];
      return value === undefined ? null : value;
    },
    "app.storage.set": (data: any) => {
      state.storage[String(data?.key ?? "")] = data?.value;
      return { ok: true };
    },
    "app.storage.delete": (data: any) => {
      delete state.storage[String(data?.key ?? "")];
      return { ok: true };
    },
    "host.clipboard_write": () => ({ ok: true }),
    "app.linkCrypto.get": () => ({
      app_id: APP_ID,
      mode: state.linkCryptoMode,
      allow_plaintext_fallback: false,
    }),
    "app.linkCrypto.set": (data: any) => {
      state.linkCryptoMode = data?.mode ?? "required";
      return { app_id: APP_ID, mode: state.linkCryptoMode, allow_plaintext_fallback: false };
    },
    "app.update.check": () => {
      state.updateChecks += 1;
      return {
        app_id: APP_ID,
        available: !!options.updateAvailable,
        current_version: "0.0.2",
        latest_version: options.updateAvailable?.version ?? null,
      };
    },
    "app.invoke": (data: any) => {
      const command = String(data?.command ?? "");
      const args = (data?.args ?? {}) as Record<string, any>;
      if (state.failCommands[command]) {
        throw hostError(state.failCommands[command], { command });
      }
      switch (command) {
        case "session.network.info":
          state.networkCalls += 1;
          if (options.networkInfo === null) {
            throw hostError("ERR_PERMISSION_DENIED", { command });
          }
          return (
            options.networkInfo ?? {
              status: "running",
              port: 8765,
              addresses: ["192.168.1.10"],
            }
          );
        case "session.pairing.generate":
          return {
            code: "482913",
            created_at: new Date().toISOString(),
            expires_in: 120,
          };
        case "session.pairing.status":
          return null;
        case "session.pairing.clear":
          return { cleared: true };
        case "session.devices.paired-list":
          return [
            {
              id: "d1",
              deviceName: "Pixel 9",
              deviceFingerprint: "abcdef0123456789",
              address: "192.168.1.20",
              pairedAt: "2026-12-01T10:00:00Z",
              lastSeen: "2026-12-20T09:00:00Z",
              connectCount: 3,
            },
          ];
        case "session.devices.revoke":
          return { removed: true };
        case "session.devices.history-list":
          return [
            {
              id: 1,
              deviceId: String(args.deviceId ?? ""),
              authMethod: "pairing_code",
              result: "success",
              address: "192.168.1.20",
              connectedAt: "2026-12-20T09:00:00Z",
              disconnectedAt: "2026-12-20T09:10:00Z",
            },
          ];
        case "session.devices.history-clear":
          return { cleared: true };
        case "agent.list-agents":
          return { agents: AGENT_NAMES };
        case "project.list":
          return { projects: [projectView()] };
        case "project.get":
          return args.id === "p1" ? projectView() : null;
        case "project.open":
          return projectView();
        case "project.create":
          return { project: projectView(), created: true, authGranted: true };
        case "project.rename":
          return { ...projectView(), name: args.name };
        case "project.remove":
          return { removed: true, runsRemoved: 1 };
        case "project.pick-dir":
          return { picked: true, path: "/home/user/picked" };
        case "run.list":
          return {
            runs: [
              runView(),
              {
                ...runView(),
                id: "run-2",
                configId: "cfg-2",
                agentId: "claude",
                name: "Claude 结构化运行",
                title: "Claude 结构化运行",
                status: "running",
                launchMode: "structured",
                adapterName: "claude-acp",
                adapterVersion: "0.3.1",
                agentSessionId: "sess-acp-1",
              },
            ],
          };
        case "run.start":
          return { runId: "run-3", name: "New Run" };
        case "run.diagnostics":
          return {
            runId: String(args.runId ?? ""),
            launchMode: "structured",
            agentId: "claude",
            adapterName: "claude-acp",
            adapterVersion: "0.3.1",
            agentSessionId: "sess-acp-1",
            sidecarRunId: "sidecar-1",
            failureCode: null,
            failureSummary: null,
            logPath: "/home/user/.bedcode/runs/acp-run-2.log",
            logTail: "acp handshake ok\nready",
          };
        case "code.outline":
          if (String(args.filePath ?? "").endsWith(".ts")) {
            return {
              lang: "typescript",
              supported: true,
              reason: null,
              truncated: false,
              symbols: [
                { name: "main", kind: "function", startLine: 1, endLine: 3, depth: 0, parentIndex: null },
                { name: "helper", kind: "function", startLine: 4, endLine: 6, depth: 0, parentIndex: null },
              ],
            };
          }
          return {
            lang: "unknown",
            supported: false,
            reason: "unsupported-language",
            truncated: false,
            symbols: [],
          };
        case "code.definition":
          return {
            status: "found",
            word: "main",
            candidates: [
              {
                path: "src/main.ts",
                line: 1,
                column: 1,
                name: "main",
                kind: "function",
                snippet: "export function main()",
              },
            ],
            truncated: false,
          };
        case "session.environment.wsl-distros":
          return { distros: ["Ubuntu"] };
        case "session.close":
          return { ok: true };
        case "project.file-tree":
          return {
            children:
              args.dirPath === "src"
                ? [
                    { name: "main.ts", nodeType: "file", path: "src/main.ts" },
                  ]
                : [
                    { name: "src", nodeType: "folder", path: "src" },
                    { name: "README.md", nodeType: "file", path: "README.md" },
                  ],
          };
        case "project.file-diff":
          return {
            isGitRepo: true,
            fileName: String(args.filePath ?? ""),
            binary: false,
            empty: false,
            truncated: false,
            lines: [
              { type: "context", content: "export const x = 1;", oldLineNo: 1, newLineNo: 1 },
              { type: "added", content: "export const y = 2;", oldLineNo: null, newLineNo: 2 },
            ],
          };
        case "project.file-content":
          return {
            content: args.filePath === "README.md" ? "# Demo\n\nhello" : "export const x = 1;\n",
            fileName: String(args.filePath ?? "").split("/").pop(),
          };
        case "project.git-log":
          return {
            isGitRepo: true,
            currentBranch: "dev",
            commits: [
              {
                hash: "abcdef1234567890",
                shortHash: "abcdef1",
                parents: [],
                author: "Alice",
                email: "a@example.com",
                date: "2026-12-20T08:00:00Z",
                refs: ["HEAD -> dev"],
                subject: "初始化项目",
              },
            ],
            truncated: false,
          };
        case "agent.get-state":
          return { state: detectionState() };
        case "agent.detect":
          return { ok: true };
        case "agent.request-auth":
          return { ok: true };
        case "agent.get-install-state":
          return { state: installState() };
        case "agent.get-run-output":
          return { status: "idle", output: null };
        case "agent.speed-test":
          return { ok: true };
        case "agent.get-bootstrap-state":
          return {
            state: null,
            plan: {
              version: "22.11.0",
              windows: false,
              arch: "x86_64",
              platform: "linux",
              file: "node.tar.gz",
              sha256: "abc",
              bytes: 1024,
              archive: "tar.gz",
              sources: [],
              fallbackFile: null,
              minNodeMajor: 20,
            },
          };
        case "agent.get-skills-state":
          return { state: skillsState(options.skills) };
        case "agent.scan-skills":
          return { state: skillsState(options.skills) };
        case "agent.read-skill":
          return {
            dir: args.dir,
            name: "demo-skill",
            description: "演示技能",
            allowedTools: null,
            content: "# Demo\n",
          };
        case "agent.save-skill":
          return { saved: true };
        case "agent.distribute-skill":
          return { ok: true };
        case "agent.delete-skill":
          return { started: true };
        case "agent.install-github-skill":
          return { installed: true, names: ["demo-skill"] };
        case "agent.search-skills":
          return { query: args.query, results: [], exactCount: 0, fallback: false, error: null };
        case "agent.import-skill":
          return { picked: false };
        case "agent.get-providers-state":
          return { state: providersState() };
        case "agent.save-preset":
          return { saved: true };
        case "agent.delete-preset":
          return { ok: true };
        case "agent.import-providers":
          return { created: ["demo"], skipped: [], keys: {} };
        case "agent.apply-provider":
          return { applied: true, targets: args.targets, results: [], files: [] };
        case "agent.fetch-models":
          return { models: ["gpt-4o-mini"], url: args.url, count: 1 };
        case "agent.get-usage-state":
          return { state: usageState() };
        case "agent.scan-usage":
          return { state: usageState() };
        case "agent.get-usage-stats":
          return usageStats();
        case "agent.list-usage-sessions":
          return usageSessions();
        case "agent.list-usage-sources":
          return { sources: usageState().sources };
        case "agent.read-usage-session":
          return (
            options.sessionDetail ?? {
              session: usageSessions().sessions[0],
              events: [
                { ts: Date.now(), role: "user", text: "你好", model: null, tokens: null },
                { ts: Date.now(), role: "assistant", text: "你好！", model: "gpt-4o", tokens: null },
              ],
              eventsTruncated: false,
              raw: [],
              rawTruncated: false,
              skippedLines: 0,
            }
          );
        case "agent.get-backup-plan":
          return {
            plan: {
              defaultDir: "/home/user/Downloads",
              agents: [
                {
                  id: "pi",
                  displayName: "Pi",
                  available: true,
                  kinds: ["settings"],
                  paths: ["~/.pi"],
                },
              ],
              shared: { available: true, kinds: ["skills"], paths: ["~/.bedcode/skills"] },
              presetCount: 1,
              last: null,
            },
          };
        case "agent.get-restore-plan":
          return { plan: null, last: null };
        case "agent.install":
          return { ok: true };
        case "agent.uninstall":
          return { ok: true };
        case "agent.cancel-run":
          return { ok: true };
        case "agent.check-updates":
          return { ok: true };
        case "agent.apply-mirror":
          return { ok: true };
        case "agent.restore-npmrc":
          return { ok: true };
        case "agent.add-custom-source":
          return { ok: true };
        case "agent.remove-custom-source":
          return { ok: true };
        case "agent.get-resume-command":
          return { command: "pi --session s-7", binary: "pi", displayName: "Pi" };
        case "session.config.list":
          return [];
        case "session.config.upsert":
          return { id: "cfg-1" };
        case "session.create":
          return { sessionId: "sess-1" };
        case "session.get":
          return { id: String(args.sessionId ?? "run-1"), name: "Pi", status: "running" };
        case "session.annotate":
          return { ok: true };
        case "session.qr.generate":
          return {
            host: "192.168.1.10",
            port: 8765,
            token: "qr-token-1",
            remainingSecs: 120,
            peer: null,
            peerError: null,
            relayError: null,
            wanDisabledByPolicy: false,
          };
        case "session.qr.info":
          return null;
        case "session.qr.clear":
          return { cleared: true };
        case "session.tunnel.status":
          return { mode: "lan", encrypted: true, state: "ready" };
        case "session.settings.ttl.get":
          return { qrTokenTtl: 120, pairingCodeTtl: 60 };
        case "session.settings.ttl.set":
          return { ok: true };
        case "session.relay.config":
          return { addresses: ["relay.example:443"], source: "center" };
        case "session.voice.probe":
          return { available: true, registered: true };
        case "session.output.pull":
          state.terminalPulls += 1;
          return state.terminalPulls === 1
            ? {
                data: [104, 101, 108, 108, 111, 10],
                nextOffset: 6,
                truncated: false,
                throttled: false,
                unacked: 0,
              }
            : null;
        case "session.output.ack":
          return { ok: true, offset: args.offset };
        case "session.input":
          return { ok: true };
        case "session.action.resize":
          return { status: "applied", canonical: { kind: "desktop" } };
        case "task.queue-list":
          return {
            tasks: [
              {
                id: "task-1",
                session_id: String(args.session_id ?? "run-1"),
                prompt: "排队任务A",
                position: 1,
                status: "pending",
                source: "queue",
                created_at: "2026-12-20T09:00:00Z",
              },
            ],
            active_task: null,
          };
        case "task.preset-list":
          return { presets: [{ id: "preset-1", prompt: "预设任务", created_at: "2026-12-20T09:00:00Z" }] };
        case "task.history-list":
          return {
            tasks: [
              {
                id: "hist-1",
                description: "已完成任务",
                status: "completed",
                agent: "pi",
                source: "queue",
                session_id: "run-1",
                working_dir: "/home/user/demo",
                created_at: "2026-12-20T08:00:00Z",
                started_at: "2026-12-20T08:00:01Z",
                completed_at: "2026-12-20T08:01:00Z",
                input_tokens: 100,
                output_tokens: 50,
              },
            ],
            total: 1,
            limit: 50,
            offset: 0,
          };
        case "task.scheduled-list":
          return {
            jobs: [
              {
                id: "job-1",
                name: "每日巡检",
                project_id: "p1",
                agent_id: "pi",
                config_id: "",
                trigger_at: "2026-12-21T09:00:00Z",
                prompts: ["检查构建"],
                status: "pending",
                session_id: null,
                created_at: "2026-12-20T09:00:00Z",
                executed_at: null,
                error: null,
              },
            ],
          };
        case "task.session-settings":
          return { auto_execute: false, auto_answer: false };
        case "task.queue-add":
          return { task_id: "task-2", position: 2 };
        case "task.queue-remove":
        case "task.queue-cancel":
        case "task.queue-clear":
        case "task.queue-update":
        case "task.queue-reorder":
        case "task.set-auto-mode":
        case "task.preset-enqueue":
        case "task.scheduled-create":
        case "task.scheduled-delete":
        case "task.scheduled-reset":
          return { ok: true };

        // ==================== Agent 编排（桌面） ====================
        case "orchestration.meta":
          return {
            statuses: [
              "draft",
              "planning",
              "awaiting-approval",
              "running",
              "paused",
              "completed",
              "failed",
              "cancelled",
            ],
            nodeStatuses: ["pending", "ready", "running", "succeeded", "failed", "skipped"],
            roles: ["planner", "coder", "reviewer"],
            acceptanceTypes: ["none", "command", "verdict"],
            reasonCodes: ["plan-not-approved", "node-failed", "running"],
            planErrorCodes: [],
            eventKinds: [],
            agents: [],
            agentProfiles: [
              {
                id: "prof-1",
                name: "Pi 编排",
                cli: "pi",
                model: null,
                thinkingLevel: null,
                tags: [],
                specialties: [],
                description: "",
                enabled: true,
                createdAt: "2026-12-20T08:00:00Z",
                updatedAt: "2026-12-20T08:00:00Z",
                ready: true,
                orchestratable: true,
                adapterInstalled: true,
                adapterVersion: null,
                adapterState: "ready",
                login: "logged-in",
              },
            ],
            defaults: {},
          };
        case "orchestration.list": {
          if (state.orchestrations) return { orchestrations: state.orchestrations };
          return {
            orchestrations: [
              {
                id: "orch-1",
                projectId: "p1",
                projectName: "Demo 项目",
                title: "示例编排",
                mode: "manual",
                templateId: null,
                templateTitle: "",
                hasPlan: true,
                status: "awaiting-approval",
                approved: false,
                nodeCount: 2,
                succeededCount: 0,
                failedCount: 0,
                runningCount: 0,
                agents: ["pi"],
                gateOpen: 0,
                deletable: true,
                updatedAt: "2026-12-20T09:00:00Z",
                startedAt: null,
                endedAt: null,
              },
              {
                id: "task-1",
                projectId: "p1",
                projectName: "Demo 项目",
                title: "示例任务",
                mode: "manual",
                templateId: "orch-1",
                templateTitle: "示例编排",
                hasPlan: true,
                status: "running",
                approved: true,
                nodeCount: 1,
                succeededCount: 0,
                failedCount: 0,
                runningCount: 1,
                agents: ["pi"],
                gateOpen: 1,
                deletable: false,
                updatedAt: "2026-12-20T09:10:00Z",
                startedAt: "2026-12-20T09:05:00Z",
                endedAt: null,
              },
            ],
          };
        }
        case "orchestration.get":
          return {
            orchestration: {
              id: String(args.id ?? "orch-1"),
              projectId: "p1",
              projectName: "Demo 项目",
              title: "示例编排",
              goal: "完成示例目标",
              mode: "manual",
              templateId: null,
              templateTitle: "",
              requireApproval: true,
              orchestratorAgentId: null,
              status: "awaiting-approval",
              planRev: 1,
              approved: false,
              maxParallel: 2,
              budget: {
                maxWallSeconds: 3600,
                maxDispatches: 20,
                dimensions: {
                  wall: { limit: 3600, used: 0, unit: "s", source: "default" },
                  dispatches: { limit: 20, used: 0, unit: "count", source: "default" },
                  parallel: { limit: 2, used: 0, unit: "count", source: "default" },
                },
              },
              plannerRunId: null,
              plannerAgent: null,
              planError: null,
              plannerOutput: null,
              contextMode: "fresh",
              forkSessions: { used: 0, limit: 2 },
              scheduling: { priority: 0, weight: 1 },
              realtimeDegraded: false,
              failureReason: null,
              createdAt: "2026-12-20T08:00:00Z",
              updatedAt: "2026-12-20T09:00:00Z",
              startedAt: null,
              endedAt: null,
            },
            plan: {
              version: 2,
              title: "示例编排",
              goal: "完成示例目标",
              maxParallel: 2,
              nodes: [
                {
                  key: "n1",
                  title: "实现登录",
                  role: "coder",
                  agentRef: "prof-1",
                  matchReason: "",
                  prompt: "",
                  dependsOn: [],
                  writeScope: [],
                  acceptance: { type: "none" },
                  maxAttempts: 1,
                },
              ],
            },
            nodes: [
              {
                key: "n1",
                title: "实现登录",
                role: "coder",
                agentId: "pi",
                agentRef: "prof-1",
                agent: null,
                matchReason: "",
                status: "pending",
                attempt: 0,
                maxAttempts: 1,
                dependsOn: [],
                writeScope: [],
                acceptance: { type: "none" },
                runId: null,
                retryable: false,
                failureReason: null,
                dispatchedAt: null,
                startedAt: null,
                endedAt: null,
                worktreeState: null,
                worktreePath: null,
                worktreeBranch: null,
                worktreeBase: null,
                waitReason: null,
                retryClass: null,
                nextDueAt: null,
                sessionRef: null,
                checkpointRef: null,
                contextMode: null,
                forkOf: null,
                refs: { runId: null, commandId: null },
                explain: {
                  statusSource: "hook",
                  lastTransition: null,
                  nextDueAt: null,
                  waitingOn: null,
                  capabilities: [],
                  missingCapabilities: [],
                  decision: null,
                  retryClass: null,
                  contextMode: "fresh",
                  forkSessions: { used: 0, limit: 2 },
                },
              },
            ],
            actions: {
              orchestration: [
                { kind: "approve", enabled: true, reason: null },
                { kind: "start", enabled: false, reason: "plan-not-approved" },
              ],
              nodes: [],
            },
            evidence: [
              {
                nodeKey: "n1",
                attempt: 0,
                kind: "note",
                payload: { text: "等待批准" },
                at: "2026-12-20T09:00:00Z",
              },
            ],
            gates: [
              {
                id: "g1",
                gateId: "gate-1",
                orchestrationId: String(args.id ?? "orch-1"),
                nodeKey: "n1",
                attempt: 0,
                kind: "question",
                questionsSummary: "是否继续？",
                questions: [{ options: [{ value: "yes", label: "继续" }] }],
                status: "open",
                replyState: null,
                replyError: null,
              },
            ],
            gatePolicy: { policy: "off", confirmedAt: null, readonlyAllowVersion: 1 },
            eventSeq: 1,
            degraded: false,
            degradedReason: null,
          };
        case "orchestration.create":
          return { id: "orch-2", status: "draft" };
        case "orchestration.update-plan":
        case "orchestration.approve":
        case "orchestration.start":
        case "orchestration.pause":
        case "orchestration.resume":
        case "orchestration.cancel":
        case "orchestration.retry-node":
        case "orchestration.skip-node":
        case "orchestration.gate-answer":
          return { id: String(args.id ?? "orch-1"), status: "running" };
        case "orchestration.delete":
          return { id: String(args.id ?? "orch-1"), deleted: true, warnings: [] };
        case "orchestration.plan":
        case "orchestration.create-task":
          return { id: "orch-2", status: "draft" };
        case "orchestration.events":
          return {
            events: [
              {
                seq: 1,
                kind: "created",
                nodeKey: null,
                attempt: null,
                payload: {},
                at: "2026-12-20T09:00:00Z",
              },
            ],
            nextSeq: 1,
          };
        case "orchestration.rollup":
          return {
            orchestrations: [
              {
                id: "orch-1",
                status: "awaiting-approval",
                counts: { running: 0, waitingGate: 0, blocked: 0, failed: 0, succeeded: 0, budgetExhausted: 0 },
                gateOpen: 0,
                updatedAt: "2026-12-20T09:00:00Z",
                seq: 1,
              },
            ],
            serverTime: "2026-12-20T09:00:00Z",
          };
        case "orchestration.inbox":
          return { gates: [] };
        case "orchestration.explain":
          return { id: String(args.id ?? "orch-1"), nodes: [] };
        case "orchestration.checkpoint-list":
          return { checkpoints: [] };
        case "orchestration.checkpoint-diff":
          return { stat: "", files: [] };
        case "orchestration.checkpoint-rollback":
        case "orchestration.worktree-clean":
        case "orchestration.set-gate-policy":
        case "orchestration.set-limits":
        case "orchestration.set-scheduling":
          return { id: String(args.id ?? "orch-1"), status: "running" };
        case "orchestration.worktree-list":
          return { orchestrationId: String(args.id ?? "orch-1"), maxCount: 4, maxBytes: 0, worktrees: [] };

        // ==================== 移动端命令面（bedcode.*） ====================
        // 移动端插件命令返回 HTTP 信封 `{code, message, data}`；fake host 与真
        // 实移动插件同形，供移动端用例断言「只调用 manifest 声明的命令」。
        case "bedcode.request-pairing":
          return { ok: true };
        case "bedcode.verify-pairing-code":
          return { accepted: args.code === "482913" };
        case "bedcode.authenticate-with-qr":
          return { accepted: args.token === "qr-token" };
        case "bedcode.authenticate-with-biometric":
          return { accepted: true };
        case "bedcode.subscribe":
        case "bedcode.unsubscribe":
        case "bedcode.unsubscribe-all":
        case "bedcode.prewarm":
        case "bedcode.remove":
        case "bedcode.send-input":
        case "bedcode.ack-rendered":
          return { ok: true };
        case "bedcode.get-state":
          return {
            sessionId: String(args.sessionId ?? ""),
            phase: "live",
            cursor: 0,
            acked: 0,
            stopped: false,
            subscribed: true,
          };
        case "bedcode.list-sessions":
          return {
            code: 0,
            message: "ok",
            data: {
              sessions: [
                {
                  id: "run-1",
                  name: "Pi 运行",
                  status: "running",
                  configId: "cfg-1",
                  createdAt: "2026-12-20T09:00:00Z",
                },
              ],
            },
          };
        case "bedcode.stop-session":
        case "bedcode.start-session":
        case "bedcode.remove-session":
        case "bedcode.send-http-input":
          return { code: 0, message: "ok", data: {} };
        case "bedcode.list-projects":
          return { code: 0, message: "ok", data: { projects: [projectView()] } };
        case "bedcode.list-runs":
          return { code: 0, message: "ok", data: { runs: [runView()] } };
        case "bedcode.list-agents":
          return {
            code: 0,
            message: "ok",
            data: {
              agents: AGENT_NAMES.map((agent) => ({ ...agent, readiness: "ready" })),
            },
          };
        case "bedcode.start-run":
          return { code: 0, message: "ok", data: { runId: "run-2", name: "New Run" } };
        case "bedcode.tunnel-status":
          return {
            started: true,
            allowWan: true,
            mode: "lan-active",
            reason: null,
            relayState: "ready",
            relayAddr: null,
            relayDetail: null,
            targets: [],
          };
        case "bedcode.peer-targets":
          return [];
        case "bedcode.set-allow-wan":
          return { allowWan: args.allowWan === true };
        case "bedcode.forget-peer":
          return { forgotten: true };
        case "bedcode.tunnel-connect":
          return { handle: "h-1", address: "127.0.0.1", port: 18080 };
        case "bedcode.tunnel-close":
          return { closed: true };
        case "bedcode.task-queue-list":
          return {
            code: 0,
            message: "ok",
            data: {
              tasks: [
                {
                  id: "task-1",
                  session_id: String(args.session_id ?? "run-1"),
                  prompt: "排队任务A",
                  position: 1,
                  status: "pending",
                  source: "queue",
                  created_at: "2026-12-20T09:00:00Z",
                },
              ],
              active_task: null,
            },
          };
        case "bedcode.task-session-settings":
          return { code: 0, message: "ok", data: { auto_execute: false, auto_answer: false } };
        case "bedcode.task-history-list":
          return {
            code: 0,
            message: "ok",
            data: {
              tasks: [
                {
                  id: "hist-1",
                  description: "已完成任务",
                  status: "completed",
                  agent: "pi",
                  source: "queue",
                  session_id: "run-1",
                  working_dir: "/home/user/demo",
                  created_at: "2026-12-20T08:00:00Z",
                  started_at: "2026-12-20T08:00:01Z",
                  completed_at: "2026-12-20T08:01:00Z",
                  input_tokens: 100,
                  output_tokens: 50,
                },
              ],
              total: 1,
              limit: 50,
              offset: 0,
            },
          };
        case "bedcode.task-preset-list":
          return {
            code: 0,
            message: "ok",
            data: {
              presets: [{ id: "preset-1", prompt: "预设任务", created_at: "2026-12-20T09:00:00Z" }],
            },
          };
        case "bedcode.task-scheduled-list":
          return {
            code: 0,
            message: "ok",
            data: {
              jobs: [
                {
                  id: "job-1",
                  name: "每日巡检",
                  project_id: "p1",
                  agent_id: "pi",
                  config_id: "",
                  trigger_at: "2026-12-21T09:00:00Z",
                  prompts: ["检查构建"],
                  status: "pending",
                  session_id: null,
                  created_at: "2026-12-20T09:00:00Z",
                  executed_at: null,
                  error: null,
                },
              ],
            },
          };
        case "bedcode.task-queue-add":
        case "bedcode.task-queue-remove":
        case "bedcode.task-queue-cancel":
        case "bedcode.task-queue-clear":
        case "bedcode.task-queue-update":
        case "bedcode.task-queue-reorder":
        case "bedcode.task-set-auto-mode":
        case "bedcode.task-preset-enqueue":
        case "bedcode.task-scheduled-create":
        case "bedcode.task-scheduled-delete":
        case "bedcode.task-scheduled-reset":
          return { code: 0, message: "ok", data: {} };
        default:
          throw hostError("ERR_INVALID_REQUEST", { command });
      }
    },
  };

  return { state, handlers };
}

export type FakeBackend = ReturnType<typeof makeBackend>;

export function invokes(app: any, command: string): any[] {
  return app
    .host
    .calls()
    .filter((call: any) => call.name === "app.invoke" && call.data?.command === command)
    .map((call: any) => call.data?.args ?? {});
}

export function hostCalls(app: any, name: string): any[] {
  return app.host.calls().filter((call: any) => call.name === name).map((call: any) => call.data ?? {});
}
/** 当前用例里所有 app.invoke 的命令名（按调用顺序去重）。 */
export function invokedCommands(app: any): string[] {
  const names = new Set<string>();
  for (const call of app.host.calls()) {
    if (call.name === "app.invoke" && typeof call.data?.command === "string") {
      names.add(call.data.command);
    }
  }
  return [...names];
}
