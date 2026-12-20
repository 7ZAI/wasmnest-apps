/** 共享测试夹具（桌面 / 移动页面命令形状） */

import type {
  ChannelProbe,
  JobResult,
  JobStatus,
  PickedImage,
  RecordEntry,
  VisionSettings,
} from '../types'

export const PEER_IMAGE: PickedImage = {
  mime: 'image/png',
  dataBase64: 'iVBORw0KGgo=',
  dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  bytes: 12,
}

export function defaultSettings(overrides: Partial<VisionSettings> = {}): VisionSettings {
  return {
    mode: 'auto',
    local: { enabled: true, endpoint: '', model: '' },
    remote: {
      enabled: false,
      provider: 'qwen',
      endpoint: '',
      model: '',
      maxTokens: 1024,
    },
    ...overrides,
  }
}

export function desktopSettingsView(overrides: Record<string, unknown> = {}) {
  return {
    settings: defaultSettings(),
    hasLocalKey: false,
    hasRemoteKey: false,
    providers: [
      {
        id: 'qwen',
        name: '阿里云百炼 · 通义千问 VL',
        endpoint:
          'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
        model: 'qwen-vl-max-latest',
      },
      {
        id: 'zhipu',
        name: '智谱 · GLM 视觉',
        endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
        model: 'glm-4.6v-flash',
      },
    ],
    limits: {
      maxImageBytes: 8 * 1024 * 1024,
      maxPromptChars: 4096,
      minMaxTokens: 32,
      maxMaxTokens: 8192,
    },
    ...overrides,
  }
}

export function desktopProbeView(overrides: Record<string, unknown> = {}) {
  const channels: ChannelProbe[] = [
    {
      channel: 'local',
      available: true,
      endpoint: 'http://127.0.0.1:11434/api/chat',
      model: 'qwen2.5vl:7b',
      hasKey: false,
    },
    {
      channel: 'remote',
      available: false,
      readiness: 'not-enabled',
      provider: 'qwen',
    },
  ]
  return { mode: 'auto', channels, ...overrides }
}

export function mobileSettingsView(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    settings: defaultSettings({
      local: { enabled: false, endpoint: '', model: '' },
      remote: { enabled: true, provider: 'qwen', endpoint: '', model: '', maxTokens: 1024 },
    }),
    readiness: 'ready',
    credentialState: 'set',
    providers: [
      {
        id: 'qwen',
        name: '阿里云百炼 · 通义千问 VL',
        endpoint:
          'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
        model: 'qwen-vl-max-latest',
      },
    ],
    limits: {
      maxImageBytes: 8 * 1024 * 1024,
      maxPromptChars: 4096,
      minMaxTokens: 32,
      maxMaxTokens: 8192,
    },
    ...overrides,
  }
}

export function mobileProbeView(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    channels: [
      {
        channel: 'local',
        available: false,
        readiness: 'unsupported-on-mobile',
        reason: 'mobile has no local vision service',
      },
      {
        channel: 'remote',
        available: true,
        readiness: 'ready',
        provider: 'qwen',
        endpoint:
          'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
        model: 'qwen-vl-max-latest',
        credentials: 'set',
      },
    ],
    readiness: 'ready',
    provider: 'qwen',
    credentialState: 'set',
    ...overrides,
  }
}

export function record(overrides: Partial<RecordEntry> = {}): RecordEntry {
  return {
    id: 'vj-1',
    createdAt: 1_700_000_000_000,
    channel: 'remote',
    provider: 'qwen',
    modelId: 'qwen-vl-max-latest',
    imageBytes: 1024,
    textChars: 3,
    elapsedMs: 120,
    errorKind: null,
    callerTag: 'vision-service-page',
    ...overrides,
  }
}

export function jobStatus(overrides: Partial<JobStatus> = {}): JobStatus {
  return {
    jobId: 'vj-1',
    state: 'completed',
    channel: 'remote',
    provider: 'qwen',
    modelId: 'qwen-vl-max-latest',
    elapsedMs: 120,
    imageBytes: 12,
    ...overrides,
  }
}

export function jobResult(overrides: Partial<JobResult> = {}): JobResult {
  return {
    jobId: 'vj-1',
    text: '一只猫',
    model: 'qwen-vl-max-latest',
    elapsedMs: 120,
    imageBytes: 12,
    ...overrides,
  }
}

export const DESKTOP_PARAMS = {
  appId: 'com.wasmnest.vision',
  uiContract: 'nsh-ui/1',
  initialRoute: '/',
  locale: 'zh-CN',
  theme: { preset: 'default', mode: 'system', resolved: 'light' },
  platform: 'linux',
  surface: 'main',
  contribution: false,
  appsControl: false,
  assets: ['icon.svg'],
}

export const MOBILE_PARAMS = { ...DESKTOP_PARAMS, platform: 'android' }
