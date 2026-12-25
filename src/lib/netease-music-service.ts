import { api } from './api'
import type { PlaylistManagementSession, PlatformPlaylistRef, PlatformPlaylistInspection, PlatformPlaylistMutation, PlatformPlaylistMutationResult, CollectionSubscription } from '../types/platform-playlist'
import type {
  MusicService,
  RadarPlaylist,
  PlaylistSkeleton,
  PlaylistDetailMeta,
  PlaylistRevision,
  PlaylistMeta,
  ToplistGroup,
  ToplistPreviewTrack,
  ArtistSongsPage,
} from './music-service'
import type { Track, Playlist, LyricLine, ArtistInfo } from '../types/domain'

export class NeteaseMusicService implements MusicService {
  async getRecommendPlaylists(page = 0): Promise<Playlist[]> {
    const res = await api.get<{ playlists: Playlist[] }>('/api/netease/recommend/playlists', { page })
    return res.playlists ?? []
  }

  async getPlaylistSkeleton(id: unknown, options: { prefix?: number } = {}): Promise<PlaylistSkeleton> {
    const res = await api.get<{ trackIds?: unknown[]; tracks?: Track[]; playlist?: PlaylistDetailMeta & { trackUpdateTime?: number | null } }>('/api/playlist/tracks', {
      id: id as string | number,
      ...(options.prefix ? { head: options.prefix } : {}),
    })
    const tracks = res.tracks ?? []
    const trackIds = res.trackIds?.length ? res.trackIds : tracks.map((t) => t.id)
    const meta = res.playlist ? { description: res.playlist.description, creator: res.playlist.creator, playCount: res.playlist.playCount } : undefined
    return { trackIds, tracks, updatedAt: res.playlist?.trackUpdateTime ?? null, meta }
  }

  async getPlaylistRevision(id: unknown): Promise<PlaylistRevision> {
    return api.get<PlaylistRevision>('/api/playlist/revision', { id: id as string | number })
  }

  async getTracksByIds(ids: unknown[]): Promise<Track[]> {
    if (ids.length === 0) return []
    const out: Track[] = []
    // 服务端单批上限 200
    for (let i = 0; i < ids.length; i += 200) {
      const batch = ids.slice(i, i + 200)
      const res = await api.get<{ tracks: Track[] }>('/api/song/detail', { ids: batch.map(String).join(',') })
      out.push(...(res.tracks ?? []))
    }
    return out
  }

  async searchTracks(keyword: string): Promise<Track[]> {
    const res = await api.get<{ songs: Track[] }>('/api/search', { keywords: keyword, limit: 20 })
    return res.songs ?? []
  }

  async searchArtists(keyword: string): Promise<ArtistInfo[]> {
    const res = await api.get<{ artists: ArtistInfo[] }>('/api/search/artists', { keywords: keyword, limit: 5 })
    return (res.artists ?? []).map((a) => ({ ...a, source: 'netease' as const }))
  }

  async searchAlbums(keyword: string): Promise<Playlist[]> {
    const res = await api.get<{ albums: Playlist[] }>('/api/netease/search/albums', { keywords: keyword })
    return res.albums ?? []
  }

  async searchPlaylists(keyword: string): Promise<Playlist[]> {
    const res = await api.get<{ playlists: Playlist[] }>('/api/netease/search/playlists', { keywords: keyword })
    return res.playlists ?? []
  }

  async getSearchHotkeys(): Promise<string[]> {
    const res = await api.get<{ keywords?: string[] }>('/api/search/hotkeys')
    return res.keywords ?? []
  }

  async getArtistDetail(id: unknown): Promise<ArtistInfo> {
    const res = await api.get<{ artist: ArtistInfo }>('/api/netease/artist/detail', { id: id as string | number })
    return res.artist
  }

  async getArtistSongs(id: unknown): Promise<Track[]> {
    return (await this.getArtistSongsPage(id, 0, 50)).songs
  }

  async getArtistSongsPage(id: unknown, offset: number, limit: number): Promise<ArtistSongsPage> {
    const res = await api.get<Partial<ArtistSongsPage>>('/api/netease/artist/songs', {
      id: id as string | number,
      offset,
      limit,
    })
    return {
      songs: res.songs ?? [],
      nextOffset: Number.isFinite(res.nextOffset) ? Number(res.nextOffset) : offset + limit,
      hasMore: res.hasMore === true,
    }
  }

  async getArtistAlbums(id: unknown): Promise<Playlist[]> {
    const res = await api.get<{ albums: Playlist[] }>('/api/netease/artist/albums', { id: id as string | number, limit: 20 })
    return res.albums ?? []
  }

