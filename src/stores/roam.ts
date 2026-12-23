import { create } from 'zustand'
import { serviceFor } from '../lib/service-registry'
import { providerAccountSession } from '../lib/provider-account-session'
import { appPlaylistTrackKey, useAppPlaylistsStore } from './app-playlists'
import { isProviderParticipating } from './providers'
import { useRecentPlaysStore } from './recent'
import {
  buildRoamTracks,
  computeDefaultSongCount,
  pickAdditionalTracks,
  pickArtistTracks,
  type RoamMode,
} from '../lib/roam-selection'
import { parseRoamDescription } from '../lib/roam-description'
import { artistNameKey, pickOpening, rankArtistAffinity, type AffinitySeed } from '../lib/artist-affinity'
import { popularArtists, withAvatar, withDeadline } from '../lib/artist-discovery'
import type { MusicService } from '../lib/music-service'
import type { ArtistInfo, Track } from '../types/domain'
import type { ProviderId } from '../providers/types'

/** 猜你喜欢歌手用的种子曲目池：收藏、平台听歌排行或账号最近歌曲。 */
async function fetchLikedTracks(service: MusicService): Promise<Track[]> {
  if (!service.getLikedPlaylist) return []
  try {
    const pl = await service.getLikedPlaylist()
    if (!pl) return []
    const sk = await service.getPlaylistSkeleton(pl.id)
    return sk.tracks ?? []
  } catch {
    return []
  }
}

/** 近期听的比多年前收藏的更能代表现在的口味：最近播放 > 听歌排行 > 收藏。 */
async function fetchAffinitySeeds(service: MusicService): Promise<AffinitySeed[]> {
  const [liked, ranking, recent] = await Promise.all([
    fetchLikedTracks(service),
    service.getListeningRanking?.().catch(() => []) ?? [],
    service.getRecentTracks?.().catch(() => []) ?? [],
  ])
  return [
    { tracks: liked, weight: 1, ordered: true },
    { tracks: ranking, weight: 1.4, ordered: true },
    { tracks: recent.slice(0, 100), weight: 1.6, ordered: true },
  ]
}

const OPENING_COUNT = 14
/** 开场固定出现的最常听歌手数，其余名额随机。 */
const OPENING_CORE = 8

/** 猜歌手无限流的过期守卫:音源切换/clearSuggestions 时自增,异步回调落地前核对,避免旧音源结果写进新会话。 */
let suggestionsSession = 0
let suggestionsScope = ''

/** generate 的过期守卫:reset(含切音源)/重选歌手时自增;在途生成迟到落地前核对,避免拿旧音源结果冲掉新会话。 */
let generateSession = 0

/** 网易云漫游歌单水合会话；切换候选范围或重置时作废迟到响应。 */
let hydrationSession = 0

/** 漫游结果先保存为应用歌单；旧版网易云漫游只读恢复，不再生成即写云端。 */

const STORAGE_KEY = 'simplemusic-roam-playlist'
const NETEASE_PLAYLIST_ID_KEY = 'simplemusic-roam-playlist-id-netease'
const NETEASE_PLAYLIST_NAME = '每日漫游'
/** 策展式选歌手,上限比原先「盲选自动生成」时代更宽松,但仍要防止歌单过度臃肿。 */
export const MAX_ARTISTS = 12
export const MAX_SONGS_PER_ARTIST = 30

/** 已选入的一位歌手：曲库池(懒加载一次)+ 当前已选曲目(可手动增删)+ 目标首数(驱动步进器增量填充)。 */
export interface RoamArtistEntry {
  artist: ArtistInfo
  pool: Track[]
  tracks: Track[]
  count: number
  /** 曲库池异步拉取中。 */
  loading: boolean
  /** 曲库池拉取失败(卡片上展示「加载失败/重试」,否则空曲库与失败无法区分,生成按钮静默禁用成死局)。 */
  loadFailed: boolean
}

export interface RoamPlaylist {
  date: string
  source: ProviderId | 'mixed'
  mode: RoamMode
  artists: { name: string }[]
  tracks: Track[]
  appPlaylistId?: string
}

