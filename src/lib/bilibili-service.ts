import { api } from './api'
import { normalizeImageUrl } from './image-size'
import type { MusicService, PlaylistSkeleton } from './music-service'
import type { ArtistInfo, LyricLine, Playlist, Track } from '../types/domain'

/**
 * 哔哩哔哩游客音频能力。searchTracks 用于同曲匹配，searchVideos 保留视频原题和 UP 主；
 * 长视频（多为分 P 合集）作专辑，getAlbumTracks 把每个分 P 当一首歌。
 */
export interface BilibiliAudioCandidate {
  url: string
  level: string
  quality: string
  br: number
}

export interface BilibiliPlayInfo {
  candidates: BilibiliAudioCandidate[]
  expiresAt: number
}

export function bilibiliBvid(track: Track): string {
  return String(track.bvid ?? track.id ?? '')
}

/** 分 P 曲目带自己的 cid；单 P 视频不带，服务端取第一 P。 */
export function bilibiliPlayParams(track: Track): Record<string, string> {
  const cid = Number(track.cid)
  return Number.isSafeInteger(cid) && cid > 0 ? { bvid: bilibiliBvid(track), cid: String(cid) } : { bvid: bilibiliBvid(track) }
}

export interface BilibiliBrowseResults {
  songs: Track[]
  albums: Playlist[]
}

interface BilibiliAlbumResponse {
  album: Playlist
  tracks: Track[]
}

export class BilibiliMusicService implements MusicService {
  /** 歌曲与专辑两路搜索共用同一次请求，按发起它们的 signal 归组。 */
  private browseRequests = new WeakMap<AbortSignal, Map<string, Promise<BilibiliBrowseResults>>>()

  searchBrowse(keyword: string, signal: AbortSignal): Promise<BilibiliBrowseResults> {
    let requests = this.browseRequests.get(signal)
    if (!requests) this.browseRequests.set(signal, requests = new Map())
    let request = requests.get(keyword)
    if (!request) {
      request = api.get<Partial<BilibiliBrowseResults>>('/api/bilibili/search', { keywords: keyword, mode: 'browse' }, { signal })
        .then((res) => ({
          songs: (res.songs ?? []).map((track) => ({ ...track, cover: normalizeImageUrl(track.cover) || undefined })),
          albums: (res.albums ?? []).map((album) => ({ ...album, cover: normalizeImageUrl(album.cover) })),
        }))
      requests.set(keyword, request)
    }
    return request
  }

  async getRecommendPlaylists(): Promise<Playlist[]> { return [] }
  async getPlaylistSkeleton(): Promise<PlaylistSkeleton> { return { trackIds: [], tracks: [] } }
  async getTracksByIds(): Promise<Track[]> { return [] }
  async searchTracks(keyword: string): Promise<Track[]> {
    const res = await api.get<{ songs?: Track[] }>('/api/bilibili/search', { keywords: keyword })
    return res.songs ?? []
  }
  async searchVideos(keyword: string, signal: AbortSignal): Promise<Track[]> {
    return (await this.searchBrowse(keyword, signal)).songs
  }
  async searchVideoAlbums(keyword: string, signal: AbortSignal): Promise<Playlist[]> {
    return (await this.searchBrowse(keyword, signal)).albums
  }
  async getVideoTrack(bvid: string, signal?: AbortSignal): Promise<Track> {
    const res = await api.get<{ track: Track }>('/api/bilibili/song/detail', { bvid }, { signal })
    return { ...res.track, cover: normalizeImageUrl(res.track.cover) || undefined }
  }
  async searchArtists(): Promise<ArtistInfo[]> { return [] }
  async getArtistDetail(id: unknown): Promise<ArtistInfo> { return { id, name: '', avatar: '', source: 'bilibili' } }
  async getArtistSongs(): Promise<Track[]> { return [] }
  async getArtistAlbums(): Promise<Playlist[]> { return [] }
  async getAlbumTracks(id: unknown): Promise<Track[]> {
    return (await this.getAlbum(id)).tracks
  }
  async getAlbumDetail(id: unknown): Promise<Playlist | null> {
    return (await this.getAlbum(id)).album
  }
  private async getAlbum(id: unknown): Promise<BilibiliAlbumResponse> {
    const res = await api.get<BilibiliAlbumResponse>('/api/bilibili/album', { bvid: String(id) })
    const cover = normalizeImageUrl(res.album.cover)
    return {
      album: { ...res.album, cover },
      tracks: res.tracks.map((track) => ({ ...track, cover: normalizeImageUrl(track.cover) || undefined })),
    }
  }
  async getTrackUrl(track: Track): Promise<string> {
    return (await this.getPlayInfo(track)).candidates[0]?.url ?? ''
  }
  async getLyrics(): Promise<LyricLine[]> { return [] }

  getPlayInfo(track: Track, signal?: AbortSignal): Promise<BilibiliPlayInfo> {
    return api.get<BilibiliPlayInfo>('/api/bilibili/song/url', bilibiliPlayParams(track), { signal })
  }
}
