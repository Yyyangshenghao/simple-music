import { describe, expect, it } from 'vitest'
import { bilibiliTrackDisplay } from './bilibili-track-display'
import type { Track } from '../types/domain'

const video: Track = {
  source: 'bilibili', provider: 'bilibili', type: 'song', id: 'BV1BZbSzZEGT',
  name: '【4K】周杰伦 - 晴天 MV', artist: '上传账号', artists: [],
  videoTitle: '【4K】周杰伦 - 晴天 MV', uploader: '上传账号',
}
const matched: Track = {
  source: 'netease', provider: 'netease', type: 'song', id: 186016,
  name: '晴天', artist: '周杰伦', artists: [{ id: 6452, name: '周杰伦' }],
}

describe('哔哩哔哩已识别身份展示', () => {
  it('使用平台规范歌名歌手，并保留视频原题和播放身份', () => {
    expect(bilibiliTrackDisplay(video, matched)).toEqual({
      name: '晴天', artist: '周杰伦', caption: video.videoTitle,
    })
    expect(video).toMatchObject({ source: 'bilibili', id: 'BV1BZbSzZEGT', artist: '上传账号' })
  })

  it('没有识别结果时沿用原题与 UP 主回退', () => {
    expect(bilibiliTrackDisplay(video)).toEqual({
      name: video.videoTitle, artist: 'UP 主 · 上传账号', caption: undefined,
    })
  })

  it('普通歌曲不受 B 站识别结果影响，同名原题不重复展示', () => {
    expect(bilibiliTrackDisplay(matched, matched)).toBeUndefined()
    expect(bilibiliTrackDisplay({ ...video, videoTitle: '晴天' }, matched)?.caption).toBeUndefined()
  })

  it('未识别时用投稿标签校正标题拆出的歌手', () => {
    const show = (title: string, tags: string[]) => bilibiliTrackDisplay({ ...video, name: title, videoTitle: title, bilibiliTags: tags })?.artist
    expect(show('在百万豪装录音棚大声听刘若英《后来》', ['音响', '刘若英'])).toBe('刘若英')
    expect(show('林俊杰《起风了》神级现场！我曾将青春翻涌成她！', ['林俊杰', '起风了'])).toBe('林俊杰')
    expect(show('【吴青峰】再听一次《起风了》，再唱一次青春的歌', ['吴青峰', '青春'])).toBe('吴青峰')
    expect(show('周杰伦——《晴天》', ['直播', '录屏'])).toBe('周杰伦')
    expect(show('《晴天》详细的指弹教学', ['周杰伦'])).toBe('UP 主 · 上传账号')
  })
})
