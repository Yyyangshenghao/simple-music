import type { ProviderId } from '../providers/types'
import type { Track } from '../types/domain'

/** 一批听歌证据：weight 是可信度，ordered 表示越靠前越常听/越近期，按位置衰减。 */
export interface AffinitySeed {
  tracks: Track[]
  weight: number
  ordered?: boolean
}

export interface ArtistAffinity {
  id: unknown
  name: string
  score: number
  source: ProviderId
}

/** 跨平台识别同一歌手用的名字键：忽略大小写、全半角与空白、分隔点。 */
export function artistNameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[\s·・.．'’-]+/g, '')
}

const GENERIC_NAMES = new Set(['群星', '未知歌手', '佚名', '华语群星', 'variousartists', 'unknown'].map(artistNameKey))

/** 位置衰减的半程：第 40 首的权重约降到开头的六成。 */
const ORDER_DECAY = 40

/**
 * 常听歌手打分。每批除以曲目数的平方根，几千首的红心歌单不会淹没近期几十首；
 * 合唱者只记一半；同名歌手跨平台合并计分，取证据最多的平台作为落点。
 * 本地歌曲只贡献分数，没有在线落点的歌手不返回。
 */
export function rankArtistAffinity(seeds: AffinitySeed[], limit = 18): ArtistAffinity[] {
  const people = new Map<string, { name: string; score: number; ids: Map<ProviderId, { id: unknown; score: number }> }>()
  for (const { tracks, weight, ordered } of seeds) {
    if (!tracks.length) continue
    const unit = weight / Math.sqrt(tracks.length)
    tracks.forEach((track, index) => {
      const position = ordered ? 0.4 + 0.6 * Math.exp(-index / ORDER_DECAY) : 1
      ;(track.artists ?? []).forEach((artist, order) => {
        if (!artist.name) return
        const key = artistNameKey(artist.name)
        if (!key || GENERIC_NAMES.has(key)) return
        const score = unit * position * (order === 0 ? 1 : 0.5)
        const person = people.get(key) ?? { name: artist.name, score: 0, ids: new Map() }
        person.score += score
        if (track.source !== 'local' && artist.id !== undefined && artist.id !== null && artist.id !== '') {
          const source = track.source as ProviderId
          const spot = person.ids.get(source) ?? { id: artist.id, score: 0 }
          spot.score += score
          person.ids.set(source, spot)
        }
        people.set(key, person)
      })
    })
  }
  return [...people.values()]
    .flatMap(({ name, score, ids }) => {
      const best = [...ids].sort((a, b) => b[1].score - a[1].score)[0]
      return best ? [{ id: best[1].id, name, score, source: best[0] }] : []
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/** 开场名单：最常听的固定出现，其余位置从后段随机抽，每次打开都有一点新鲜感。顺序保持分数高低。 */
export function pickOpening<T>(ranked: T[], count: number, core: number, random: () => number = Math.random): T[] {
  if (ranked.length <= count) return ranked
  const pool = ranked.map((_, index) => index).slice(core)
  const picked = new Set(ranked.slice(0, core).map((_, index) => index))
  while (picked.size < count) picked.add(pool.splice(Math.floor(random() * pool.length), 1)[0])
  return ranked.filter((_, index) => picked.has(index))
}
