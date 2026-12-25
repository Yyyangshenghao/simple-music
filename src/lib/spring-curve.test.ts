import { describe, expect, it } from 'vitest'
import { glassPanelMotion, glassSegmentMotion, glassSelectMotion, sliderLensRise } from './motion-presets'
import { glideSettled, retarget, stepGlide, type GlideState } from './slider-glide'

const samples = (ease: string) => ease.slice(7, -1).split(',').map(Number)

describe('弹簧曲线采样', () => {
  it.each([
    ['面板', glassPanelMotion.grow], ['下拉', glassSelectMotion.grow],
    ['分段', glassSegmentMotion.slide], ['滑条透镜', sliderLensRise.ease],
  ])('%s从 0 平稳到 1，末尾没有跳变', (_, ease) => {
    const points = samples(ease)
    expect(points[0]).toBe(0)
    expect(points.at(-1)).toBe(1)
    expect(Math.abs(points.at(-2)! - 1)).toBeLessThan(0.004)
  })

  it('分段拉伸起止为原形且相邻帧变化平缓', () => {
    const { frames } = glassSegmentMotion
    expect(frames[0]).toEqual({ x: 1, y: 1 })
    expect(frames.at(-1)).toEqual({ x: 1, y: 1 })
    expect(Math.max(...frames.slice(1).map((f, i) => Math.abs(f.x - frames[i].x)))).toBeLessThan(0.06)
  })
})

describe('滑条跟手', () => {
  const lens = { spring: { stiffness: 324, damping: 22, mass: 1 }, max: 0.22, speed: 900 }
  const start = (): GlideState => ({ target: 0.2, gap: 0, stretch: 0, stretchSpeed: 0 })

  it('点按从原处滑向目标，不瞬移也不越过', () => {
    const state = start()
    retarget(state, 0.8)
    let shown = 0.2
    for (let i = 0; i < 60; i++) {
      const next = stepGlide(state, shown, 1 / 60, 220, lens)
      expect(next).toBeGreaterThanOrEqual(shown)
      expect(next).toBeLessThanOrEqual(0.8)
      shown = next
    }
    expect(shown).toBe(0.8)
    expect(glideSettled(state)).toBe(true)
  })

  it('追上后拖动零滞后，拉伸有上限且长帧不发散', () => {
    const state = start()
    let shown = 0.2
    for (let i = 0; i < 200; i++) {
      state.target = 0.2 + i / 400
      shown = stepGlide(state, shown, i % 20 ? 1 / 165 : 0.5, 220, lens)
      expect(shown).toBe(state.target)
      expect(Math.abs(state.stretch)).toBeLessThan(0.3)
    }
  })
})
