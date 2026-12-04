import { create } from 'zustand'
import type { Track } from '../types/domain'
import { LYRIC_HIT_ORIGINS, LYRIC_ORIGINS, LYRIC_PRIORITY_SOURCES, normalizeLyricSearch, type LyricPrioritySource, type LyricSourceHealth, type LyricSourceProbe, type LyricOrigin, type LyricSourcePreference, type LyricSourceCandidate, type RememberedLyricSource, type LyricSourceActions, type LyricSearchInput } from '../types/lyrics-source'
import { useToastStore } from './toast'

export const LYRICS_SOURCE_STORAGE_KEY = 'simplemusic-lyrics-source-v1'
const MAX_REMEMBERED = 1000
const preferences: readonly LyricSourcePreference[] = ['auto', 'origin', 'netease', 'qq', 'amll', 'kugou']
let handlers: LyricSourceActions | undefined

interface LyricsSourceStore extends LyricSourceActions {
  defaultSource: LyricSourcePreference
  sourceOrder: LyricPrioritySource[] | null
  health: Partial<Record<LyricPrioritySource, LyricSourceHealth>>
  probes: Partial<Record<LyricPrioritySource, LyricSourceProbe>>
  setSourceOrder(order: LyricPrioritySource[]): void
  forgetTrack(key: string): void
  /** 批量改写或忘记记住的来源；一次存档，失败时整体不生效。 */
  updateRemembered(keys: string[], origin: LyricOrigin | null): boolean
  remembered: Record<string, RememberedLyricSource>
  candidates: LyricSourceCandidate[]
  candidateTrackKey: string | null
  candidateToken: string | null
  candidateSearch: LyricSearchInput | null
  appliedOrigin: LyricOrigin | null
  requestedOrigin: LyricOrigin | 'auto'
  fallbackReason: string | null
  appliedPreference: LyricSourcePreference
  setDefaultSource(value: LyricSourcePreference): void
  clearRemembered(): void
}

function trackKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1024 && /^(netease|qq|apple|qishui|kugou|bilibili|local):.+/u.test(value)
}
function origin(value: unknown): value is LyricOrigin {
  return LYRIC_ORIGINS.includes(value as LyricOrigin)
}
function validToken(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 160
}

/** 白名单拷贝，匹配引用不能夹带音频 URL、cookie 或其他平台响应字段。 */
export function lyricMatchReference(value: unknown): Track | undefined {
  if (!value || typeof value !== 'object') return undefined
  const track = value as Track
  if ((track.source !== 'netease' && track.source !== 'qq') || (typeof track.id !== 'string' && typeof track.id !== 'number')
    || typeof track.name !== 'string' || typeof track.artist !== 'string') return undefined
  const result: Track = {
    source: track.source, provider: track.source, type: 'song', id: String(track.id).slice(0, 256),
    name: track.name.slice(0, 512), artist: track.artist.slice(0, 512),
    artists: Array.isArray(track.artists) ? track.artists.slice(0, 10).filter(item => item && typeof item.name === 'string')
      .map(item => ({ id: String(item.id ?? '').slice(0, 256), name: item.name.slice(0, 256) })) : [],
  }
  if (typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0) result.duration = track.duration
  for (const key of ['mid', 'songmid', 'qqId', 'album', 'isrc', 'ISRC']) {
    if (typeof track[key] === 'string' || typeof track[key] === 'number') result[key] = String(track[key]).slice(0, 512)
  }
  return result
}

function lyricSearchReference(value: unknown): { search?: LyricSearchInput } {
  const search = normalizeLyricSearch(value)
  return search ? { search } : {}
}

function write(defaultSource: LyricSourcePreference, remembered: Record<string, RememberedLyricSource>, sourceOrder = useLyricsSourceStore.getState().sourceOrder): boolean {
  try {
    const value = JSON.stringify({ schema: 2, defaultSource, sourceOrder, remembered })
    localStorage.setItem(LYRICS_SOURCE_STORAGE_KEY, value)
    if (localStorage.getItem(LYRICS_SOURCE_STORAGE_KEY) !== value) return false
    return true
  } catch { return false }
}