export function saveRoamAsAppPlaylist(playlist: RoamPlaylist, fresh = false): string {
  if (playlist.appPlaylistId && useAppPlaylistsStore.getState().items.some(item => item.id === playlist.appPlaylistId)) return playlist.appPlaylistId
  const key = fresh ? crypto.randomUUID() : roamAppPlaylistKey(playlist)
  return useAppPlaylistsStore.getState().saveRoam(`漫游 · ${playlist.date}`, playlist.tracks, key)
}

export function roamAppPlaylistKey(playlist: RoamPlaylist): string {
  return JSON.stringify([playlist.date, playlist.source, playlist.tracks.map(appPlaylistTrackKey)])
}

export function todayKey(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * 读取最近漫游入口；旧本地快照首次读取时导入应用歌单。
 * 日期过期不再丢弃——上一份漫游歌单保留可继续播放,直到用户主动「重新选择」或重新生成覆盖。
 */
function loadValidPlaylist(): RoamPlaylist | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as RoamPlaylist
    if (!Array.isArray(data?.tracks)) return null
    if (!data.appPlaylistId) {
      try {
        data.appPlaylistId = saveRoamAsAppPlaylist(data)
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
      } catch { /* 保留旧漫游快照，存储恢复后可从页面再次导入。 */ }
    }
    return data
  } catch {
    return null
  }
}

function loadCachedNeteasePlaylistId(): string | null {
  if (typeof localStorage === 'undefined') return null
  return localStorage.getItem(NETEASE_PLAYLIST_ID_KEY)
}

function saveCachedNeteasePlaylistId(id: unknown): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(NETEASE_PLAYLIST_ID_KEY, String(id))
  } catch {
    /* 超配额放弃落盘,内存态仍可用 */
  }
}

function clearCachedNeteasePlaylistId(): void {
  if (typeof localStorage === 'undefined') return
  localStorage.removeItem(NETEASE_PLAYLIST_ID_KEY)
}

/** generate 失败原因归一为用户可读文案(原先整段 catch 静默,失败对用户完全不可见)。 */
function describeGenerateError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (msg.includes('HTTP 401')) return '网易云登录已失效，请重新登录后再试'
  if (msg === 'REQUEST_TIMEOUT') return '网络请求超时，请检查网络后重试'
  return `生成失败:${msg}`
}

interface RoamStore {
  playlist: RoamPlaylist | null
  /** 最近一次本地生成的应用歌单入口；与旧网易云远端恢复结果分槽保留。 */
  localPlaylist: RoamPlaylist | null
  entries: RoamArtistEntry[]
  mode: RoamMode
  scope: 'all' | ProviderId
  generating: boolean
  /** generate 最近一次失败原因(页面展示);成功/重试/重选歌手时清空。 */
  error: string | null
  /** 网易云真实歌单异步核实中(打开页面时可能要拉网络)。 */
  loading: boolean
  /** 网易云「每日漫游」歌单的真实 id(不存在时为 null)。仅当次会话内存态,持久化在 NETEASE_PLAYLIST_ID_KEY。 */
  neteasePlaylistId: unknown
  /** 本次挂载/音源会话是否已尝试过网易云真实歌单核实(避免重复请求)。 */
  neteaseHydrated: boolean
  /**
   * 选歌手画布确认时调用:整体替换已选歌手列表。已在 entries 里的歌手保留原有曲库池/已选曲目/首数
   * (不重新拉取,避免重开画布追加一位就把之前手动增删的曲目全冲掉);新加入的按人数摊算默认首数
   * (见 computeDefaultSongCount)异步拉曲库池。超过 MAX_ARTISTS 的部分丢弃。
   */
  confirmArtists(artists: ArtistInfo[]): void
  removeArtist(id: unknown, source?: ProviderId): void
  /** 曲库池拉取失败后重新拉取该歌手的曲库(卡片「重试」按钮)。 */
  retryArtistPool(id: unknown, source?: ProviderId): void
  /** 调整某位歌手的目标首数:调大从曲库池补(跳过已选),调小从尾部裁,不影响其他歌手。 */
  setArtistCount(id: unknown, count: number, source?: ProviderId): void
  /** 从该歌手曲库池里手动加入一首指定曲目(已存在则忽略)。 */
  addTrack(id: unknown, track: Track, source?: ProviderId): void
  /** 从该歌手已选曲目里移除一首(与 count 解耦,不会自动补位)。 */
  removeTrack(id: unknown, trackId: unknown, source?: ProviderId): void
  setMode(mode: RoamMode): void
  setScope(scope: 'all' | ProviderId): void
  generate(): Promise<void>
  reset(): void
  /** 网易云专属:核实账号里是否已有可复用的「每日漫游」真实歌单,核实结果写入 playlist/neteasePlaylistId。QQ(service 未实现相关方法)直接 no-op。 */
  ensureNeteaseHydrated(service: MusicService): Promise<void>

