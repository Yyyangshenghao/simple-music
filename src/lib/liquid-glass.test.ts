import { describe, expect, it } from 'vitest'
import { displacementPixels, mapDensity } from './liquid-glass'

const at = (map: ReturnType<typeof displacementPixels>, x: number, y: number) => {
  const i = (y * map.width + x) * 4
  return [map.data[i], map.data[i + 1]]
}

describe('displacementPixels', () => {
  const map = displacementPixels({ width: 120, height: 40, radius: 20, bevel: 12 })

  it('斜面以内保持不动', () => {
    expect(at(map, 60, 20)).toEqual([128, 128])
  })

  it('边缘沿法线向内取样', () => {
    // 左缘向右取（R>128），右缘向左取（R<128），上缘向下取（G>128），下缘向上取（G<128）
    expect(at(map, 30, 0)[1]).toBeGreaterThan(128)
    expect(at(map, 30, 39)[1]).toBeLessThan(128)
    expect(at(map, 0, 20)[0]).toBeGreaterThan(128)
    expect(at(map, 119, 20)[0]).toBeLessThan(128)
  })

  it('左右、上下对称', () => {
    const [left] = at(map, 2, 20)
    const [right] = at(map, 117, 20)
    expect(left - 128).toBeCloseTo(128 - right, -1)
    const [, top] = at(map, 50, 2)
    const [, bottom] = at(map, 50, 37)
    expect(top - 128).toBeCloseTo(128 - bottom, -1)
  })

  it('按密度放大贴图', () => {
    const dense = displacementPixels({ width: 50, height: 20, radius: 10, bevel: 8 }, 2)
    expect([dense.width, dense.height]).toEqual([100, 40])
  })
})

it('贴图小控件跟随屏幕倍率，大面板不超过像素上限', () => {
  expect(mapDensity({ width: 36, height: 36 }, 2)).toBe(2)
  expect(mapDensity({ width: 36, height: 36 }, 1.5)).toBe(1.5)
  const wide = { width: 2216, height: 98 }
  const density = mapDensity(wide, 2)
  expect(wide.width * density * wide.height * density).toBeLessThanOrEqual(32_001)
})
