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
}

export const LYRIC_SEARCH_MAX_LENGTH = 120
export interface LyricSearchInput { name: string; artist: string }

export function normalizeLyricSearch(value: unknown): LyricSearchInput | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { name, artist } = value as Partial<LyricSearchInput>
  if (typeof name !== 'string' || typeof artist !== 'string') return undefined
  const title = name.trim()
  const singer = artist.trim()
  // 歌手可留空：只按歌名搜索，结果按时长排序。
  if (!title || title.length > LYRIC_SEARCH_MAX_LENGTH || singer.length > LYRIC_SEARCH_MAX_LENGTH) return undefined
  return { name: title, artist: singer }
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
  cancelSelection(token: string): void
  chooseSource(trackKey: string, token: string, origin: LyricOrigin | 'auto', remember: boolean): Promise<{ saved: boolean; offsetReset: boolean }>
}

// 网易公开歌曲详情校验的录音信息；QQ 仍通过同曲/版本/时长匹配，测试不触碰播放器。
export const LYRICS_TEST_SONGS = [
  { key: 'sunny', name: '晴天', artist: '周杰伦', id: '186016', duration: 269000 },
  { key: 'ocean', name: '海阔天空', artist: 'Beyond', id: '347230', duration: 326000 },
] as const
