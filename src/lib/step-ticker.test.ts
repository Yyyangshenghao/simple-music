import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { breatheOpacity, subscribeStepTicker } from './step-ticker'

describe('step-ticker', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('同周期共用一个定时器，全部退订后停止', () => {
    const a = vi.fn()
    const b = vi.fn()
    const stopA = subscribeStepTicker(90, a)
    const stopB = subscribeStepTicker(90, b)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(180)
    expect(a).toHaveBeenCalledTimes(2)
    stopA()
    vi.advanceTimersByTime(90)
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(3)
    stopB()
    stopB()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('标题呼吸往返对称，不越出原范围', () => {
    const cycle = Array.from({ length: 16 }, (_, step) => breatheOpacity(step))
    expect(cycle[0]).toBeCloseTo(0.78)
    expect(cycle[7]).toBeCloseTo(0.9725)
    expect(cycle.slice(8)).toEqual(cycle.slice(0, 8).reverse())
    expect(breatheOpacity(16)).toBe(cycle[0])
  })
})
