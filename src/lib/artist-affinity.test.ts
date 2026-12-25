import { describe, expect, it } from 'vitest'
import { artistNameKey, pickOpening, rankArtistAffinity } from './artist-affinity'
import type { MusicSource, Track } from '../types/domain'

function track(names: string[], source: MusicSource = 'netease'): Track {
  return { provider: source, source, type: 'song', id: Math.random(), name: 't', artist: names.join('/'), artists: names.map(name => ({ id: `${source}-${name}`, name })) }
}
const times = (count: number, make: () => Track) => Array.from({ length: count }, make)

describe('rankArtistAffinity', () => {
  it('近期几十首不会被几千首收藏淹没', () => {
    const liked = [...times(60, () => track(['旧爱'])), ...times(2000, () => track(['路人' + Math.random()]))]
    const recent = times(20, () => track(['新欢']))
    const [first] = rankArtistAffinity([{ tracks: liked, weight: 1 }, { tracks: recent, weight: 1.6, ordered: true }])
    expect(first.name).toBe('新欢')
  })

  it('同名歌手跨平台合并，落在证据最多的平台', () => {
    const result = rankArtistAffinity([{ tracks: [track(['周杰伦'], 'qq'), track(['周杰伦'], 'qq'), track(['周杰伦'], 'netease')], weight: 1 }])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ name: '周杰伦', source: 'qq', id: 'qq-周杰伦' })
  })

  it('有序列表越靠前分越高，合唱者只计一半', () => {
    const ordered = rankArtistAffinity([{ tracks: [track(['前']), ...times(60, () => track(['群星'])), track(['后'])], weight: 1, ordered: true }])
    expect(ordered.map(artist => artist.name)).toEqual(['前', '后'])
    const duet = rankArtistAffinity([{ tracks: [track(['主唱', '合唱'])], weight: 1 }])
    expect(duet[1].score).toBeCloseTo(duet[0].score / 2)
  })

  it('本地歌曲只加分，没有在线落点的歌手不返回；缺 id 或名字的跳过', () => {
    expect(rankArtistAffinity([{ tracks: [track(['仅本地'], 'local')], weight: 1 }])).toEqual([])
    const broken = { ...track([]), artists: [{ id: undefined, name: 'X' }, { id: 3, name: '' }] } as unknown as Track
    expect(rankArtistAffinity([{ tracks: [broken], weight: 1 }])).toEqual([])
  })

  it('名字键忽略大小写、空白与分隔点', () => {
    expect(artistNameKey('G.E.M. 邓紫棋')).toBe(artistNameKey('g.e.m.邓紫棋'))
  })
})

describe('pickOpening', () => {
  it('最常听的固定出现，其余随机抽取，保持分数顺序且不重复', () => {
    const ranked = Array.from({ length: 24 }, (_, index) => index)
    const picked = pickOpening(ranked, 14, 8, () => 0.99)
    expect(picked).toHaveLength(14)
    expect(picked.slice(0, 8)).toEqual(ranked.slice(0, 8))
    expect(picked).toEqual([...new Set(picked)].sort((a, b) => a - b))
  })
})
