import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  state: undefined as unknown, hasState: false,
  effect: undefined as undefined | (() => void | (() => void)), deps: undefined as unknown[] | undefined,
  cleanup: undefined as void | (() => void), refresh: vi.fn(), remember: vi.fn(),
}))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    if (!h.hasState) { h.state = initial; h.hasState = true }
    return [h.state, (next: unknown) => { h.state = next }]
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => { h.effect = effect; nextDeps = deps },
}))
vi.mock('../../lib/image-cache-refresh', () => ({ refreshImageCache: h.refresh }))
vi.mock('../../lib/loaded-covers', () => ({ rememberLoadedCover: h.remember }))
let nextDeps: unknown[] = []

import { BLANK_IMAGE, COVER_RETRY_DELAYS_MS, COVER_RETRY_JITTER, CoverImage } from './CoverImage'

type Props = ComponentProps<typeof CoverImage>
type Img = ReactElement<ComponentProps<'img'>>
const URL_A = 'https://covers.test/a.jpg'
const URL_B = 'https://covers.test/b.jpg'

/** 渲染一次并按依赖变化执行 effect，等价于一次提交。 */
function render(props: Partial<Props> = {}) {
  const view = CoverImage({ src: URL_A, fallback: '占位', overlay: '标识', ...props }) as ReactElement<{ children: ReactNode }>
  if (!h.deps || nextDeps.some((dep, index) => !Object.is(dep, h.deps![index]))) {
    h.cleanup?.()
    h.cleanup = h.effect!()
    h.deps = nextDeps
  }
  const nodes = Children.toArray(view.props.children)
  const img = nodes.find((node): node is Img => isValidElement(node) && node.type === 'img')
  return { img, texts: nodes.filter(node => typeof node === 'string') }
}
const fail = (props?: Partial<Props>) => render(props).img!.props.onError!({} as never)
const waitRetry = async (index: number) => { await vi.advanceTimersByTimeAsync(COVER_RETRY_DELAYS_MS[index] * (1 + COVER_RETRY_JITTER)) }
async function exhaust(props?: Partial<Props>) {
  for (let index = 0; index < COVER_RETRY_DELAYS_MS.length; index++) { fail(props); render(props); await waitRetry(index) }
  fail(props)
}

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(h, { state: undefined, hasState: false, effect: undefined, deps: undefined, cleanup: undefined })
  h.refresh.mockReset().mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('CoverImage', () => {
  it.each(['', undefined])('没有地址时直接显示占位（src=%s）', src => {
    expect(render({ src })).toEqual({ img: undefined, texts: ['占位'] })
  })

  it('正常加载时显示图片与标识，透传属性，不发起刷新', async () => {
    const onLoad = vi.fn()
    const { img, texts } = render({ className: 'cover', loading: 'lazy', onLoad })
    expect(img!.props).toMatchObject({ src: URL_A, alt: '', className: 'cover', loading: 'lazy' })
    const event = { currentTarget: { naturalWidth: 200 } }
    img!.props.onLoad!(event as never)
    expect(onLoad).toHaveBeenCalledWith(event)
    expect(h.remember).toHaveBeenCalledWith(URL_A, 200)
    expect(texts).toEqual(['标识'])
    await vi.runAllTimersAsync()
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('失败后先换成透明图，且透明图的加载不会通知调用方', () => {
    const onLoad = vi.fn()
    const onError = vi.fn()
    fail({ onLoad, onError })
    expect(onError).toHaveBeenCalledOnce()
    const { img } = render({ onLoad, onError })
    expect(img!.props.src).toBe(BLANK_IMAGE)
    expect(img!.props.onLoad).toBeUndefined()
    expect(img!.props.onError).toBeUndefined()
  })

  it('等缓存刷新完成后才重新加载原地址', async () => {
    let done!: () => void
    h.refresh.mockReturnValue(new Promise<void>(resolve => { done = resolve }))
    fail(); render()
    await waitRetry(0)
    expect(h.refresh).toHaveBeenCalledWith(URL_A, expect.any(AbortSignal))
    expect(render().img!.props.src).toBe(BLANK_IMAGE)
    done()
    await vi.advanceTimersByTimeAsync(0)
    expect(render().img!.props.src).toBe(URL_A)
  })

  it.each([[0, 1], [0.999, 1 + COVER_RETRY_JITTER * 0.999]])('重试时间按随机数错开（random=%s）', async (random, factor) => {
    vi.spyOn(Math, 'random').mockReturnValue(random)
    fail(); render()
    const delay = COVER_RETRY_DELAYS_MS[0] * factor
    await vi.advanceTimersByTimeAsync(Math.floor(delay) - 1)
    expect(h.refresh).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2)
    expect(h.refresh).toHaveBeenCalledOnce()
  })

  it('重试次数用完后显示占位并去掉标识，不再请求', async () => {
    await exhaust()
    expect(render()).toEqual({ img: undefined, texts: ['占位'] })
    await vi.runAllTimersAsync()
    expect(h.refresh).toHaveBeenCalledTimes(COVER_RETRY_DELAYS_MS.length)
  })

  it('没有传占位时最终保留透明图，避免布局跳动', async () => {
    await exhaust({ fallback: undefined })
    expect(render({ fallback: undefined }).img!.props.src).toBe(BLANK_IMAGE)
  })

  it('等待期间换封面会取消旧重试，并立即加载新地址', async () => {
    fail(); render()
    expect(render({ src: URL_B }).img!.props.src).toBe(URL_B)
    await vi.runAllTimersAsync()
    expect(h.refresh).not.toHaveBeenCalled()
    expect(render({ src: URL_B }).img!.props.src).toBe(URL_B)
  })

  it('刷新途中换封面会中断请求，迟到的结果不影响新封面', async () => {
    let done!: () => void
    h.refresh.mockReturnValue(new Promise<void>(resolve => { done = resolve }))
    fail(); render()
    await waitRetry(0)
    const signal = h.refresh.mock.calls[0][1] as AbortSignal
    render({ src: URL_B })
    expect(signal.aborted).toBe(true)
    const before = h.state
    done()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.state).toBe(before)
  })

  it('旧封面彻底失败后，新封面重新拥有全部重试机会', async () => {
    await exhaust()
    fail({ src: URL_B })
    expect(render({ src: URL_B }).img!.props.src).toBe(BLANK_IMAGE)
    await waitRetry(0)
    expect(render({ src: URL_B }).img!.props.src).toBe(URL_B)
  })

  it('卸载时取消重试', async () => {
    fail(); render()
    h.cleanup!()
    await vi.runAllTimersAsync()
    expect(h.refresh).not.toHaveBeenCalled()
  })
})
