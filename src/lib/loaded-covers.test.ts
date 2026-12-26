import { beforeEach, describe, expect, it, vi } from 'vitest'

const netease = 'http://p3.music.126.net/a==/1.jpg'
let covers: typeof import('./loaded-covers')
beforeEach(async () => { vi.resetModules(); covers = await import('./loaded-covers') })

describe('复用已显示过的封面', () => {
  it('没有显示过时按所需尺寸请求', () => {
    expect(covers.loadedCoverOr(netease, 168)).toBe(`${netease}?param=168y168`)
    expect(covers.loadedCoverOr('', 168)).toBe('')
  })

  it.each([
    ['网易', netease, `${netease}?param=200y200`],
    ['QQ', 'https://y.gtimg.cn/music/photo_new/T002R800x800M000abc.jpg', 'https://y.gtimg.cn/music/photo_new/T002R300x300M000abc.jpg'],
    ['其他图床', 'https://covers.test/a.jpg', 'https://covers.test/a.jpg'],
  ])('%s：不同尺寸视为同一张图，返回已加载的地址', (_, original, shown) => {
    covers.rememberLoadedCover(shown, 200)
    expect(covers.loadedCoverOr(original, 168)).toBe(shown)
  })

  it('已显示的图不够清晰时不复用', () => {
    covers.rememberLoadedCover(`${netease}?param=96y96`, 96)
    expect(covers.loadedCoverOr(netease, 168)).toBe(`${netease}?param=168y168`)
  })

  it('保留较大的一张，后加载的小图不会顶掉它', () => {
    covers.rememberLoadedCover(`${netease}?param=512y512`, 512)
    covers.rememberLoadedCover(`${netease}?param=96y96`, 96)
    expect(covers.loadedCoverOr(netease, 168)).toBe(`${netease}?param=512y512`)
  })

  it('不同封面互不混用', () => {
    covers.rememberLoadedCover(`${netease}?param=200y200`, 200)
    const other = 'http://p3.music.126.net/b==/2.jpg'
    expect(covers.loadedCoverOr(other, 168)).toBe(`${other}?param=168y168`)
  })

  it('记录数量有上限，淘汰最久没显示的', () => {
    const url = (n: number) => `https://covers.test/${n}.jpg`
    const known = (n: number) => covers.loadedCoverOr(`${url(n)}`, 168)
    covers.rememberLoadedCover(`${netease}?param=200y200`, 200)
    for (let n = 0; n < 300; n++) covers.rememberLoadedCover(url(n), 200)
    expect(covers.loadedCoverOr(netease, 168)).toBe(`${netease}?param=168y168`)
    expect(known(299)).toBe(url(299))
  })
})