/** 只由播放宿主启动时读取；UI 从宿主快照恢复，不能回写旧分区偏好。 */
export function normalizeLyricsSourceOrder(value: unknown, preferred?: LyricSourcePreference): LyricPrioritySource[] {
  const stored = Array.isArray(value) ? value.filter((item): item is LyricPrioritySource => LYRIC_PRIORITY_SOURCES.includes(item as LyricPrioritySource)) : []
  if (!stored.length && LYRIC_PRIORITY_SOURCES.includes(preferred as LyricPrioritySource)) stored.push(preferred as LyricPrioritySource)
  // 旧存档没有 Apple Music：放在最前，Apple 曲目仍先用自带歌词。
  if (stored.length && !stored.includes('apple')) stored.unshift('apple')
  return Array.from(new Set([...stored, ...LYRIC_PRIORITY_SOURCES]))
}

export function loadLyricsSourcePreferences(): void {
  let defaultSource: LyricSourcePreference = 'auto'
  let remembered: Record<string, RememberedLyricSource> = {}
  let sourceOrder = normalizeLyricsSourceOrder(null)
  try {
    const archive = JSON.parse(localStorage.getItem(LYRICS_SOURCE_STORAGE_KEY) ?? 'null')
    if (archive?.schema === 1 || archive?.schema === 2) {
      if (preferences.includes(archive.defaultSource)) defaultSource = archive.defaultSource
      sourceOrder = normalizeLyricsSourceOrder(archive.sourceOrder, defaultSource)
      if (archive.remembered && typeof archive.remembered === 'object' && !Array.isArray(archive.remembered)) {
        remembered = Object.fromEntries(Object.entries(archive.remembered).slice(0, MAX_REMEMBERED).flatMap(([key, value]) => {
          const entry = value as RememberedLyricSource | null
          if (!trackKey(key) || !entry || !origin(entry.origin) || typeof entry.name !== 'string' || typeof entry.artist !== 'string') return []
          return [[key, { origin: entry.origin, name: entry.name.slice(0, 512), artist: entry.artist.slice(0, 512), match: lyricMatchReference(entry.match), ...lyricSearchReference(entry.search) }]]
        }))
      }
    }
  } catch { /* 旧存档不可读时沿用自动选择，不阻止播放。 */ }
  useLyricsSourceStore.setState({ defaultSource, sourceOrder, remembered })
}

export function rememberLyricsSource(key: string, entry: RememberedLyricSource | null): boolean {
  if (!trackKey(key) || (entry && !origin(entry.origin))) return false
  const current = useLyricsSourceStore.getState()
  if (entry && !Object.hasOwn(current.remembered, key) && Object.keys(current.remembered).length >= MAX_REMEMBERED) return false
  const remembered = { ...current.remembered }
  if (entry) remembered[key] = { origin: entry.origin, name: entry.name.slice(0, 512), artist: entry.artist.slice(0, 512), match: lyricMatchReference(entry.match), ...lyricSearchReference(entry.search) }
  else delete remembered[key]
  if (!write(current.defaultSource, remembered)) return false
  useLyricsSourceStore.setState({ remembered })
  return true
}

/** 这首歌可被记住的来源：通用歌词来源，本地歌曲另加本地歌词。 */
export function rememberableOrigins(key: string): LyricOrigin[] {
  const own = key.slice(0, key.indexOf(':'))
  return own === 'local' ? [own, ...LYRIC_PRIORITY_SOURCES] : [...LYRIC_PRIORITY_SOURCES]
}

export function bindLyricsSourceActions(actions: LyricSourceActions): () => void {
  handlers = actions
  return () => { if (handlers === actions) handlers = undefined }
}
function runtime(): LyricSourceActions {
  if (!handlers) throw new Error('歌词服务尚未就绪，请稍后重试')
  return handlers
}

