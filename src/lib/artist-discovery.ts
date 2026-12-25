import { serviceFor } from './service-registry'
import { artistNameKey, rankArtistAffinity } from './artist-affinity'
import { loadToplistGroups } from './toplist-cache'
import type { ProviderId } from '../providers/types'
import type { ArtistInfo, Track } from '../types/domain'

/** 关系来源只给出名字时 artist 为空，由 resolveArtist 在目标平台找到对应歌手。 */
export interface RelatedArtist {
  name: string
  artist?: ArtistInfo
}

const CACHE_LIMIT = 80
const relatedCache = new Map<string, Promise<RelatedArtist[]>>()
const resolveCache = new Map<string, Promise<ArtistInfo | null>>()
const popularCache = new Map<ProviderId, Promise<ArtistInfo[]>>()

function remember<K, T>(cache: Map<K, Promise<T>>, key: K, load: () => Promise<T>, keep: (value: T) => boolean): Promise<T> {
  const hit = cache.get(key)
  if (hit) return hit
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  const pending = load()
  cache.set(key, pending)
  // 空结果和失败不留缓存，下次还能重试。
  void pending.then(value => { if (!keep(value)) cache.delete(key) }, () => cache.delete(key))
  return pending
}

export function clearArtistDiscovery(): void {
  relatedCache.clear()
  resolveCache.clear()
  popularCache.clear()
}

/** 曲库里的合作歌手，按合作次数排序，不含本人。 */
export function collaborators(tracks: Track[], selfName: string): string[] {
  const self = artistNameKey(selfName)
  const counts = new Map<string, { name: string; count: number }>()
  for (const track of tracks) {
    for (const { name } of track.artists ?? []) {
      const key = artistNameKey(name ?? '')
      if (!key || key === self) continue
      const entry = counts.get(key) ?? { name, count: 0 }
      entry.count++
      counts.set(key, entry)
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).map(entry => entry.name)
}

async function similarVia(source: ProviderId, id: unknown): Promise<ArtistInfo[]> {
  return await serviceFor(source).getSimilarArtists?.(id).catch(() => []) ?? []
}

/** 没有相似歌手接口的平台借 QQ 音乐的公开目录找关系，只取名字，不需要登录。 */
async function similarNames(name: string): Promise<string[]> {
  const key = artistNameKey(name)
  const same = (item: { id?: unknown; name: string }) => !!item.id && artistNameKey(item.name) === key
  const qq = serviceFor('qq')
  // 歌手搜索会被限流；歌曲搜索自带备用通道，从结果里取同名歌手的 id。
  const match = (await qq.searchArtists(name).catch(() => [])).find(same)
    ?? (await qq.searchTracks(name).catch(() => [])).flatMap(track => track.artists ?? []).find(same)
  return match ? (await similarVia('qq', match.id)).map(artist => artist.name) : []
}

/** 与某位歌手有关的人，按相关度排序：平台自带相似歌手优先，其次借来的名字，最后补合作歌手。 */
export function relatedArtists(artist: ArtistInfo): Promise<RelatedArtist[]> {
  if (artist.source === 'local') return Promise.resolve([])
  const source = artist.source
  // 只剩合作歌手说明关系来源暂时不可用，不留缓存，下次点选再试。
  let solid = false
  return remember(relatedCache, `${source}:${String(artist.id)}`, async () => {
    const own = await similarVia(source, artist.id)
    const found: RelatedArtist[] = own.map(item => ({ name: item.name, artist: item }))
    if (found.length < 6) {
      const [names, songs] = await Promise.all([
        source === 'qq' ? [] : similarNames(artist.name),
        serviceFor(source).getArtistSongs(artist.id).catch(() => [] as Track[]),
      ])
      solid = names.length > 0
      found.push(...names.map(name => ({ name })), ...collaborators(songs, artist.name).slice(0, 4).map(name => ({ name })))
    }
    const seen = new Set([artistNameKey(artist.name)])
    return found.filter(({ name }) => {
      const key = artistNameKey(name)
      return !!key && !seen.has(key) && !!seen.add(key)
    })
  }, list => solid || list.some(item => item.artist))
}

/** 在目标平台落实歌手：名字必须一致；缺头像时读取资料补上。 */
export function resolveArtist(related: RelatedArtist, source: ProviderId): Promise<ArtistInfo | null> {
  if (related.artist?.avatar) return Promise.resolve(related.artist)
  const key = artistNameKey(related.name)
  return remember(resolveCache, `${source}:${related.artist ? String(related.artist.id) : key}`, async () => {
    const hit = related.artist
      ?? (await serviceFor(source).searchArtists(related.name).catch(() => [])).find(item => artistNameKey(item.name) === key)
    // 部分平台的搜索结果会把英文名转成小写，沿用关系来源里的写法。
    return hit ? withAvatar({ ...hit, name: related.name }) : null
  }, artist => !!artist?.avatar)
}

/** 慢平台不拖住其他平台：到点先用备用值，请求照常完成并进缓存。 */
export function withDeadline<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(fallback), ms)
    work.then(value => { clearTimeout(timer); resolve(value) }, () => { clearTimeout(timer); resolve(fallback) })
  })
}

