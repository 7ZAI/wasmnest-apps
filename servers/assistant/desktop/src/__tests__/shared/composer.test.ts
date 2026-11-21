import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import Composer from '@nest-shared/components/Composer.vue'

const t = (key: string): string => key

describe('Composer', () => {
  it('输入后回车发送，发送后清空草稿', async () => {
    const wrapper = mount(Composer, { props: { streaming: false, t } })
    const input = wrapper.find('[data-testid="nest-composer-input"]')
    await input.setValue('  你好 Nest  ')

    await input.trigger('keydown', { key: 'Enter', shiftKey: false })
    expect(wrapper.emitted('send')).toEqual([['你好 Nest']])
    expect((input.element as HTMLTextAreaElement).value).toBe('')
  })

  it('输入法组字中的回车不发送（含 Safari 的 keyCode 229 兜底）', async () => {
    const wrapper = mount(Composer, { props: { streaming: false, t } })
    const input = wrapper.find('[data-testid="nest-composer-input"]')
    await input.setValue('正在输入')

    await input.trigger('keydown', { key: 'Enter', shiftKey: false, isComposing: true })
    expect(wrapper.emitted('send')).toBeUndefined()

    await input.trigger('keydown', { key: 'Enter', shiftKey: false, keyCode: 229 })
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('Shift+Enter 只换行，不发送', async () => {
    const wrapper = mount(Composer, { props: { streaming: false, t } })
    const input = wrapper.find('[data-testid="nest-composer-input"]')
    await input.setValue('第一行')

    await input.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('流式进行中仍可输入草稿，发送键变为停止键', async () => {
    const wrapper = mount(Composer, { props: { streaming: true, t } })
    const input = wrapper.find('[data-testid="nest-composer-input"]')
    expect(input.attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-testid="nest-composer-send"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="nest-composer-stop"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nest-composer-stop-lock"]').exists()).toBe(true)

    await input.setValue('下一条草稿')
    await input.trigger('keydown', { key: 'Enter', shiftKey: false })
    expect(wrapper.emitted('send')).toBeUndefined()
  })

  it('模型入口与记忆清单在功能行内，模型入口可打开设置', async () => {
    const wrapper = mount(Composer, {
      props: {
        streaming: false,
        t,
        modelLabel: 'DeepSeek · deepseek-chat',
        memoryFacts: [{ id: 'f-1', key: '偏好语言', value: '简体中文' }],
      },
    })

    const model = wrapper.find('[data-testid="nest-composer-model"]')
    expect(model.text()).toContain('DeepSeek · deepseek-chat')
    await model.trigger('click')
    expect(wrapper.emitted('open-settings')).toHaveLength(1)

    const memory = wrapper.find('[data-testid="nest-memory-inject"]')
    expect(memory.text()).toContain('assistant.memory.chip')
    expect(wrapper.find('.nest-composer__memory-item').text()).toContain('偏好语言')
  })

  it('输入框与隐藏 label 关联，错误文案可被读屏关联', () => {
    const wrapper = mount(Composer, {
      props: { streaming: false, t, errorMessage: '没有可用供应商' },
    })
    const input = wrapper.find('[data-testid="nest-composer-input"]')
    const id = input.attributes('id')
    expect(id).toBeTruthy()
    expect(wrapper.find(`label[for="${id}"]`).exists()).toBe(true)
    expect(input.attributes('aria-describedby')).toBe(
      wrapper.find('[data-testid="nest-composer-error"]').attributes('id'),
    )
  })
})
