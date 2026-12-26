import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const src = 'http://p4.music.126.net/a==/1.jpg?param=840y840'
const swapped = 'http://p1.music.126.net/a==/1.jpg?param=840y840'
const original = 'http://p1.music.126.net/a==/1.jpg'
let image: { src: string; onload: (() => void) | null; onerror: (() => void) | null }
let probeCover: typeof import('./cover-probe').probeCover
let cover: typeof import('./cover-probe')
beforeEach(async () => {
  vi.stubGlobal('Image', class { src = ''; onload = null; onerror = null; constructor() { image = this } })
  vi.resetModules()
  cover = await import('./cover-probe')
  probeCover = cover.probeCover
})
afterEach(() => vi.unstubAllGlobals())

describe('封面探测', () => {
  it('原地址可用时不换', () => {
    const use = vi.fn()
    probeCover(src, use)
    expect(image.src).toBe(src)
    image.onload!()
    expect(use).not.toHaveBeenCalled()
  })

  it('依次换主机、取原图，用第一个成功的', () => {
    const use = vi.fn()
    probeCover(src, use)
    image.onerror!()
    expect(image.src).toBe(swapped)
    image.onerror!()
    expect(image.src).toBe(original)
    image.onload!()
    expect(use.mock.calls).toEqual([[original]])
  })

  it('全部失败后停止，不循环请求', () => {
    const use = vi.fn()
    probeCover(src, use)
    for (let count = 0; count < 5; count++) image.onerror!()
    expect(image.src).toBe(original)
    expect(use).not.toHaveBeenCalled()
  })

  it('取消后不再响应', () => {
    probeCover(src, vi.fn())()
    expect(image.onload).toBeNull()
    expect(image.onerror).toBeNull()
  })

  it('换地址成功后，别处显示同一封面直接用新地址；新地址失效仍会继续换', () => {
    probeCover(src)
    image.onerror!()
    image.onload!()
    expect(cover.recoveredCover(src)).toBe(swapped)
    const use = vi.fn()
    probeCover(src, use)
    expect(image.src).toBe(swapped)
    image.onerror!()
    expect(image.src).toBe(original)
    image.onload!()
    expect(use.mock.calls).toEqual([[original]])
  })

  it('原地址恢复可用后清除记录', () => {
    cover.rememberRecoveredCover(src, swapped)
    cover.rememberRecoveredCover(src, src)
    expect(cover.recoveredCover(src)).toBe(src)
  })

  it('记录数量有上限', () => {
    for (let n = 0; n <= 300; n++) cover.rememberRecoveredCover(`a${n}`, `b${n}`)
    expect(cover.recoveredCover('a0')).toBe('a0')
    expect(cover.recoveredCover('a300')).toBe('b300')
  })
})
