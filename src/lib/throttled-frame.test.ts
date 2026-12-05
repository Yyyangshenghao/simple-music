import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startThrottledFrameLoop } from './throttled-frame'

let frames: FrameRequestCallback[] = []
const run = (now: number) => { const pending = frames; frames = []; pending.forEach(fn => fn(now)) }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  frames = []
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
  vi.stubGlobal('cancelAnimationFrame', () => { frames = [] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('限帧逐帧循环', () => {
  it('首帧立即排 rAF；之后先睡到下一帧前再排，30fps 不逐 vsync 唤醒', () => {
    const step = vi.fn()
    const stop = startThrottledFrameLoop(30, step)
    expect(frames).toHaveLength(1)
    run(0)
    expect(step).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(0)
    vi.advanceTimersByTime(20)
    expect(frames).toHaveLength(0)
    vi.advanceTimersByTime(15)
    expect(frames).toHaveLength(1)
    stop()
  })

  it('step 返回 false 时停止；取消后不再排帧', () => {
    const stop = startThrottledFrameLoop(60, () => false)
    run(0)
    vi.advanceTimersByTime(100)
    expect(frames).toHaveLength(0)
    stop()

    const step = vi.fn()
    const cancel = startThrottledFrameLoop(60, step)
    run(0)
    cancel()
    vi.advanceTimersByTime(100)
    expect(frames).toHaveLength(0)
    expect(step).toHaveBeenCalledTimes(1)
  })
})
