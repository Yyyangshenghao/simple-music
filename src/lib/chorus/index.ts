import { api } from '../api'
import { mediaUrl } from '../audio-engine'
import { lyricServiceMode } from '../lyric-service'
import { findLyricMatch, lyricMatchTargets } from '../lyrics-fetch'
import { fetchOfflineStatuses, isCacheableSource, offlineFileUrl } from '../offline-cache'
import { resolveSongUrl } from '../track-preload'
import type { ProviderId } from '../../providers/types'
import type { Track } from '../../types/domain'
import type { AnalyzeResponse } from './analyze.worker'

/**
 * 歌曲高潮区间。依次使用：本曲平台的标注、其他平台同一首歌的标注、音频分析（Rust 编译的 wasm，跑在 Worker 里）。
 * 前者随取随用；后两步较慢，只应提前为后面的歌准备。结果由本地服务端保存，下次直接读取。
 */
export interface Chorus {
  /** 毫秒 */
  start: number
  end: number
  via: 'platform' | 'match' | 'audio'
}

const LOOKUP_TIMEOUT_MS = 4000
const DOWNLOAD_TIMEOUT_MS = 60_000
const MAX_KNOWN = 400
const MAX_MATCH_SOURCES = 2
/** 同名但时长差得多的多半是另一个版本，时间轴套不上。 */
const MATCH_DURATION_TOLERANCE_MS = 3000
const AUDIO_DURATION_TOLERANCE_MS = 5000
const MIN_AUDIO_MS = 60_000
const MAX_AUDIO_MS = 12 * 60_000
const MAX_AUDIO_BYTES = 120 * 1024 * 1024

const known = new Map<string, Chorus>()
const keyOf = (track: Track) => `${track.source}:${String(track.id)}`

function remember(track: Track, chorus: Chorus): Chorus {
  const key = keyOf(track)
  known.delete(key)
  known.set(key, chorus)
  if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!)
  return chorus
}

function lookup(track: Track, signal?: AbortSignal): Promise<Chorus | null> {
  const id = String((track.source === 'qq' ? track.mid : undefined) ?? track.id ?? '')
  return api.get<{ chorus: Chorus | null }>('/api/chorus', { source: track.source, id }, { signal, timeoutMs: LOOKUP_TIMEOUT_MS })
    .then(result => result.chorus)
}

/** 本曲已有的高潮区间：平台标注或之前算好的结果；没有或查询失败时为 null。 */
export async function getChorus(track: Track): Promise<Chorus | null> {
  const hit = known.get(keyOf(track))
  if (hit) return hit
  try {
    const chorus = await lookup(track)
    return chorus && remember(track, chorus)
  } catch {
    return null
  }
}

/** 其他平台同一首歌的标注；只查用户允许取词的平台，匹配规则与歌词相同。 */
async function matchChorus(track: Track, signal: AbortSignal): Promise<Chorus | null> {
  const sources = (['netease', 'qq', 'kugou'] as ProviderId[])
    .filter(source => source !== track.source && lyricServiceMode(source))
    .slice(0, MAX_MATCH_SOURCES)
  for (const source of sources) {
    try {
      const match = await findLyricMatch(track, source, signal)
      const target = lyricMatchTargets(track, match, source)
        .find(item => Math.abs((item.duration ?? 0) - (track.duration ?? 0)) <= MATCH_DURATION_TOLERANCE_MS)
      const chorus = target && await lookup(target, signal)
      if (chorus) return { ...chorus, via: 'match' }
    } catch {
      if (signal.aborted) return null
    }
  }
  return null
}

/** 可供分析的完整音频：本地文件或已缓存的优先，否则取最低音质；只有试听片段时放弃。 */
async function audioUrl(track: Track, signal: AbortSignal): Promise<string | null> {
  if (track.source === 'local') return track.url ?? null
  if (isCacheableSource(track.source)) {
    const [status] = await fetchOfflineStatuses([track], signal).catch(() => [])
    const saved = status && offlineFileUrl(status, track)
    if (saved) return saved
  }
  const resolved = await resolveSongUrl(track, 'standard', signal)
  return resolved.url && !resolved.trial ? mediaUrl({ url: resolved.url, startAt: 0 }) : null
}

async function analyzeAudio(track: Track, signal: AbortSignal): Promise<Chorus | null> {
  const duration = track.duration ?? 0
  if (track.source === 'apple' || track.source === 'bilibili' || typeof Worker === 'undefined'
    || duration < MIN_AUDIO_MS || duration > MAX_AUDIO_MS) return null
  const limited = AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)])
  const url = await audioUrl(track, limited)
  if (!url) return null
  const response = await fetch(url, { signal: limited })
  if (!response.ok || Number(response.headers.get('content-length')) > MAX_AUDIO_BYTES) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  const data = await response.arrayBuffer()
  const { default: AnalyzeWorker } = await import('./analyze.worker?worker&inline')
  if (limited.aborted) return null
  // 每首用完即结束线程，不留常驻内存。
  const worker = new AnalyzeWorker()
  try {
    const result = await new Promise<AnalyzeResponse>((resolve, reject) => {
      limited.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      worker.onerror = () => reject(new Error('ANALYZE_FAILED'))
      worker.onmessage = (event: MessageEvent<AnalyzeResponse>) => resolve(event.data)
      worker.postMessage(data, [data])
    })
    // 解码长度与曲目时长对不上，说明拿到的是片段或别的版本。
    if (!result || Math.abs(result.seconds * 1000 - duration) > AUDIO_DURATION_TOLERANCE_MS) return null
    return { start: Math.round(result.start * 1000), end: Math.round(result.end * 1000), via: 'audio' }
  } finally {
    worker.terminate()
  }
}

/** 为没有标注的歌找高潮：先查其他平台，再分析音频；找到后保存，之后 getChorus 直接命中。 */
export async function discoverChorus(track: Track, signal: AbortSignal): Promise<Chorus | null> {
  const ready = await getChorus(track)
  if (ready || signal.aborted) return ready
  const chorus = await matchChorus(track, signal) ?? (signal.aborted ? null : await analyzeAudio(track, signal).catch(() => null))
  if (!chorus || signal.aborted) return null
  const id = String((track.source === 'qq' ? track.mid : undefined) ?? track.id ?? '')
  void api.post('/api/chorus', { source: track.source, id, ...chorus }).catch(() => {})
  return remember(track, chorus)
}

/** 测试用：清空内存中的结果。 */
export function __resetChorus(): void {
  known.clear()
}