  async getSimilarArtists(id: unknown): Promise<ArtistInfo[]> {
    const res = await api.get<{ artists: ArtistInfo[] }>('/api/netease/artist/similar', { id: id as string | number })
    return (res.artists ?? []).map((a) => ({ ...a, source: 'netease' as const }))
  }

  async getListeningRanking(): Promise<Track[]> {
    const res = await api.get<{ songs: Track[] }>('/api/netease/record')
    return res.songs ?? []
  }

  async getAlbumDetail(id: unknown): Promise<Playlist | null> {
    const res = await api.get<{ playlist?: Playlist | null }>('/api/netease/album/songs', { id: String(id) })
    return res.playlist ?? null
  }

  async getAlbumTracks(id: unknown): Promise<Track[]> {
    const res = await api.get<{ songs: Track[] }>('/api/netease/album/songs', { id: String(id) })
    return res.songs ?? []
  }

  async getTrackUrl(track: Track): Promise<string> {
    const res = await api.get<{ url: string }>('/api/song/url', { id: track.id as string | number })
    return res.url ?? ''
  }

  /**
   * 复用展示歌词的解析与缓存供刷歌选段
   *
   * @param track 目标曲目
   */
  async getLyrics(track: Track): Promise<LyricLine[]> {
    // 旧接口返回原始 LRC 而非 lines 保留原取值方式供对照
    // const res = await api.get<{ lines: LyricLine[] }>('/api/lyric', { id: track.id as string | number })
    // return res.lines ?? []
    // 延迟加载避免歌词跨源匹配与 provider 注册形成初始化环
    const { fetchLyrics } = await import('./lyrics-fetch')
    // 读取共享解析结果
    return (await fetchLyrics(track)).main
  }

  async getDailySongs(): Promise<Track[]> {
    const res = await api.get<{ songs: Track[] }>('/api/netease/recommend/songs')
    return res.songs ?? []
  }

  async getRecentPlaylists(): Promise<Playlist[]> {
    const res = await api.get<{ playlists: Playlist[] }>('/api/netease/recent/playlists')
    return res.playlists ?? []
  }

  async likeTrack(track: Track, like: boolean): Promise<boolean> {
    const res = await api.get<{ code?: number; liked?: boolean }>('/api/song/like', {
      id: String(track.id),
      like: String(like)
    })
    return res.code === 200
  }

  async checkLiked(ids: unknown[]): Promise<Record<string, boolean>> {
    if (!ids.length) return {}
    const res = await api.get<{ liked?: Record<string, boolean> }>('/api/song/like/check', {
      ids: ids.map(String).join(',')
    })
    return res.liked ?? {}
  }

  async getUserPlaylists(): Promise<Playlist[]> {
    const res = await api.get<{ playlists?: Playlist[] }>('/api/user/playlists')
    return res.playlists ?? []
  }

  async getUserAlbums(): Promise<Playlist[]> {
    const res = await api.get<{ albums?: Playlist[] }>('/api/user/albums')
    return res.albums ?? []
  }

  /** 网易约定:用户歌单列表首个为"我喜欢的音乐"。 */
  async getLikedPlaylist(): Promise<Playlist | null> {
    const res = await api.get<{ playlists?: Playlist[] }>('/api/user/playlists')
    return res.playlists?.[0] ?? null
  }

  async getPlaybackAccountToken(): Promise<string | null> {
    const result = await api.get<{ accountToken: string | null }>('/api/netease/playback/session')
    return result.accountToken
  }

  async reportPlayback(trackId: unknown, opts: { sourceId?: unknown; seconds: number; accountToken?: string }): Promise<void> {
    const result = await api.post<{ ok: boolean }>('/api/netease/scrobble', {
      id: trackId,
      sourceId: opts.sourceId,
      time: Math.floor(opts.seconds),
      accountToken: opts.accountToken,
    })
    if (!result.ok) throw new Error('PLAYBACK_REPORT_REJECTED')
  }

  async getToplists(): Promise<ToplistGroup[]> {
    const res = await api.get<{ groups?: ToplistGroup[] }>('/api/netease/toplist')
    return res.groups ?? []
  }

  async getToplistPreview(id: unknown): Promise<ToplistPreviewTrack[]> {
    const res = await api.get<{ preview?: ToplistPreviewTrack[] }>(
      `/api/netease/toplist/preview?id=${encodeURIComponent(String(id))}`
    )
    return res.preview ?? []
  }

