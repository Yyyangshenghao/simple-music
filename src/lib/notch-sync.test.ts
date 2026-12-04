import { describe, expect, it } from 'vitest'
import { NOTCH_SPECTRUM_BARS, notchBarsFrom } from './notch-sync'

describe('notchBarsFrom', () => {
  it('全零频谱返回 null，交给刘海模拟律动', () => {
    expect(notchBarsFrom(new Uint8Array(1024))).toBeNull()
    expect(notchBarsFrom([])).toBeNull()
  })

  it('有声时输出固定条数且限制在 0–1', () => {
    const bars = notchBarsFrom(new Uint8Array(1024).fill(255))
    expect(bars).toHaveLength(NOTCH_SPECTRUM_BARS)
    for (const v of bars!) expect(v).toBeGreaterThan(0), expect(v).toBeLessThanOrEqual(1)
  })
})
