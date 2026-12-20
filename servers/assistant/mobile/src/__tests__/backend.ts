/**
 * 无头测试用假宿主后端：内存供应商 / 会话 / 消息 / 记忆 / 审计 / 设置状态，
 * 并记录每一次 host.call（`{ name, data }`）。只实现界面实际用到的命令面。
 */
export interface FakeProvider {
  id: string;
  name: string;
  apiStyle: "openai-compatible" | "anthropic" | "gemini";
  baseUrl: string;
  model: string;
  isDefault: boolean;
}

export interface FakeConversation {
  id: string;
  title: string;
  kind: "companion" | "task";
  createdAt: string;
  updatedAt: string;
  archived: boolean;
}

export interface FakeMessage {
  id: string;
  conversationId: string;
  seq: number;
  role: "user" | "assistant";
  content: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface FakeFact {
  id: string;
  scope: string;
  scopeRef: string | null;
  key: string;
  value: string;
  sourceConversationId: string | null;
  sourceMessageId: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface FakeAudit {
  id: string;
  ts: string;
  toolId: string;
  appId: string | null;
  command: string;
  risk: string;
  decision: string;
  argsDigest: string | null;
  resultDigest: string | null;
  userVisible: boolean;
}

export interface FakeCall {
  name: string;
  data: any;
}

export interface FakeBackendOptions {
  providers?: FakeProvider[];
  secrets?: Record<string, string>;
  conversations?: FakeConversation[];
  messages?: FakeMessage[];
  facts?: FakeFact[];
  audits?: FakeAudit[];
  settings?: Record<string, string>;
  apps?: unknown[];
  saveFileResult?: unknown;
  failCommands?: Record<string, string>;
}

export const PROVIDER: FakeProvider = {
  id: "p1",
  name: "Local",
  apiStyle: "openai-compatible",
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "test-model",
  isDefault: true,
};

export const COMPANION: FakeConversation = {
  id: "nest-companion",
  title: "长期陪伴",
  kind: "companion",
  createdAt: "0",
  updatedAt: "0",
  archived: false,
};

export function makeBackend(options: FakeBackendOptions = {}) {
  const calls: FakeCall[] = [];
  const storage: Record<string, unknown> = {};
  const state = {
    providers: (options.providers ?? [PROVIDER]).map((item) => ({ ...item })),
    secrets: { ...(options.secrets ?? { "provider:p1": "sk-test" }) },
    conversations: (options.conversations ?? [COMPANION]).map((item) => ({ ...item })),
    messages: (options.messages ?? []).map((item) => ({ ...item })),
    facts: (options.facts ?? []).map((item) => ({ ...item })),
    audits: (options.audits ?? []).map((item) => ({ ...item })),
    settings: { "firstRun.noticeShown": "1", ...(options.settings ?? {}) } as Record<string, string>,
    apps: options.apps ?? [],
    saveFileResult: options.saveFileResult ?? { saved: true, path: "/tmp/export.json" },
    failCommands: options.failCommands ?? ({} as Record<string, string>),
    exportCalls: 0,
  };
  let idSeq = 0;
  const nextId = (prefix: string) => `${prefix}-${++idSeq}`;

  const invoke = (data: any) => {
    const command = data?.command as string;
    const args = (data?.args ?? {}) as Record<string, any>;
    if (options.failCommands && options.failCommands[command]) {
      throw new Error(options.failCommands[command]);
    }
    switch (command) {
      case "assistant.ping":
        return { ok: true, appId: "com.wasmnest.assistant" };
      case "assistant.crypto-init":
        return { ok: true };
      case "assistant.providers-list":
        return { providers: state.providers.map((item) => ({ ...item })) };
      case "assistant.providers-upsert": {
        const next: FakeProvider = {
          id: String(args.id),
          name: String(args.name ?? ""),
          apiStyle: args.apiStyle ?? "openai-compatible",
          baseUrl: String(args.baseUrl ?? ""),
          model: String(args.model ?? ""),
          isDefault: args.isDefault === true,
        };
        if (next.isDefault) for (const item of state.providers) item.isDefault = false;
        const existing = state.providers.find((item) => item.id === next.id);
        if (existing) Object.assign(existing, next);
        else state.providers.push(next);
        return { ok: true, id: next.id };
      }
      case "assistant.providers-set-default":
        for (const item of state.providers) item.isDefault = item.id === args.id;
        return { ok: true };
      case "assistant.providers-delete":
        state.providers = state.providers.filter((item) => item.id !== args.id);
        return { ok: true };
      case "assistant.vault-get-secret":
        return { key: args.key, value: state.secrets[args.key] ?? null };
      case "assistant.vault-set-secret":
        state.secrets[args.key] = String(args.value ?? "");
        return { ok: true };
      case "assistant.vault-delete-secret": {
        const existed = Object.prototype.hasOwnProperty.call(state.secrets, args.key);
        delete state.secrets[args.key];
        return { ok: true, deleted: existed };
      }
      case "assistant.settings-get":
        return { value: Object.prototype.hasOwnProperty.call(state.settings, args.key) ? state.settings[args.key] : null };
      case "assistant.settings-set":
        state.settings[args.key] = String(args.value ?? "");
        return { ok: true };
      case "assistant.conversations-list":
        return { conversations: state.conversations.map((item) => ({ ...item })) };
      case "assistant.conversations-create": {
        const id = String(args.id ?? nextId("conv"));
        state.conversations.unshift({
          id,
          title: String(args.title ?? "新会话"),
          kind: args.kind === "task" ? "task" : "companion",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          archived: false,
        });
        return { id };
      }
      case "assistant.conversations-rename": {
        const item = state.conversations.find((c) => c.id === args.id);
        if (item) item.title = String(args.title ?? item.title);
        return { ok: true };
      }
      case "assistant.conversations-archive": {
        if (args.archived === true && args.id === "nest-companion") {
          throw new Error("默认陪伴会话不可归档或删除");
        }
        const item = state.conversations.find((c) => c.id === args.id);
        if (item) item.archived = args.archived === true;
        return { ok: true };
      }
      case "assistant.messages-list": {
        const limit = typeof args.limit === "number" ? args.limit : 20;
        const list = state.messages
          .filter((item) => item.conversationId === args.conversationId)
          .sort((a, b) => a.seq - b.seq)
          .slice(-limit);
        return { messages: list.map((item) => ({ ...item })) };
      }
      case "assistant.messages-append": {
        const id = nextId("msg");
        state.messages.push({
          id,
          conversationId: String(args.conversationId),
          seq: Number(args.seq ?? state.messages.length + 1),
          role: args.role === "assistant" ? "assistant" : "user",
          content: String(args.content ?? ""),
          meta: (() => {
            try {
              return JSON.parse(String(args.meta ?? "{}")) as Record<string, unknown>;
            } catch {
              return {};
            }
          })(),
          createdAt: new Date().toISOString(),
        });
        return { id };
      }
      case "assistant.messages-count":
        return {
          count: state.messages.filter((item) => item.conversationId === args.conversationId).length,
        };
      case "assistant.memory-list": {
        let facts = state.facts.slice();
        if (args.scope) facts = facts.filter((item) => item.scope === args.scope);
        if (args.status) facts = facts.filter((item) => item.status === args.status);
        return { facts: facts.map((item) => ({ ...item })) };
      }
      case "assistant.memory-upsert": {
        const id = String(args.id ?? nextId("mem"));
        const existing = state.facts.find((item) => item.id === id);
        const next: FakeFact = {
          id,
          scope: String(args.scope ?? "global"),
          scopeRef: args.scopeRef ?? null,
          key: String(args.key ?? ""),
          value: String(args.value ?? ""),
          sourceConversationId: args.sourceConversationId ?? null,
          sourceMessageId: args.sourceMessageId ?? null,
          status: String(args.status ?? "pending"),
          createdAt: existing?.createdAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        if (existing) Object.assign(existing, next);
        else state.facts.push(next);
        return { id };
      }
      case "assistant.memory-set-status": {
        const item = state.facts.find((fact) => fact.id === args.id);
        if (item) item.status = String(args.status ?? item.status);
        return { ok: true };
      }
      case "assistant.memory-delete":
        state.facts = state.facts.filter((fact) => fact.id !== args.id);
        return { ok: true };
      case "assistant.memory-clear": {
        const before = state.facts.length;
        state.facts = args.scope && args.scope !== "*"
          ? state.facts.filter((fact) => fact.scope !== args.scope)
          : [];
        return { deleted: before - state.facts.length };
      }
      case "assistant.audit-list":
        return { entries: state.audits.slice().reverse() };
      case "assistant.audit-record": {
        const id = nextId("audit");
        state.audits.push({
          id,
          ts: String(args.ts ?? ""),
          toolId: String(args.toolId ?? ""),
          appId: args.appId ?? null,
          command: String(args.command ?? ""),
          risk: String(args.risk ?? ""),
          decision: String(args.decision ?? ""),
          argsDigest: args.argsDigest ?? null,
          resultDigest: args.resultDigest ?? null,
          userVisible: args.userVisible === true,
        });
        return { id };
      }
      case "assistant.audit-clear":
        state.audits = [];
        return { ok: true };
      case "assistant.chat-stream":
        return { streamId: args.streamId, streamEvent: args.request?.streamEvent };
      case "assistant.attach-pick":
        return { attachments: [], rejected: [] };
      case "assistant.voice.probe":
      case "assistant.voice.status":
      case "assistant.voice.preview":
        return { ok: true, phase: "idle", elapsedMs: 0, audioBytes: 0 };
      case "assistant.voice.start":
      case "assistant.voice.stop":
      case "assistant.voice.cancel":
      case "assistant.voice.retry":
        return { ok: true, phase: "cancelled" };
      case "assistant.export": {
        state.exportCalls += 1;
        return { conversations: state.conversations, memory: state.facts, audit: state.audits };
      }
      case "assistant.clear-data":
        state.conversations = [];
        state.messages = [];
        state.facts = [];
        state.audits = [];
        return { ok: true };
      default:
        throw new Error(`fake backend: unhandled command ${command}`);
    }
  };

  const handlers: Record<string, (data: any) => unknown> = {
    route: () => undefined,
    "app.backResult": (data: any) => {
      calls.push({ name: "app.backResult", data });
      return { ok: true };
    },
    "app.storage.get": (data: any) => (data?.key in storage ? storage[data.key] : null),
    "app.storage.set": (data: any) => {
      storage[data.key] = data.value;
      return { ok: true };
    },
    "app.storage.delete": (data: any) => {
      delete storage[data.key];
      return { ok: true };
    },
    "app.invoke": (data: any) => {
      calls.push({ name: "app.invoke", data });
      return invoke(data);
    },
    "apps.list": () => {
      calls.push({ name: "apps.list", data: {} });
      return state.apps;
    },
    "apps.invoke": (data: any) => {
      calls.push({ name: "apps.invoke", data });
      return {};
    },
    "apps.open": (data: any) => {
      calls.push({ name: "apps.open", data });
      return { ok: true, app_id: data?.appId };
    },
    "host.save_file": (data: any) => {
      calls.push({ name: "host.save_file", data });
      return state.saveFileResult;
    },
  };

  return { state, calls, storage, handlers };
}

export function mainParams(overrides: Record<string, unknown> = {}) {
  return {
    appId: "com.wasmnest.assistant",
    uiContract: "nsh-ui/1",
    initialRoute: "/",
    locale: "zh-CN",
    theme: { preset: "default", mode: "system", resolved: "light" },
    platform: "linux",
    surface: "main",
    contribution: false,
    appsControl: true,
    assets: ["icon.svg"],
    ...overrides,
  };
}

export function surfaceParams(surface: string, overrides: Record<string, unknown> = {}) {
  return mainParams({
    surface,
    contribution: surface !== "main",
    appsControl: false,
    ...overrides,
  });
}

export function invokeCalls(calls: FakeCall[], command: string): FakeCall[] {
  return calls.filter(
    (call) => call.name === "app.invoke" && call.data?.command === command,
  );
}

export function lastInvoke(calls: FakeCall[], command: string) {
  const list = invokeCalls(calls, command);
  return list.length > 0 ? list[list.length - 1] : null;
}

export function sseTextStream(requestId: string, text: string): string {
  return [
    `data: ${JSON.stringify({ id: requestId, choices: [{ delta: { content: text } }] })}`,
    "",
    "",
  ].join("\n");
}

export function sseFinishStream(): string {
  return [
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}`,
    "",
    "data: [DONE]",
    "",
    "",
  ].join("\n");
}