/** 部分平台的搜索结果不带头像（酷狗），从歌手资料补；补不到仍返回原歌手。 */
export async function withAvatar(artist: ArtistInfo): Promise<ArtistInfo> {
  if (artist.avatar || artist.source === 'local') return artist
  const detail = await serviceFor(artist.source).getArtistDetail(artist.id).catch(() => null)
  return detail?.avatar ? { ...artist, avatar: detail.avatar } : artist
}

/** 没有听歌记录时的开场歌手：取热门榜单（没有榜单接口的平台取热歌歌单）里出现最多的人。 */
export function popularArtists(source: ProviderId): Promise<ArtistInfo[]> {
  return remember(popularCache, source, async () => {
    const service = serviceFor(source)
    const charts = (service.getToplists ? await loadToplistGroups(source) : []).flatMap(group => group.entries.map(entry => entry.playlist))
    const hot = charts.filter(chart => /热歌|TOP\s*\d|飙升/i.test(chart.name)).slice(0, 2)
    const lists = hot.length ? hot : charts.length ? charts.slice(0, 2) : (await service.searchPlaylists?.('热歌榜').catch(() => []) ?? []).slice(0, 2)
    const tracks = await Promise.all(lists.map(list => service.getPlaylistSkeleton(list.id, { prefix: 100 }).then(result => result.tracks.slice(0, 300), () => [] as Track[])))
    return rankArtistAffinity(tracks.map(list => ({ tracks: list, weight: 1 })), 24)
      .filter(artist => artist.source === source)
      .map(({ id, name }) => ({ id, name, source, avatar: '' }))
  }, list => list.length > 0)
}

export interface RelatedChoice {
  related: RelatedArtist[]
  /** 其他已选歌手也关联到此人的次数。 */
  overlap(key: string): number
  /** 听歌记录里的喜好程度，0–1。 */
  affinity(key: string): number
  onCanvas(key: string): boolean
}

/**
 * 决定点选后长出谁：相关度打底，多位已选歌手的共同关联和听歌喜好加分；
 * 最后一个名额从其余人里随机抽，避免越选越窄。
 */
export function chooseRelated({ related, overlap, affinity, onCanvas }: RelatedChoice, count: number, random: () => number = Math.random): RelatedArtist[] {
  const scored = related
    .map((item, rank) => {
      const key = artistNameKey(item.name)
      return { item, key, score: 1 / (1 + rank * 0.3) + 0.6 * Math.min(3, overlap(key)) + 0.5 * affinity(key) }
    })
    .filter(({ key }) => !onCanvas(key))
    .sort((a, b) => b.score - a.score)
  if (scored.length <= count) return scored.map(({ item }) => item)
  const picked = scored.slice(0, count - 1)
  const rest = scored.slice(count - 1)
  return [...picked, rest[Math.floor(random() * rest.length)]].map(({ item }) => item)
}
