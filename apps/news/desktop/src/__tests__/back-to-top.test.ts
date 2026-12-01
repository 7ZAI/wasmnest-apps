import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import BackToTopButton from '../components/BackToTopButton.vue'

function context() {
  return { i18n: { t: (key: string) => key } }
}

/** 手动推进 requestAnimationFrame，让滚动动画在测试里可确定地跑完。 */
function stubFrames() {
  const queue = new Map<number, FrameRequestCallback>()
  let nextId = 1
  let now = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
    const id = nextId
    nextId += 1
    queue.set(id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    queue.delete(id)
  })
  return {
    flush(): void {
      let guard = 0
      while (queue.size) {
        guard += 1
        if (guard > 20) throw new Error('scroll animation did not settle')
        now += 100
        const pending = Array.from(queue.values())
        queue.clear()
        for (const callback of pending) callback(now)
      }
    },
  }
}

function stubReducedMotion(reduced = false): void {
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('BackToTopButton', () => {
  it('滚过阈值后浮出，点击平滑回顶并让出焦点', async () => {
    const target = document.createElement('div')
    document.body.appendChild(target)
    const wrapper = mount(BackToTopButton, {
      props: { target },
      global: { provide: { pluginContext: context() } },
    })
    const button = wrapper.get('button')
    expect(button.classes()).not.toContain('is-visible')
    expect(button.attributes('aria-label')).toBe('news.toolbar.backToTop')

    target.scrollTop = 300
    target.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(button.classes()).toContain('is-visible')

    const { flush } = stubFrames()
    stubReducedMotion()
    await button.trigger('click')
    expect(document.activeElement).toBe(target)
    expect(target.scrollTop).toBe(300)

    // 动画按帧推进，最后一帧精确落到顶部并隐藏按钮
    flush()
    await nextTick()
    expect(target.scrollTop).toBe(0)
    expect(button.classes()).not.toContain('is-visible')

    wrapper.unmount()
    target.remove()
  })

  it('减少动效偏好下直接跳回顶部', async () => {
    const target = document.createElement('div')
    document.body.appendChild(target)
    const wrapper = mount(BackToTopButton, {
      props: { target },
      global: { provide: { pluginContext: context() } },
    })
    const button = wrapper.get('button')

    target.scrollTop = 500
    target.dispatchEvent(new Event('scroll'))
    await nextTick()
    stubReducedMotion(true)
    await button.trigger('click')

    expect(target.scrollTop).toBe(0)
    expect(button.classes()).not.toContain('is-visible')

    wrapper.unmount()
    target.remove()
  })

  it('阈值以内不显示，切换容器后只跟随新容器', async () => {
    const first = document.createElement('div')
    const second = document.createElement('div')
    document.body.append(first, second)
    const wrapper = mount(BackToTopButton, {
      props: { target: first, threshold: 200 },
      global: { provide: { pluginContext: context() } },
    })
    const button = wrapper.get('button')

    first.scrollTop = 199
    first.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(button.classes()).not.toContain('is-visible')

    first.scrollTop = 201
    first.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(button.classes()).toContain('is-visible')

    await wrapper.setProps({ target: second })
    expect(button.classes()).not.toContain('is-visible')

    first.scrollTop = 500
    first.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(button.classes()).not.toContain('is-visible')

    second.scrollTop = 500
    second.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(button.classes()).toContain('is-visible')

    wrapper.unmount()
    first.remove()
    second.remove()
  })
})
