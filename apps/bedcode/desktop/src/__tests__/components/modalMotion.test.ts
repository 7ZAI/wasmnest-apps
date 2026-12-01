import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const componentRoot = resolve(__dirname, '../../components')
const agentComponentRoot = resolve(__dirname, '../../agents/components')
const pluginModal = readFileSync(resolve(componentRoot, 'PluginModal.vue'), 'utf8')
const modal = readFileSync(resolve(componentRoot, 'Modal.vue'), 'utf8')
const hubStyles = readFileSync(resolve(__dirname, '../../agents/hub-styles.css'), 'utf8')
const agentModals = [
  'LaunchSessionDialog.vue',
  'NodeBootstrapDialog.vue',
  'NodeRemoveDialog.vue',
  'ResumeSessionDialog.vue',
  'UninstallConfirmDialog.vue',
  'ProvidersTab.vue',
].map((file) => [file, readFileSync(resolve(agentComponentRoot, file), 'utf8')] as const)

function styleBlock(source: string): string {
  return source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
}

function withoutComments(source: string): string {
  return source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, '')
}

describe('modal motion', () => {
  it.each([
    ['PluginModal', pluginModal],
    ['Modal', modal],
  ])('%s should render immediately without a Vue enter transition', (_name, source) => {
    expect(source).not.toMatch(/<Transition\b/)
    expect(styleBlock(source)).not.toMatch(/modal-(?:enter|leave)|will-change/)
  })

  it.each(agentModals)(
    '%s should render immediately without an Agent Hub enter transition',
    (_name, source) => {
      expect(source).not.toMatch(/<Transition\s+name="ah-modal"/)
    },
  )

  it('should not define Agent Hub modal enter or leave animation rules', () => {
    expect(hubStyles).not.toMatch(/\.ah-modal-(?:enter|leave)/)
  })

  it('should keep modal overlays free of backdrop filters', () => {
    expect(withoutComments(pluginModal)).not.toMatch(/backdrop-filter/)
    expect(withoutComments(modal)).not.toMatch(/backdrop-filter/)
    expect(withoutComments(hubStyles)).not.toMatch(/\.ah-modal\s*\{[^}]*backdrop-filter/)
  })
})
