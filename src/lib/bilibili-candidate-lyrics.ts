import { fetchLyrics } from './lyrics-fetch'
import { lyricServiceMode } from './lyric-service'
import { indexForPosition } from '../stores/lyrics'
import type { Track } from '../types/domain'

export interface CandidateLyricLine { time: number; text: string; translation?: string }

/** 预览行数：够认出是哪首歌，又不把候选列表撑得太长。 */
const PREVIEW_LINES = 4

/**
 * 取 B 站候选歌曲的歌词片段，供确认歌曲前比对。
 * 从当前播放位置附近截取；视频进度与原曲时间轴不一致时仍是同一首歌的相邻几句。
 * 网易云、QQ 未登录时按游客查询，与 B 站取词一致，不使用账号 Cookie。
 */
export async function fetchCandidateLyrics(candidate: Track, position: number, signal: AbortSignal): Promise<CandidateLyricLine[]> {
  const source = candidate.source
  const result = source === 'netease' || source === 'qq'
    ? await fetchLyrics(candidate, [], signal, source === 'qq', true, false, lyricServiceMode(source) ?? 'guest')
    : await fetchLyrics(candidate, [], signal, false, true)
  const lines = result.main.filter(line => line.text.trim())
  if (!lines.length) return []
  const start = Math.min(Math.max(0, indexForPosition(lines, position)), Math.max(0, lines.length - PREVIEW_LINES))
  return lines.slice(start, start + PREVIEW_LINES).map(line => {
    const translation = result.aligned.find(item => Math.abs(item.time - line.time) < 0.05)?.text
    return { time: line.time, text: line.text, ...(translation ? { translation } : {}) }
  })
}
