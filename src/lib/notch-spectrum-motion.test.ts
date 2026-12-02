import { describe, expect, it } from 'vitest'
import { NOTCH_SPECTRUM_REST, NotchSpectrumMotion } from './notch-spectrum-motion'

const run = (m: NotchSpectrumMotion, input: number[] | null, ms: number, playing = true, start = 0) => {
  let t = start
  for (let i = 0; i < ms / 16; i++) { t += 16; m.step(input, 16, playing, t) }
  return t
}

describe('NotchSpectrumMotion', () => {
  it('快起慢落：上升明显快于回落', () => {
    const m = new NotchSpectrumMotion(4)
    run(m, [1, 1, 1, 1], 64)
    const rise = m.levels[0] - NOTCH_SPECTRUM_REST
    run(m, [1, 1, 1, 1], 60)
    const top = m.levels[0]
    run(m, [0, 0, 0, 0], 64)
    const fall = top - m.levels[0]
    expect(rise).toBeGreaterThan(fall * 2)
  })

  it('安静但有起伏的段落也能在鼓点处冲高', () => {
    const m = new NotchSpectrumMotion(4)
    let t = 0
    let top = 0
    for (let beat = 0; beat < 8; beat++) {
      t = run(m, [0.18, 0.18, 0.18, 0.18], 120, true, t)
      top = Math.max(top, m.levels[1])
      t = run(m, [0.04, 0.04, 0.04, 0.04], 350, true, t)
    }
    expect(top).toBeGreaterThan(0.7)
  })

  it('持续不变的响度不会一直顶满', () => {
    const m = new NotchSpectrumMotion(4)
    run(m, [0.9, 0.9, 0.9, 0.9], 4000)
    expect(m.levels[1]).toBeLessThan(0.5)
  })

  it('没有真实频谱时模拟律动有起伏，暂停后回落到静止', () => {
    const m = new NotchSpectrumMotion(6)
    let t = 0
    const samples: number[] = []
    for (let i = 0; i < 120; i++) { t += 16; samples.push(m.step(null, 16, true, t)[0]) }
    expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.3)
    run(m, null, 2000, false, t)
    expect(m.isResting()).toBe(true)
  })
})
