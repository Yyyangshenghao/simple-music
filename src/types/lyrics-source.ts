import type { MusicSource, Track } from './domain'

export type LyricOrigin = MusicSource | 'amll' | 'kugou'
export const LYRIC_PRIORITY_SOURCES = ['apple', 'netease', 'qq', 'amll', 'qishui', 'kugou'] as const
export type LyricPrioritySource = typeof LYRIC_PRIORITY_SOURCES[number]
export interface LyricSourceHealth { failures: number; suspended: boolean; cooldownMs?: number; retryAt?: number }
export interface LyricSourceProbe { status: 'loading' | LyricCandidateStatus; ms?: number; message?: string; sample: string }

export type LyricSourcePreference = 'auto' | 'origin' | Exclude<LyricOrigin, 'local' | 'apple' | 'qishui'>
export type LyricCandidateStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'mismatch' | 'error' | 'disabled' | 'login' | 'unavailable'

export interface LyricPreviewLine {
  time: number
  text: string
  translation?: string
  romaji?: string
  /** 逐字来源才有：startMs 相对本行起点；预览用它按真实节奏逐字点亮。 */
  words?: { text: string; startMs: number; durationMs: number }[]
  durationMs?: number
}

export interface LyricSourceCandidate {
  origin: LyricOrigin
  status: LyricCandidateStatus
  message?: string
  preview: LyricPreviewLine[]
  wordTimed: boolean
  hasTranslation: boolean
  hasRomaji: boolean
  matchedName?: string
  matchedArtist?: string
  translationOrigin?: LyricOrigin
  romajiOrigin?: LyricOrigin
  /** 手动搜索时该来源的全部搜索结果（仅网易云、QQ），`hitId` 是当前预览的那条。 */
  hits?: LyricSearchHit[]
  hitId?: string
}

/** 手动搜索结果列表里的一首歌：只含展示字段，取词用的完整曲目留在播放宿主。 */
export interface LyricSearchHit {
  id: string
  name: string
  artist: string
  durationMs?: number
  /** 按歌词搜索时命中的歌词片段。 */
  snippet?: string
}

/** 手动搜索能列出多条结果、也能按歌词片段搜索的来源。 */
export const LYRIC_HIT_ORIGINS = ['netease', 'qq'] as const
export type LyricHitOrigin = typeof LYRIC_HIT_ORIGINS[number]
export const LYRIC_SEARCH_HIT_LIMIT = 10

export const LYRIC_SEARCH_MAX_LENGTH = 120
/** `mode: 'lyric'` 时 name 是一句歌词片段，artist 为空。 */
export interface LyricSearchInput { name: string; artist: string; mode?: 'lyric' }

export function normalizeLyricSearch(value: unknown): LyricSearchInput | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { name, artist, mode } = value as Partial<LyricSearchInput>
  if (typeof name !== 'string' || typeof artist !== 'string' || (mode !== undefined && mode !== 'lyric')) return undefined
  const title = name.trim()
  const singer = mode === 'lyric' ? '' : artist.trim()
  // 歌手可留空：只按歌名搜索，结果按时长排序。
  if (!title || title.length > LYRIC_SEARCH_MAX_LENGTH || singer.length > LYRIC_SEARCH_MAX_LENGTH) return undefined
  return mode === 'lyric' ? { name: title, artist: '', mode } : { name: title, artist: singer }
}

export function sameLyricSearch(a: LyricSearchInput | null | undefined, b: LyricSearchInput | null | undefined): boolean {
  return (a?.name ?? null) === (b?.name ?? null) && (a?.artist ?? null) === (b?.artist ?? null) && a?.mode === b?.mode
}

export interface RememberedLyricSource {
  origin: LyricOrigin
  name: string
  artist: string
  /** 仅保存录音匹配所需字段，不持久化播放 URL 或凭证。 */
  match?: Track
  search?: LyricSearchInput
}

export const LYRIC_ORIGINS: readonly LyricOrigin[] = ['netease', 'qq', 'apple', 'qishui', 'bilibili', 'local', 'amll', 'kugou']
export const LYRIC_SOURCE_LABELS: Record<LyricOrigin | 'auto' | 'origin', string> = {
  auto: '自动选择', origin: '歌曲原平台', netease: '网易云音乐', qq: 'QQ 音乐',
  apple: 'Apple Music', qishui: '汽水音乐', local: '本地歌词', amll: 'AMLL 逐字歌词库', kugou: '酷狗音乐', bilibili: '哔哩哔哩',
}

export interface LyricSourceActions {
  testSource(origin: LyricPrioritySource, sample: string): Promise<void>
  queryCandidates(trackKey: string, token: string, origin?: LyricOrigin, search?: LyricSearchInput | null): Promise<void>
  /** 预览手动搜索结果中的某一条；之后选择该来源即使用这一条。 */
  selectHit(trackKey: string, token: string, origin: LyricHitOrigin, hitId: string): Promise<void>
  cancelSelection(token: string): void
  chooseSource(trackKey: string, token: string, origin: LyricOrigin | 'auto', remember: boolean): Promise<{ saved: boolean; offsetReset: boolean }>
}

// 网易公开歌曲详情校验的录音信息；QQ 仍通过同曲/版本/时长匹配，测试不触碰播放器。
export const LYRICS_TEST_SONGS = [
  { key: 'sunny', name: '晴天', artist: '周杰伦', id: '186016', duration: 269000 },
  { key: 'ocean', name: '海阔天空', artist: 'Beyond', id: '347230', duration: 326000 },
] as const
