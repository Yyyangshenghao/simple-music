import { artistNameKey } from './artist-affinity'
import { isCatalogUnavailable } from './track-availability'
import type { ArtistInfo, Track } from '../types/domain'

/** 漫游选歌：谁来唱、唱哪首。只做计算，不碰网络与播放器。 */

const BRACKETS = /\s*[(（[【](?!\s*(?:part|pt|vol|op|no)\b)[^)）\]】]*[)）\]】]/gi
const VERSION_TAIL = /\s*(?:[-–—]\s*|\s)(?:live|现场版?|remix|dj|demo|伴奏|纯音乐|instrumental|inst\.?|karaoke|acoustic|不插电|混音)(?:\s*版|\s+ver(?:sion|\.)?)?\s*$/i
const ACCOMPANIMENT = /伴奏|instrumental|\binst\b|karaoke|off vocal|纯音乐版/i
/** 过短的多为开场白、铃声或片段。 */
const MIN_DURATION_MS = 60_000

function baseTitle(name: string): string {
  const base = name.replace(BRACKETS, '').replace(VERSION_TAIL, '').trim()
  return base || name.trim()
}

/** 同一首歌的不同版本得到同一个键；不同平台的同一首也一样。 */
export function songKey(track: Track): string {
  return `${artistNameKey(baseTitle(track.name))}|${artistNameKey(track.artists?.[0]?.name ?? track.artist ?? '')}`
}

export interface RoamSong {
  key: string
  track: Track
}

/** 去掉放不了的、伴奏和片段；同一首歌只留一个版本，优先原版。保持平台给出的热度顺序。 */
export function toSongs(tracks: Track[]): RoamSong[] {
  const songs = new Map<string, RoamSong & { original: boolean }>()
  for (const track of tracks) {
    if (isCatalogUnavailable(track) || ACCOMPANIMENT.test(track.name)) continue
    if (track.duration && track.duration < MIN_DURATION_MS) continue
    const key = songKey(track)
    const original = baseTitle(track.name) === track.name.trim()
    const known = songs.get(key)
    if (!known) songs.set(key, { key, track, original })
    else if (original && !known.original) Object.assign(known, { track, original })
  }
  return [...songs.values()].map(({ key, track }) => ({ key, track }))
}

/** 热门歌机会更大，但冷门歌也会轮到：第 20 首的机会约为第一首的一半。 */
function drawSong(songs: RoamSong[], ranks: Map<string, number>, random: () => number): RoamSong {
  const weights = songs.map(song => 1 / (1 + ranks.get(song.key)! / 20))
  let at = random() * weights.reduce((sum, weight) => sum + weight, 0)
  return songs[Math.max(0, weights.findIndex(weight => (at -= weight) < 0))]
}

export interface RoamPool {
  id: string
  songs: RoamSong[]
  /** 出现机会，常被跳过的歌手低于 1。 */
  weight: number
}

export interface RoamPick extends RoamSong {
  artistId: string
}

export interface RoamDraw {
  picks: RoamPick[]
  /** 已经整轮听完、这次重新开始的歌手。 */
  restarted: string[]
}

/**
 * 抽一批歌：越久没唱的歌手机会越大，有别人可选时不连着放同一位。
 * recent 是最近的歌手，最新的在最后；heard 听过、queued 已在队列里。
 */
export function drawSongs({ pools, heard, queued, recent, count, random = Math.random }: {
  pools: RoamPool[]
  heard: ReadonlySet<string>
  queued: ReadonlySet<string>
  recent: string[]
  count: number
  random?: () => number
}): RoamDraw {
  const taken = new Set(queued)
  const restarted: string[] = []
  const order = [...recent]
  const ranks = new Map(pools.map(pool => [pool.id, new Map(pool.songs.map((song, index) => [song.key, index]))]))
  const candidates = new Map(pools.map(pool => {
    const fresh = pool.songs.filter(song => !heard.has(song.key))
    if (fresh.some(song => !taken.has(song.key)) || !pool.songs.length) return [pool.id, fresh]
    restarted.push(pool.id)
    return [pool.id, pool.songs]
  }))
  const picks: RoamPick[] = []
  while (picks.length < count) {
    const open = pools.flatMap(pool => {
      const songs = candidates.get(pool.id)!.filter(song => !taken.has(song.key))
      return songs.length ? [{ pool, songs }] : []
    })
    if (!open.length) break
    const others = open.filter(({ pool }) => pool.id !== order.at(-1))
    const turn = others.length ? others : open
    const chances = turn.map(({ pool }) => {
      const last = order.lastIndexOf(pool.id)
      const waited = last < 0 ? pools.length + 1 : Math.min(pools.length + 1, order.length - last)
      return pool.weight * waited ** 2
    })
    let at = random() * chances.reduce((sum, chance) => sum + chance, 0)
    const { pool, songs } = turn[Math.max(0, chances.findIndex(chance => (at -= chance) < 0))]
    const song = drawSong(songs, ranks.get(pool.id)!, random)
    taken.add(song.key)
    order.push(pool.id)
    picks.push({ ...song, artistId: pool.id })
  }
  return { picks, restarted }
}

/** 这首歌属于哪位选中的歌手；合唱以排在前面的为准。 */
export function singerOf(track: Track | null | undefined, artists: ArtistInfo[]): ArtistInfo | undefined {
  const names = track?.artists?.length ? track.artists.map(artist => artist.name) : [track?.artist ?? '']
  for (const name of names) {
    const key = artistNameKey(name ?? '')
    const hit = key && artists.find(artist => artistNameKey(artist.name) === key)
    if (hit) return hit
  }
  return undefined
}
