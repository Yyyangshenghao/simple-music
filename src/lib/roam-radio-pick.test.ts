import { describe, expect, it } from 'vitest'
import type { ArtistInfo, Track } from '../types/domain'
import { drawSongs, singerOf, songKey, toSongs, type RoamPool } from './roam-radio-pick'

const track = (name: string, artist = '周杰伦', extra: Partial<Track> = {}) => ({ id: `${artist}-${name}`, source: 'qq', provider: 'qq', type: 'song', name, artist, artists: [{ name: artist }], duration: 200_000, ...extra }) as Track
const pool = (id: string, count: number, weight = 1): RoamPool => ({ id, weight, songs: toSongs(Array.from({ length: count }, (_, index) => track(`歌${index}`, id))) })
const none = new Set<string>()

describe('toSongs', () => {
  it('同一首歌只留一个版本，优先原版', () => {
    const songs = toSongs([track('晴天 (Live)'), track('晴天'), track('晴天 - Remix'), track('夜曲（电影主题曲）'), track('稻香 Live')])
    expect(songs.map(song => song.track.name)).toEqual(['晴天', '夜曲（电影主题曲）', '稻香 Live'])
  })
  it('去掉伴奏、片段和明确放不了的歌', () => {
    expect(toSongs([track('晴天(伴奏)'), track('开场', '周杰伦', { duration: 20_000 }), track('夜曲', '周杰伦', { source: 'netease', playable: false }), track('稻香')]).map(song => song.track.name)).toEqual(['稻香'])
  })
  it('以 Live 等词开头的歌名和分段歌曲不受影响', () => {
    expect(songKey(track('Live Forever'))).not.toBe(songKey(track('Forever')))
    expect(songKey(track('组曲 (Part 1)'))).not.toBe(songKey(track('组曲 (Part 2)')))
  })
})

describe('drawSongs', () => {
  it('有别人可选时不连着放同一位，一批里不重复', () => {
    for (let run = 0; run < 30; run++) {
      const { picks } = drawSongs({ pools: [pool('a', 30), pool('b', 30), pool('c', 30)], heard: none, queued: none, recent: ['a'], count: 12 })
      expect(picks).toHaveLength(12)
      expect(picks[0].artistId).not.toBe('a')
      for (let i = 1; i < picks.length; i++) expect(picks[i].artistId).not.toBe(picks[i - 1].artistId)
      expect(new Set(picks.map(pick => pick.key)).size).toBe(12)
    }
  })
  it('听过的和队列里的不再出现，整轮听完才重新开始', () => {
    const only = pool('a', 4)
    const [first, second, third] = only.songs.map(song => song.key)
    const partial = drawSongs({ pools: [only], heard: new Set([first, second]), queued: new Set([third]), recent: [], count: 5 })
    expect(partial.picks.map(pick => pick.track.name)).toEqual(['歌3'])
    expect(partial.restarted).toEqual([])
    const again = drawSongs({ pools: [only], heard: new Set(only.songs.map(song => song.key)), queued: new Set([first]), recent: [], count: 5 })
    expect(again.picks).toHaveLength(3)
    expect(again.restarted).toEqual(['a'])
  })
  it('热门歌机会更大，但冷门歌也会放到', () => {
    const counts = Array.from({ length: 60 }, () => 0)
    const big = pool('a', 60)
    for (let run = 0; run < 3000; run++) counts[Number(drawSongs({ pools: [big], heard: none, queued: none, recent: [], count: 1 }).picks[0].track.name.slice(1))]++
    const sum = (from: number, to: number) => counts.slice(from, to).reduce((a, b) => a + b, 0)
    expect(sum(0, 20)).toBeGreaterThan(sum(40, 60) * 1.5)
    expect(sum(40, 60)).toBeGreaterThan(200)
  })
  it('常被跳过的歌手出现得少；曲库为空的歌手不影响其他人', () => {
    let liked = 0
    for (let run = 0; run < 60; run++) liked += drawSongs({ pools: [pool('a', 40), pool('b', 40, 0.3), pool('c', 40), pool('d', 0)], heard: none, queued: none, recent: [], count: 12 }).picks.filter(pick => pick.artistId === 'b').length
    expect(liked / 60).toBeLessThan(3.6)
    expect(liked / 60).toBeGreaterThan(0.5)
  })
})

describe('singerOf', () => {
  it('合唱以排在前面的为准，不认识的不算', () => {
    const artists = ['陈奕迅', '王菲'].map(name => ({ id: name, name, source: 'qq', avatar: '' })) as ArtistInfo[]
    expect(singerOf(track('因为爱情', '', { artists: [{ name: '陈奕迅' }, { name: '王菲' }] as Track['artists'] }), artists)?.name).toBe('陈奕迅')
    expect(singerOf(track('晴天'), artists)).toBeUndefined()
    expect(singerOf(null, artists)).toBeUndefined()
  })
})