  /** 开场歌手，按常听程度排序；没有记录时由榜单歌手补足。 */
  suggestions: ArtistInfo[]
  suggestionsLoaded: boolean
  suggestionsLoading: boolean
  /** 首次拉取开场歌手;已加载/加载中则 no-op。 */
  loadSuggestions(sources: ProviderId[]): Promise<void>
  /** 音源切换等场景清空建议列表,下次 loadSuggestions 会重新拉取。 */
  clearSuggestions(): void
}

export const useRoamStore = create<RoamStore>((set, get) => {
  const initialLocalPlaylist = loadValidPlaylist()
  const sameArtist = (entry: RoamArtistEntry, id: unknown, source?: ProviderId): boolean =>
    String(entry.artist.id) === String(id) && (!source || entry.artist.source === source)

  /** 拉取一位歌手的曲库池并落盘;confirmArtists 与 retryArtistPool 共用。调用方需先把对应 entry 置为 loading。 */
  function loadPool(artist: ArtistInfo) {
    if (artist.source !== 'local' && !isProviderParticipating(artist.source)) {
      const providerSource = artist.source
      set((s) => ({
        entries: s.entries.filter((entry) => !sameArtist(entry, artist.id, providerSource)),
      }))
      return
    }
    serviceFor(artist.source)
      .getArtistSongs(artist.id)
      .then((pool) => {
        set((s) => ({
          entries: s.entries.map((e) =>
            sameArtist(e, artist.id, artist.source === 'local' ? undefined : artist.source)
              ? { ...e, pool, tracks: pickArtistTracks(pool, s.mode, e.count), loading: false, loadFailed: false }
              : e
          )
        }))
      })
      .catch(() => {
        set((s) => ({
          entries: s.entries.map((e) =>
            sameArtist(e, artist.id, artist.source === 'local' ? undefined : artist.source)
              ? { ...e, loading: false, loadFailed: true }
              : e
          )
        }))
      })
  }

  return {
  playlist: initialLocalPlaylist,
  localPlaylist: initialLocalPlaylist,
  entries: [],
  mode: 'hot',
  scope: 'all',
  generating: false,
  error: null,
  loading: false,
  neteasePlaylistId: null,
  neteaseHydrated: false,
  suggestions: [],
  suggestionsLoaded: false,
  suggestionsLoading: false,

  confirmArtists(artists) {
    const capped = artists.slice(0, MAX_ARTISTS)
    const defaultCount = computeDefaultSongCount(capped.length)
    generateSession++ // 歌手名单变了,在途 generate 的结果作废
    set((s) => {
      const byId = new Map(s.entries.map((e) => [`${e.artist.source}:${String(e.artist.id)}`, e]))
      // 复用的 loadFailed entry 趁这次确认自动重试,不用用户逐张卡片点「重试」
      const failedIds = new Set(s.entries
        .filter((e) => e.loadFailed && e.pool.length === 0)
        .map((e) => `${e.artist.source}:${String(e.artist.id)}`))
      return {
        generating: false,
        error: null,
        entries: capped.map((artist) => {
          const key = `${artist.source}:${String(artist.id)}`
          const existing = byId.get(key)
          if (existing && failedIds.has(key)) return { ...existing, loading: true, loadFailed: false }
          return existing ?? { artist, pool: [], tracks: [], count: defaultCount, loading: true, loadFailed: false }
        })
      }
    })

    for (const entry of get().entries) {
      if (!entry.loading || entry.pool.length > 0) continue // 复用已有的,跳过重新拉取
      loadPool(entry.artist)
    }
  },

  removeArtist(id, source) {
    set((s) => ({ entries: s.entries.filter((e) => !sameArtist(e, id, source)) }))
  },

  retryArtistPool(id, source) {
    const entry = get().entries.find((e) => sameArtist(e, id, source))
    if (!entry || entry.loading) return
    set((s) => ({
      entries: s.entries.map((e) => (sameArtist(e, id, source) ? { ...e, loading: true, loadFailed: false } : e))
    }))
    loadPool(entry.artist)
  },

  setArtistCount(id, rawCount, source) {
    const count = Math.max(1, Math.min(MAX_SONGS_PER_ARTIST, Math.round(rawCount)))
    set((s) => ({
      entries: s.entries.map((e) => {
        if (!sameArtist(e, id, source)) return e
        if (count <= e.tracks.length) return { ...e, count, tracks: e.tracks.slice(0, count) }
        const additional = pickAdditionalTracks(e.pool, e.tracks, s.mode, count - e.tracks.length)
        return { ...e, count, tracks: [...e.tracks, ...additional] }
      })
    }))
  },

  addTrack(id, track, source) {
    set((s) => ({
      entries: s.entries.map((e) => {
        if (!sameArtist(e, id, source)) return e
        if (e.tracks.some((t) => String(t.id) === String(track.id))) return e
        return { ...e, tracks: [...e.tracks, track] }
      })
    }))
  },

  removeTrack(id, trackId, source) {
    set((s) => ({
      entries: s.entries.map((e) =>
        sameArtist(e, id, source)
          ? { ...e, tracks: e.tracks.filter((t) => String(t.id) !== String(trackId)) }
          : e
      )
    }))
  },

  setMode(mode) {
    set({ mode })
  },

  setScope(scope) {
    generateSession++
    suggestionsSession++
    hydrationSession++
    set({
      scope,
      entries: [],
      error: null,
      generating: false,
      loading: false,
      neteaseHydrated: false,
      suggestions: [],
      suggestionsLoaded: false,
      suggestionsLoading: false,
    })
  },

  async ensureNeteaseHydrated(service) {
    if (get().neteaseHydrated) return
    if (!isProviderParticipating('netease')) return
    if (!service.createPlaylist) return // QQ:不实现相关方法,no-op
    const session = ++hydrationSession
    set({ neteaseHydrated: true, loading: true })
    try {
      let id: unknown = loadCachedNeteasePlaylistId()
      if (!id) {
        const candidates = await service.findUserPlaylistsByName!(NETEASE_PLAYLIST_NAME)
        if (hydrationSession !== session) return
        const match = candidates.find((p) => parseRoamDescription(p.description) !== null)
        if (match) {
          id = match.id
          saveCachedNeteasePlaylistId(id)
        }
      }
      if (!id) {
        set({ loading: false })
        return // 没有旧版远端漫游，生成流程仍保存为应用歌单。
      }
      const found = await service.getPlaylistWithDescription!(id)
      if (hydrationSession !== session) return
      if (!found) {
        clearCachedNeteasePlaylistId()
        set({ loading: false })
        return // 缓存的 id 查无此歌单(被删了),留在选歌手态
      }
      set({ neteasePlaylistId: id })
      const parsed = parseRoamDescription(found.playlist.description)
      if (parsed) {
        // 日期是否今天都展示这份歌单(过期的上一份仍可继续播放,直到用户重选/重新生成覆盖);
        // parsed.date 仍写入 playlist.date,仅用于页面区分「今日漫游」还是「上次漫游」文案。
        const playlist: RoamPlaylist = {
          date: parsed.date,
          source: 'netease',
          mode: get().mode,
          artists: parsed.artistNames.map((name) => ({ name })),
          tracks: found.tracks,
        }
        set({ playlist, loading: false })
      } else {
        set({ loading: false }) // 简介解不出来,留在选歌手态;neteasePlaylistId 已缓存,生成时复用
      }
    } catch {
      if (hydrationSession === session) set({ loading: false })
    }
  },

  async generate() {
    const { entries, mode } = get()
    if (entries.length === 0) return
    if (entries.some((entry) => entry.artist.source !== 'local' && !isProviderParticipating(entry.artist.source))) {
      set({ entries: [], generating: false, error: null })
      return
    }
    const session = generateSession
    set({ generating: true, error: null })
    const tracks = buildRoamTracks(entries.map((e) => e.tracks))
    const sources = [...new Set(tracks
      .map((track) => track.source)
      .filter((source): source is ProviderId => source !== 'local'))]
    const source: ProviderId | 'mixed' = sources.length === 1 ? sources[0] : 'mixed'
    const artists = entries.map((e) => ({ name: e.artist.name }))
    const date = todayKey()
    const playlist: RoamPlaylist = { date, source, mode, artists, tracks }
    if (generateSession !== session) return
    try {
      playlist.appPlaylistId = saveRoamAsAppPlaylist(playlist, true)
    } catch (error) {
      set({ generating: false, error: describeGenerateError(error) })
      return
    }
    set({ playlist, localPlaylist: playlist, generating: false, entries: [] })
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(playlist)) }
      catch { /* 完整内容已保存于应用歌单，最近漫游入口落盘失败不影响它。 */ }
    }
  },

  reset() {
    // generating 一并复位:生成请求卡死时切音源会触发本方法,若不清 generating,漫游页将永远卡在「生成中…」
    generateSession++ // 在途 generate 的结果作废,迟到落地时守卫会丢弃
    hydrationSession++
    set({ playlist: null, localPlaylist: null, entries: [], mode: 'hot', generating: false, error: null, loading: false, neteaseHydrated: false })
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY)
  },

  async loadSuggestions(sources) {
    const participatingSources = sources.filter(isProviderParticipating)
    const accounts = participatingSources.map(providerAccountSession)
    const scope = participatingSources.map((source, index) => `${source}:${accounts[index]}`).join(',')
    if (suggestionsScope !== scope) get().clearSuggestions()
    if (get().suggestionsLoaded || get().suggestionsLoading) return
    suggestionsScope = scope
    if (!participatingSources.length) {
      set({ suggestionsLoaded: true })
      return
    }
    set({ suggestionsLoading: true })
    const session = ++suggestionsSession
    const current = () => suggestionsSession === session && participatingSources.every((source, index) => isProviderParticipating(source) && providerAccountSession(source) === accounts[index])
    try {
      const seeds = (await Promise.all(participatingSources.map((source) => fetchAffinitySeeds(serviceFor(source))))).flat()
      if (!current()) return
      // 应用内播放记录不依赖登录，游客也能得到自己的名单。
      const plays = useRecentPlaysStore.getState().items.map(item => item.track)
      const ranked = rankArtistAffinity([...seeds, { tracks: plays, weight: 1.8, ordered: true }], 40)
        .filter((artist) => participatingSources.includes(artist.source))
        .slice(0, 24)
        .map(({ id, name, source }): ArtistInfo => ({ id, name, source, avatar: '' }))
      const opening = pickOpening(ranked, OPENING_COUNT, OPENING_CORE)
      if (opening.length < OPENING_COUNT) {
        const known = new Set(opening.map(artist => artistNameKey(artist.name)))
        const popular = await Promise.all(participatingSources.map((source) => withDeadline(popularArtists(source), 1500, [])))
        if (!current()) return
        // 各平台榜单轮流取，不让第一个平台占满。
        for (let index = 0; opening.length < OPENING_COUNT && popular.some(list => index < list.length); index++) {
          for (const list of popular) {
            const artist = list[index]
            if (!artist || opening.length >= OPENING_COUNT || known.has(artistNameKey(artist.name))) continue
            known.add(artistNameKey(artist.name))
            opening.push(artist)
          }
        }
      }
      const suggestions = await Promise.all(opening.map((artist) => withDeadline(withAvatar(artist), 1500, artist)))
      if (!current()) return
      set({ suggestions, suggestionsLoaded: true, suggestionsLoading: false })
    } catch {
      if (current()) set({ suggestionsLoaded: true, suggestionsLoading: false })
    } finally {
      if (suggestionsSession === session && !current()) set({ suggestionsLoaded: false, suggestionsLoading: false, suggestions: [] })
    }
  },

  clearSuggestions() {
    suggestionsSession++
    suggestionsScope = ''
    set({ suggestions: [], suggestionsLoaded: false, suggestionsLoading: false })
  }
  }
})
