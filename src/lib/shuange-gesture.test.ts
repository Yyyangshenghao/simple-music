import { describe, expect, it } from 'vitest'
import { releaseStep, WheelStepper } from './shuange-gesture'

function run(deltas: number[], interval = 16): number[] {
  const stepper = new WheelStepper()
  return deltas.map((delta, i) => stepper.push(delta, i * interval).step).filter(step => step !== 0)
}
const flick = [4, 14, 30, 46, 52, 48, 42, 36, 30, 26, 22, 18, 15, 12, 10, 8, 7, 6, 5, 4, 3, 3, 2, 2, 1, 1]

describe('滚动切歌', () => {
  it('触控板一次拨动连同惯性只切一首，方向跟随滚动', () => {
    expect(run(flick)).toEqual([1])
    expect(run(flick.map(delta => -delta))).toEqual([-1])
  })
  it('很长的惯性也不会多切', () => {
    expect(run(Array.from({ length: 120 }, (_, i) => 90 * Math.exp(-i / 22)))).toEqual([1])
  })
  it('惯性未停时再次拨动能接着切', () => {
    expect(run([...flick, ...flick])).toEqual([1, 1])
  })
  it('鼠标滚轮每格切一首，持续快滚则稳定连切', () => {
    expect(run([100, 100, 100], 300)).toEqual([1, 1, 1])
    expect(run(Array(20).fill(100), 60)).toEqual([1, 1, 1])
  })
  it('轻微滚动只给出预拉比例', () => {
    expect(new WheelStepper().push(15, 0)).toEqual({ step: 0, pull: 0.25 })
  })
})

describe('松手判断', () => {
  it('越过四分之一或快速甩动才切歌', () => {
    expect(releaseStep(0.1, 0)).toBe(0)
    expect(releaseStep(0.3, 0)).toBe(1)
    expect(releaseStep(0.08, 3)).toBe(1)
    expect(releaseStep(-0.3, 0)).toBe(-1)
  })
  it('拖过去又往回甩时留在原处', () => {
    expect(releaseStep(0.5, -1.5)).toBe(0)
  })
})
