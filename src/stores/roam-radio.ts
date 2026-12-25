import { create } from 'zustand'
import { artistKey } from '../lib/artist-picker-graph'
import { artistNameKey } from '../lib/artist-affinity'
import { relatedArtists, resolveArtist, withDeadline } from '../lib/artist-discovery'
import { removeQueueIndices, upcomingIndices } from '../lib/radio-refill'
import { isRoamContext, newRoamContext } from '../lib/roam-radio-context'
import { drawSongs, singerOf, songKey, toSongs, type RoamPick } from '../lib/roam-radio-pick'
import { serviceFor } from '../lib/service-registry'
import type { ArtistInfo, Track } from '../types/domain'
import { usePlayerStore } from './player'
import { usePlaylistStore } from './playlist'
import { isProviderParticipating } from './providers'
import { useSettingsStore } from './settings'

/**
 * 漫游：选几位歌手，应用一直替用户挑他们的歌。
 * 动作只在播放宿主里执行（见 playback-shared-stores 的 remoteActions），主窗口只读状态。
 */

const STORAGE_KEY = 'simplemusic-roam-radio'
const BATCH = 12
const PAGE = 50
/** 每位歌手最多读这么多首；先用第一页开播，之后每次续歌各多读一页。 */
const POOL_LIMIT = 300
/** 带上相近歌手时，每几首里有一首来自他们。 */
const GUEST_EVERY = 5
const HEARD_LIMIT = 3000
const FIRST_WAIT_MS = 2500

interface RoamRadioStore {
  artists: ArtistInfo[]
  /** 带上相近歌手。 */
  related: boolean
  starting: boolean
  error: string | null
  /** 开始一场新漫游；立即返回，进度看 starting / error。 */
  start(artists: ArtistInfo[]): void
  /** 停下来：不再续歌并暂停，队列保留。 */
  stop(): void
  setRelated(related: boolean): void
}

interface Pool {
  tracks: Track[]
  offset: number
  hasMore: boolean
  loading?: Promise<void>
}

const pools = new Map<string, Pool>()
/** 由漫游放进队列的歌；用户自己加的歌不归漫游管。 */
const placed = new Set<string>()
let heard = new Set<string>()
/** 歌手被跳过的净次数。 */
let skips: Record<string, number> = {}
let session = 0

const trackKey = (track: Track) => `${track.source}:${String(track.id)}`

function loadSaved(): { artists: ArtistInfo[]; related: boolean } {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (Array.isArray(data.heard)) heard = new Set(data.heard.filter((key: unknown) => typeof key === 'string'))
    if (data.skips && typeof data.skips === 'object') skips = data.skips
    return { artists: Array.isArray(data.artists) ? data.artists.filter((artist: ArtistInfo) => artist?.name && artist.source) : [], related: data.related === true }
  } catch {
    return { artists: [], related: false }
  }
}

function save(): void {
  const { artists, related } = useRoamRadioStore.getState()
  heard = new Set([...heard].slice(-HEARD_LIMIT))
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ artists, related, skips, heard: [...heard] })) }
  catch { /* 存不下只影响下次去重，不影响播放。 */ }
}

const usable = (artist: ArtistInfo) => artist.source !== 'local' && isProviderParticipating(artist.source)

/** 多读一页曲库；失败保留已有的歌，下次续歌再试。 */
function widen(artist: ArtistInfo): Promise<void> {
  const id = artistKey(artist)
  const pool = pools.get(id) ?? { tracks: [], offset: 0, hasMore: true }
  pools.set(id, pool)
  if (!pool.hasMore || pool.loading) return pool.loading ?? Promise.resolve()
  const service = serviceFor(artist.source)
  const page = service.getArtistSongsPage?.(artist.id, pool.offset, PAGE)
    ?? service.getArtistSongs(artist.id).then(songs => ({ songs, nextOffset: songs.length, hasMore: false }))
  pool.loading = page.then(({ songs, nextOffset, hasMore }) => {
    pool.tracks.push(...songs)
    pool.hasMore = hasMore && nextOffset > pool.offset && pool.tracks.length < POOL_LIMIT
    pool.offset = nextOffset
  }).catch(() => {}).finally(() => { pool.loading = undefined })
  return pool.loading
}

const tracksOf = (artist: ArtistInfo) => pools.get(artistKey(artist))?.tracks ?? []

/** 从某位选中歌手的相近歌手里挑一首。 */
async function drawGuest(artists: ArtistInfo[], queued: ReadonlySet<string>): Promise<Track | null> {
  const host = artists[Math.floor(Math.random() * artists.length)]
  const own = new Set(artists.map(artist => artistNameKey(artist.name)))
  const near = (await relatedArtists(host)).filter(item => !own.has(artistNameKey(item.name))).slice(0, 8)
  if (!near.length) return null
  const guest = await resolveArtist(near[Math.floor(Math.random() * near.length)], host.source as Exclude<ArtistInfo['source'], 'local'>)
  if (!guest) return null
  if (!tracksOf(guest).length) await widen(guest)
  const { picks } = drawSongs({ pools: [{ id: artistKey(guest), songs: toSongs(tracksOf(guest)), weight: 1 }], heard, queued, recent: [], count: 1 })
  return picks[0]?.track ?? null
}

