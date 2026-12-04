import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../types/domain'

const h = vi.hoisted(() => ({ fetchLyrics: vi.fn(), mode: vi.fn() }))
vi.mock('./lyrics-fetch', () => ({ fetchLyrics: h.fetchLyrics }))
vi.mock('./lyric-service', () => ({ lyricServiceMode: h.mode }))

import { fetchCandidateLyrics } from './bilibili-candidate-lyrics'

const song = (source: Track['source']): Track => ({ id: '1', source, provider: source, type: 'song', name: '晴天', artist: '周杰伦', artists: [], duration: 269000 })
const main = Array.from({ length: 10 }, (_, index) => ({ time: index * 5, text: `第${index + 1}句` }))

beforeEach(() => {
  vi.resetAllMocks()
  h.fetchLyrics.mockResolvedValue({ source: 'netease', main, aligned: [{ time: 20, text: '译文' }], roma: [], wordLines: [] })
})

describe('B 站候选歌曲歌词预览', () => {
  it('从播放位置所在句起取四句并带翻译', async () => {
    const lines = await fetchCandidateLyrics(song('netease'), 21, new AbortController().signal)
    expect(lines.map(line => line.text)).toEqual(['第5句', '第6句', '第7句', '第8句'])
    expect(lines[0].translation).toBe('译文')
  })

  it('靠近结尾时仍凑满四句，开头之前从第一句起', async () => {
    expect((await fetchCandidateLyrics(song('netease'), 999, new AbortController().signal)).map(line => line.text)).toEqual(['第7句', '第8句', '第9句', '第10句'])
    expect((await fetchCandidateLyrics(song('netease'), -1, new AbortController().signal))[0].text).toBe('第1句')
  })

  it('网易云、QQ 未登录时按游客取词，其他平台直接取', async () => {
    h.mode.mockReturnValue(null)
    const signal = new AbortController().signal
    await fetchCandidateLyrics(song('qq'), 0, signal)
    expect(h.fetchLyrics).toHaveBeenLastCalledWith(song('qq'), [], signal, true, true, false, 'guest')
    await fetchCandidateLyrics(song('kugou'), 0, signal)
    expect(h.fetchLyrics).toHaveBeenLastCalledWith(song('kugou'), [], signal, false, true)
  })
})
