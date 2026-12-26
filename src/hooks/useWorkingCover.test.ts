import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { probeCover } from './useWorkingCover'

const src = 'http://p4.music.126.net/a==/1.jpg?param=840y840'
const swapped = 'http://p1.music.126.net/a==/1.jpg?param=840y840'
const original = 'http://p1.music.126.net/a==/1.jpg'
let image: { src: string; onload: (() => void) | null; onerror: (() => void) | null }
beforeEach(() => vi.stubGlobal('Image', class { src = ''; onload = null; onerror = null; constructor() { image = this } }))
afterEach(() => vi.unstubAllGlobals())

describe('背景封面探测', () => {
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
})