export const useLyricsSourceStore = create<LyricsSourceStore>((set, get) => ({
  defaultSource: 'auto', sourceOrder: null, health: {}, probes: {}, remembered: {}, candidates: [], candidateTrackKey: null, candidateToken: null, candidateSearch: null,
  appliedOrigin: null, requestedOrigin: 'auto', fallbackReason: null, appliedPreference: 'auto',
  setSourceOrder(order) {
    if (!Array.isArray(order) || order.length !== LYRIC_PRIORITY_SOURCES.length || new Set(order).size !== order.length
      || order.some(item => !LYRIC_PRIORITY_SOURCES.includes(item))) throw new Error('无效的歌词来源顺序')
    // 存档成功后再发布新偏好，避免宿主和界面看见未保存的顺序。
    if (!write('auto', get().remembered, order)) { useToastStore.getState().show('无法保存歌词来源顺序，请重试'); return }
    set({ sourceOrder: [...order], defaultSource: 'auto' })
  },
  forgetTrack(key) {
    if (!rememberLyricsSource(key, null)) useToastStore.getState().show('无法清除这首歌的来源选择，请重试')
  },
  updateRemembered(keys, next) {
    if (next !== null && !origin(next)) throw new Error('无效的歌词来源')
    const remembered = { ...get().remembered }
    let changed = false
    for (const key of keys) {
      const entry = remembered[key]
      if (!entry || (next && (entry.origin === next || !rememberableOrigins(key).includes(next)))) continue
      // 匹配引用只对同一平台有效，换来源后由宿主按歌名、歌手与时长重新匹配。
      if (next) remembered[key] = { ...entry, origin: next, match: entry.match?.source === next ? entry.match : undefined, search: next === 'local' ? undefined : entry.search }
      else delete remembered[key]
      changed = true
    }
    if (!changed) return true
    if (!write(get().defaultSource, remembered)) { useToastStore.getState().show(next ? '无法保存歌词来源选择，请重试' : '无法清除歌词来源选择，请重试'); return false }
    set({ remembered })
    return true
  },
  async testSource(source, sample) {
    if (!LYRIC_PRIORITY_SOURCES.includes(source) || !['sunny', 'ocean'].includes(sample)) throw new Error('无效的歌词测试')
    return runtime().testSource(source, sample)
  },
  setDefaultSource(value) {
    if (!preferences.includes(value)) throw new Error('无效的默认歌词来源')
    if (get().defaultSource === value) return
    if (!write(value, get().remembered)) { useToastStore.getState().show('无法保存默认歌词来源，请重试'); return }
    set({ defaultSource: value })
  },
  clearRemembered() {
    if (!write(get().defaultSource, {})) { useToastStore.getState().show('无法清除歌词来源选择，请重试'); return }
    set({ remembered: {} })
  },
  async queryCandidates(key, token, requested, search) {
    const normalized = normalizeLyricSearch(search)
    if (!trackKey(key) || !validToken(token) || (requested !== undefined && !origin(requested))) throw new Error('无效的歌词查询')
    if (search != null && !normalized) throw new Error('请输入有效的歌名和歌手名')
    return runtime().queryCandidates(key, token, requested, search === null ? null : normalized)
  },
  async selectHit(key, token, requested, hitId) {
    if (!trackKey(key) || !validToken(token) || !LYRIC_HIT_ORIGINS.includes(requested) || typeof hitId !== 'string' || !hitId || hitId.length > 600) throw new Error('无效的搜索结果')
    return runtime().selectHit(key, token, requested, hitId)
  },
  cancelSelection(token) {
    if (!validToken(token)) throw new Error('无效的歌词选择会话')
    handlers?.cancelSelection(token)
  },
  async chooseSource(key, token, requested, remember) {
    if (!trackKey(key) || !validToken(token) || (requested !== 'auto' && !origin(requested)) || typeof remember !== 'boolean') throw new Error('无效的歌词选择')
    return runtime().chooseSource(key, token, requested, remember)
  },
}))
