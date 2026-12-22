import { describe, expect, it } from 'vitest'
import { bakedBlurScale, coverCrop, filterBlur, scaleFilterBlur } from './baked-blur'

describe('baked-blur', () => {
  it('模糊越重画布越小，轻模糊或无模糊不烘焙', () => {
    expect(bakedBlurScale(32, 2)).toBeCloseTo(0.125)
    expect(bakedBlurScale(8, 1)).toBeCloseTo(0.5)
    expect(bakedBlurScale(4, 1)).toBeNull()
    expect(bakedBlurScale(4, 2)).toBe(1)
    expect(bakedBlurScale(0, 2)).toBeNull()
  })

  it('只换算 blur 半径，其余滤镜原样保留', () => {
    const filter = 'blur(24px) brightness(0.55) saturate(1.2) blur(16px) saturate(0.8)'
    expect(filterBlur(filter)).toBe(24)
    expect(scaleFilterBlur(filter, 0.25)).toBe('blur(6px) brightness(0.55) saturate(1.2) blur(4px) saturate(0.8)')
    expect(filterBlur('url(#lift) saturate(1.1)')).toBe(0)
  })

  it('cover 裁切居中且不变形', () => {
    expect(coverCrop(100, 100, 200, 100)).toEqual([0, 25, 100, 50])
    expect(coverCrop(200, 100, 100, 100)).toEqual([50, 0, 100, 100])
  })
})
