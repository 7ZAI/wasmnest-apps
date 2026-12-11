import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import i18n from '@/i18n'
import StructuredRunPanel from '@/components/projects/StructuredRunPanel.vue'
import type { RunView } from '@/composables/useProjects'
import type { AcpDiagnostics } from '@/composables/useAcp'

const execute = vi.fn()

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: {
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}(${JSON.stringify(params)})` : key,
      getI18n: () => ({ global: { t: (key: string) => key } }),
    },
    commands: { execute },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

function run(): RunView {
  return {
    id: 'run-1',
    projectId: 'p1',
    configId: '',
    agentId: 'codex',
    agentSessionId: 'sess-acp',
    title: 'ACP 节点',
    name: '项目 · Codex',
    status: 'running',
    launchMode: 'structured',
    adapterName: 'codex-acp',
    adapterVersion: '2.13.0',
    failureCode: 'permission-denied',
    failureSummary: 'network request denied by workspace policy',
    model: null,
    createdAt: '2026-12-11T10:00:00Z',
    startedAt: '2026-12-11T10:00:00Z',
    stoppedAt: null,
    updatedAt: '2026-12-11T10:00:10Z',
    active: true,
    truncated: false,
    bridgeSeenAt: '2026-12-11T10:00:10Z',
    bridgeConnected: true,
  }
}

function diagnostics(): AcpDiagnostics {
  return {
    runId: 'run-1',
    launchMode: 'structured',
    agentId: 'codex',
    adapterName: 'codex-acp',
    adapterVersion: '2.13.0',
    agentSessionId: 'sess-acp',
    sidecarRunId: 'sidecar-1',
    failureCode: 'permission-denied',
    failureSummary: 'network request denied by workspace policy',
    logPath: '/tmp/acp-run-1.log',
    logTail: 'event=permission decision=deny reason=network-denied\n',
  }
}

function mountPanel() {
  return mount(StructuredRunPanel, {
    props: { run: run() },
    global: {
      plugins: [i18n],
      provide: { pluginContext: makeContext() },
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  execute.mockImplementation(async (command: string) => {
    if (command === 'run.diagnostics') return diagnostics()
    throw new Error(`unexpected command: ${command}`)
  })
})

describe('StructuredRunPanel', () => {
  it('展示 adapter / 会话 / 失败原因，诊断日志收在 details 内', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.find('[data-testid="structured-run-panel"]').exists()).toBe(true)
    const text = wrapper.text()
    expect(text).toContain('codex-acp')
    expect(text).toContain('2.13.0')
    expect(text).toContain('sess-acp')
    expect(text).toContain('permission-denied')
    expect(text).toContain('network request denied by workspace policy')

    const details = wrapper.find('[data-testid="structured-run-diagnostics"]')
    expect(details.exists()).toBe(true)
    expect(details.element.tagName.toLowerCase()).toBe('details')
    expect(details.find('[data-testid="structured-run-log"]').text()).toContain(
      'reason=network-denied',
    )
    expect(details.find('[data-testid="structured-run-log-path"]').text()).toContain(
      '/tmp/acp-run-1.log',
    )
  })

  it('刷新只重取诊断摘要，不启动终端或轮询', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith('run.diagnostics', { runId: 'run-1' })

    await wrapper.find('[data-testid="structured-run-refresh"]').trigger('click')
    await flushPromises()
    expect(execute).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})