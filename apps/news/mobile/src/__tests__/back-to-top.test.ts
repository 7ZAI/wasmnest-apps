import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import BackToTopButton from '../components/BackToTopButton.vue'

function context() {
  return { i18n: { t: (key: string) => key } }
}

function isShown(wrapper: ReturnType<typeof mount>): boolean {
  return wrapper.get('button').classes().includes('is-visible')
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

describe('BackToTopButton（移动）', () => {
  it('滚过阈值后浮出，点击平滑回顶', async () => {
    const target = document.createElement('div')
    document.body.appendChild(target)
    const wrapper = mount(BackToTopButton, {
      props: { target },
      global: { provide: { pluginContext: context() } },
    })
    const button = wrapper.get('button')
    expect(isShown(wrapper)).toBe(false)
    expect(button.attributes('aria-label')).toBe('news.toolbar.backToTop')

    target.scrollTop = 300
    target.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(isShown(wrapper)).toBe(true)

    const { flush } = stubFrames()
    stubReducedMotion()
    await button.trigger('click')
    expect(target.scrollTop).toBe(300)

    flush()
    await nextTick()
    expect(target.scrollTop).toBe(0)
    expect(isShown(wrapper)).toBe(false)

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
    expect(isShown(wrapper)).toBe(false)

    wrapper.unmount()
    target.remove()
  })

  it('设置页模式自动找到最近的可滚动祖先并监听', async () => {
    const scroller = document.createElement('div')
    scroller.style.overflowY = 'auto'
    const host = document.createElement('div')
    scroller.appendChild(host)
    document.body.appendChild(scroller)

    const wrapper = mount(BackToTopButton, {
      props: { autoDetect: true, mode: 'page' },
      attachTo: host,
      global: { provide: { pluginContext: context() } },
    })
    expect(wrapper.get('button').classes()).toContain('is-page')
    expect(isShown(wrapper)).toBe(false)

    scroller.scrollTop = 400
    scroller.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(isShown(wrapper)).toBe(true)

    const { flush } = stubFrames()
    stubReducedMotion()
    await wrapper.get('button').trigger('click')
    flush()
    await nextTick()
    expect(scroller.scrollTop).toBe(0)
    expect(isShown(wrapper)).toBe(false)

    wrapper.unmount()
    scroller.remove()
  })
})
