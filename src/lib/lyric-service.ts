import { api } from './api'
import type { ProviderId } from '../providers/types'
import { useProviderStore } from '../stores/providers'
import { useSettingsStore } from '../stores/settings'
import type { Track } from '../types/domain'

/**
 * 歌词来源与播放平台分开：网易云、QQ 已登录且参与播放时沿用账号；否则在设置允许时以游客身份查询，
 * 请求带 guest=1，服务端不附带账号 Cookie，失败也不会触发账号失效处理。汽水歌词始终按游客查询。
 * Apple Music 歌词只走账号。
 */
export type LyricServiceMode = 'account' | 'guest'
export type LyricCatalogSource = 'netease' | 'qq'

function participating(source: ProviderId): boolean {
  const state = useProviderStore.getState().byId[source]
  return !!state?.enabled && state.auth === 'authenticated'
}

/** 设置中关闭的平台不参与歌词查询，账号与游客都不用。 */
export function lyricPlatformEnabled(source: ProviderId): boolean {
  // 酷狗的歌词就是酷狗歌词库，沿用「酷狗歌词」开关。
  if (source === 'kugou') return useSettingsStore.getState().lyricsKugouFallback
  // 兜底平台没有歌词，播放时沿用原曲目的歌词。
  if (source === 'bilibili') return false
  return (useSettingsStore.getState().lyricsPlatformSources as Partial<Record<ProviderId, boolean>>)[source] !== false
}

export function lyricServiceMode(source: ProviderId): LyricServiceMode | null {
  if (!lyricPlatformEnabled(source)) return null
  if (participating(source)) return 'account'
  // 汽水未参与播放时也能按歌名、歌手搜索同曲并取逐字歌词。
  if (source === 'qishui') return 'guest'
  if (source !== 'netease' && source !== 'qq') return null
  const state = useProviderStore.getState().byId[source]
  // 启动时登录状态尚未确认：已启用的平台先不按游客查询，确认后由歌词加载器重新取词，避免先游客后账号重复请求。
  if (state?.enabled && state.auth === 'unknown') return null
  return useSettingsStore.getState().lyricsGuestSources[source] ? 'guest' : null
}

/** 可用于歌词的平台：参与播放的平台按播放顺序在前，其余可游客查询的网易云、QQ、汽水在后。 */
export function lyricServiceSources(): ProviderId[] {
  const { playbackOrder } = useProviderStore.getState()
  const sources = playbackOrder.filter(source => participating(source) && lyricPlatformEnabled(source))
  for (const source of ['netease', 'qq', 'qishui'] as const) {
    if (!sources.includes(source) && lyricServiceMode(source) === 'guest') sources.push(source)
  }
  return sources
}

/** 游客搜索：只发送关键词（歌名与歌手），结果按平台补齐来源字段。酷狗搜索本就不带账号，供 B 站识别兜底。 */
export async function searchGuestTracks(source: LyricCatalogSource | 'kugou', keyword: string, signal?: AbortSignal): Promise<Track[]> {
  const path = source === 'qq' ? '/api/qq/search' : source === 'kugou' ? '/api/kugou/search' : '/api/search'
  const res = await api.get<{ songs?: Track[]; error?: string }>(path, { keywords: keyword, limit: 20, guest: '1' }, { signal })
  if (res.error) throw new Error(res.error)
  return (Array.isArray(res.songs) ? res.songs : []).map(track => ({ ...track, provider: source, source }))
}

/** 歌词手动搜索：按歌名歌手或按歌词片段搜索，账号或游客身份与歌词来源一致。只发送关键词。 */
export async function searchLyricCatalog(
  source: LyricCatalogSource, keyword: string, mode: 'song' | 'lyric', guest: boolean, limit: number, signal?: AbortSignal,
): Promise<Track[]> {
  const path = source === 'qq' ? '/api/qq/search' : '/api/search'
  const res = await api.get<{ songs?: Track[]; error?: string }>(path, {
    keywords: keyword, limit, ...(guest ? { guest: '1' } : {}), ...(mode === 'lyric' ? { type: 'lyric' } : {}),
  }, { signal })
  if (res.error) throw new Error(res.error)
  return (Array.isArray(res.songs) ? res.songs : []).map(track => ({ ...track, provider: source, source }))
}
