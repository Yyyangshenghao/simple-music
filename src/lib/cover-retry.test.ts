import { describe, expect, it } from 'vitest'
import { coverRetryUrls } from './cover-retry'

describe('封面备用地址', () => {
  it.each([
    ['p4', 'p1'], ['p3', 'p1'], ['p1', 'p3'],
  ])('网易 %s 先换到 %s，再取原图', (from, to) => {
    expect(coverRetryUrls(`http://${from}.music.126.net/a==/1.jpg?param=320y320`)).toEqual([
      `http://${to}.music.126.net/a==/1.jpg?param=320y320`,
      `http://${to}.music.126.net/a==/1.jpg`,
    ])
  })

  it('本来就是原图时只换主机', () => {
    expect(coverRetryUrls('https://p2.music.126.net/a==/1.jpg')).toEqual(['https://p1.music.126.net/a==/1.jpg'])
  })

  it('保留用户歌单封面自带的处理链', () => {
    expect(coverRetryUrls('https://p2.music.126.net/a==/1.jpg?imageView&thumbnail=300y300')[0]).toContain('thumbnail=300y300')
  })

  it.each([
    '', '相对路径.jpg', 'data:image/png;base64,AA', 'https://y.gtimg.cn/a.jpg', 'http://127.0.0.1:4321/proxy/cover?url=x',
    'https://p1.music.126.net.evil.test/1.jpg?param=1y1',
  ])('其他地址没有备用：%s', src => expect(coverRetryUrls(src)).toEqual([]))
})