/** 挑下一批歌。某位歌手暂时取不到就先用其他人的。 */
export async function nextRoamTracks(waitMs = 8000): Promise<Track[]> {
  const { related } = useRoamRadioStore.getState()
  const artists = useRoamRadioStore.getState().artists.filter(usable)
  if (!artists.length) return []
  const empty = artists.filter(artist => !tracksOf(artist).length)
  if (empty.length) await withDeadline(Promise.all(empty.map(widen)), waitMs, [])
  const queue = usePlaylistStore.getState().queue
  const queued = new Set(queue.map(songKey))
  const draw = () => drawSongs({
    pools: artists.map(artist => ({ id: artistKey(artist), songs: toSongs(tracksOf(artist)), weight: 0.75 ** Math.min(5, Math.max(0, skips[artistKey(artist)] ?? 0)) })),
    heard, queued, count: BATCH,
    recent: queue.slice(-20).flatMap(track => { const singer = singerOf(track, artists); return singer ? [artistKey(singer)] : [] }),
  })
  let { picks, restarted } = draw()
  // 读到的歌都听过了，曲库却还没读完：先往后读，不急着重放。
  const deeper = artists.filter(artist => restarted.includes(artistKey(artist)) && pools.get(artistKey(artist))?.hasMore)
  if (deeper.length) {
    await withDeadline(Promise.all(deeper.map(widen)), waitMs, [])
    ;({ picks, restarted } = draw())
  }
  forget(artists.filter(artist => restarted.includes(artistKey(artist))))
  // 开播后在后台把曲库读得更深，下一批就能抽到冷门歌。
  for (const artist of artists) void widen(artist)
  const tracks = picks.map((pick: RoamPick) => pick.track)
  if (related && tracks.length) {
    const guests = await withDeadline(
      Promise.all(Array.from({ length: Math.floor(tracks.length / GUEST_EVERY) }, () => drawGuest(artists, queued).catch(() => null))), waitMs, [])
    guests.forEach((guest, index) => { if (guest) tracks[(index + 1) * GUEST_EVERY - 1] = guest })
  }
  for (const track of tracks) placed.add(trackKey(track))
  return tracks
}

/** 整轮听完的歌手重新开始。 */
function forget(artists: ArtistInfo[]): void {
  for (const artist of artists) for (const { key } of toSongs(tracksOf(artist))) heard.delete(key)
}

export function markRoamHeard(track: Track): void {
  const key = songKey(track)
  heard.delete(key)
  heard.add(key)
  save()
}

/** 早早跳过的歌手以后少放一些，听完一首就恢复一点。 */
export function noteRoamListen(track: Track, skipped: boolean): void {
  const singer = singerOf(track, useRoamRadioStore.getState().artists)
  if (!singer) return
  const id = artistKey(singer)
  skips[id] = Math.min(5, Math.max(0, (skips[id] ?? 0) + (skipped ? 1 : -1)))
  save()
}

export const useRoamRadioStore = create<RoamRadioStore>((set, get) => ({
  ...(typeof localStorage === 'undefined' ? { artists: [], related: false } : loadSaved()),
  starting: false,
  error: null,

  start(artists) {
    if (!artists.length) return
    const current = ++session
    const { queue, queueContextId } = usePlaylistStore.getState()
    const keep = new Set(artists.map(artistKey))
    for (const id of pools.keys()) if (!keep.has(id)) pools.delete(id)
    for (const id of Object.keys(skips)) if (!keep.has(id)) delete skips[id]
    set({ artists, starting: true, error: null })
    save()
    void (async () => {
      // 先到的歌手先开播，都没到再多等一会儿。
      let tracks = await nextRoamTracks(FIRST_WAIT_MS)
      if (!tracks.length && session === current) tracks = await nextRoamTracks()
      if (session !== current) return
      const now = usePlaylistStore.getState()
      // 等待期间用户放了别的歌，不抢播放。
      if (now.queue !== queue || now.queueContextId !== queueContextId) return set({ starting: false })
      if (!tracks.length) return set({ starting: false, error: '暂时取不到这些歌手的歌曲，请稍后再试或换几位歌手' })
      // 单曲循环会一直停在第一首。
      if (useSettingsStore.getState().playMode === 'one') useSettingsStore.getState().setPlayMode('order')
      placed.clear()
      for (const track of tracks) placed.add(trackKey(track))
      usePlaylistStore.getState().setQueue(tracks, 0, newRoamContext())
      set({ starting: false })
    })().catch(() => { if (session === current) set({ starting: false, error: '漫游没能开始，请检查网络后重试' }) })
  },

  stop() {
    session++
    set({ starting: false })
    if (!isRoamContext(usePlaylistStore.getState().queueContextId)) return
    usePlaylistStore.setState({ queueContextId: null })
    usePlayerStore.getState().pause()
  },

  setRelated(related) {
    if (get().related === related) return
    set({ related })
    save()
    const context = usePlaylistStore.getState().queueContextId
    if (!isRoamContext(context)) return
    // 立刻换掉还没放的歌，不用等这一批播完；用户自己加的歌留着。
    void nextRoamTracks().then(tracks => {
      const playlist = usePlaylistStore.getState()
      if (!tracks.length || playlist.queueContextId !== context || get().related !== related) return
      const fresh = new Set(tracks.map(trackKey))
      removeQueueIndices(upcomingIndices().filter(index => {
        const key = trackKey(playlist.queue[index])
        return placed.has(key) && !fresh.has(key)
      }))
      void usePlaylistStore.getState().addManyToQueue(tracks)
    }).catch(() => {})
  },
}))