  /** 心动模式（按红心歌曲推荐）与私人 FM 同时取，一边失败不影响另一边。 */
  async getPersonalizedSongs(excludeIds: string[]): Promise<Track[]> {
    const exclude = excludeIds.slice(0, 60).join(',')
    const results = await Promise.allSettled((['heartbeat', 'roam'] as const).map(mode =>
      api.get<{ tracks?: Track[] }>('/api/netease/listening-modes/tracks', { mode, exclude })))
    const tracks = results.flatMap(result => result.status === 'fulfilled' ? result.value.tracks ?? [] : [])
    const failure = results.find(result => result.status === 'rejected')
    if (!tracks.length && failure?.status === 'rejected') throw failure.reason
    return tracks
  }

  async getRadarPlaylist(): Promise<RadarPlaylist | null> {
    const res = await api.get<{ playlist: Playlist | null; tracks: Track[] }>('/api/netease/radar')
    if (!res.playlist || !res.tracks?.length) return null
    return { playlist: res.playlist, tracks: res.tracks }
  }

  async findUserPlaylistsByName(name: string): Promise<PlaylistMeta[]> {
    const res = await api.get<{ playlists?: PlaylistMeta[] }>('/api/user/playlists')
    return (res.playlists ?? []).filter((p) => p.name === name)
  }

  async getPlaylistWithDescription(id: unknown): Promise<{ playlist: PlaylistMeta; tracks: Track[] } | null> {
    let res: { playlist?: PlaylistMeta | null; trackIds?: unknown[]; tracks?: Track[] }
    try {
      res = await api.get<typeof res>('/api/playlist/tracks', { id: id as string | number })
    } catch (err) {
      // 只有"歌单确实不存在"(server 判上游 404)才按未找到处理,让调用方清缓存/新建;
      // 超时/网络抖动等必须抛给上层 —— 误判成"被删"会往账号里再建一个同名孤儿歌单
      const msg = err instanceof Error ? err.message : String(err)
      if (msg === 'HTTP 404') return null
      throw err
    }
    if (!res.playlist || !res.playlist.id) return null
    const tracks = res.tracks ?? []
    const trackIds = res.trackIds ?? tracks.map(track => track.id)
    const byId = new Map(tracks.map(track => [String(track.id), track]))
    const missing = trackIds.filter(trackId => !byId.has(String(trackId)))
    for (const track of await this.getTracksByIds(missing)) byId.set(String(track.id), track)
    // 漫游会按返回曲目清空旧歌单；详情不全时必须中止，不能静默留下尾段。
    const complete = trackIds.map(trackId => {
      const track = byId.get(String(trackId))
      if (!track) throw new Error('歌单歌曲详情不完整，请稍后重试')
      return track
    })
    return { playlist: res.playlist, tracks: complete }
  }

  async createPlaylist(name: string, opts: { private: boolean }): Promise<{ id: unknown }> {
    const res = await api.post<{ playlist?: { id?: unknown } }>('/api/playlist/create', {
      name,
      privacy: opts.private ? '10' : '0',
    })
    const id = res.playlist?.id
    if (id === undefined || id === null) throw new Error('CREATE_PLAYLIST_FAILED')
    return { id }
  }

  getPlaylistManagementSession(signal?: AbortSignal): Promise<PlaylistManagementSession> {
    return api.get('/api/netease/playlist-management/session', undefined, { signal })
  }

  inspectPlatformPlaylist(input: PlatformPlaylistRef, signal?: AbortSignal): Promise<PlatformPlaylistInspection> {
    return api.post('/api/netease/playlist-management/inspect', input, undefined, { signal, timeoutMs: 120000 })
  }

  mutatePlatformPlaylist(input: PlatformPlaylistMutation, signal?: AbortSignal): Promise<PlatformPlaylistMutationResult> {
    return api.post('/api/netease/playlist-management/manage', input, undefined, { signal, timeoutMs: 120000 })
  }

  setCollectionSubscribed(input: CollectionSubscription, signal?: AbortSignal): Promise<{ subscribed: boolean }> {
    return api.post('/api/netease/collection', input, undefined, { signal })
  }

  async replacePlaylistTracks(playlistId: unknown, currentTrackIds: unknown[], newTrackIds: unknown[]): Promise<boolean> {
    if (currentTrackIds.length > 0) {
      await api.post('/api/playlist/remove-songs', { pid: playlistId, ids: currentTrackIds.map(String).join(',') })
    }
    if (newTrackIds.length > 0) {
      await api.post('/api/playlist/add-song', { pid: playlistId, ids: newTrackIds.map(String).join(',') })
      await api.post('/api/playlist/order/update', { pid: playlistId, ids: newTrackIds.map(String) })
    }
    return true
  }

  async updatePlaylistDescription(playlistId: unknown, description: string): Promise<boolean> {
    await api.post('/api/playlist/desc/update', { id: playlistId, desc: description })
    return true
  }
}
