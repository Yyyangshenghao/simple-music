import { usePlayerStore } from '../stores/player'
import { useLyricsStore } from '../stores/lyrics'
import { useSettingsStore } from '../stores/settings'
import { lyricPlaybackPosition } from './lyric-playback-position'
import { hasWordTiming } from './word-highlight-timeline'
import type { LyricLine, WordLyricLine } from '../types/domain'
import type { NotchLyricsPayload } from '../types/ipc'

/** 刘海按快照外推逐字进度；实际位置偏离外推超过此值才重发时钟。 */
const DRIFT_MS = 250
/** 没有下一句时的兜底句长。 */
const FALLBACK_LINE_MS = 4000

interface LyricsSnapshot {
  trackKey: string | null
  currentIndex: number
  lines: LyricLine[]
  wordLines: WordLyricLine[]
  offsetSec: number
}

/** 由当前曲目与歌词状态生成灵动岛歌词；歌词未落到当前曲目时正文为空。 */
export function notchLyricsPayload(
  currentKey: string | null,
  lyrics: LyricsSnapshot,
  positionSec: number,
  playing: boolean,
  rate: number,
): NotchLyricsPayload {
  const index = lyrics.currentIndex
  const current = currentKey && lyrics.trackKey === currentKey && index >= 0 ? lyrics.lines[index] : undefined
  if (!current?.text) {
    return { trackKey: currentKey, lineIndex: -1, line: '', nextLine: '', lineDurationMs: 0, clock: { elapsedMs: 0, playing, rate } }
  }
  const next = lyrics.lines[index + 1]
  const candidate = lyrics.wordLines[index]
  const wordLine = candidate && hasWordTiming(candidate.words) && candidate.time === current.time
    && candidate.words.map(word => word.text).join('') === current.text ? candidate : undefined
  const lineDurationMs = wordLine?.durationMs
    || (next ? Math.max(0, (next.time - current.time) * 1000) : FALLBACK_LINE_MS)
  return {
    trackKey: currentKey,
    lineIndex: index,
    line: current.text,
    nextLine: next?.text ?? '',
    lineDurationMs,
    wordLine,
    clock: { elapsedMs: (positionSec + lyrics.offsetSec - current.time) * 1000, playing, rate },
  }
}

let stopNotchLyricsSync: (() => void) | undefined

/** 刘海开启时推送当前句、下一句与时钟快照；只在换句、播放状态变化或进度偏离外推时发送。 */
export function initNotchLyricsSync(): () => void {
  if (stopNotchLyricsSync) return stopNotchLyricsSync
  const desktop = window.desktop
  if (!desktop?.pushNotchLyrics) return () => {}
  let previous: NotchLyricsPayload | undefined
  let sentAt = 0
  const push = (force = false) => {
    if (!useSettingsStore.getState().notchEnabled) {
      previous = undefined
      return
    }
    const player = usePlayerStore.getState()
    const track = player.currentTrack
    const key = track ? `${track.source}:${String(track.id)}` : null
    const rate = Number.isFinite(player.rate) && player.rate > 0 ? player.rate : 1
    const next = notchLyricsPayload(key, useLyricsStore.getState(), lyricPlaybackPosition(player), player.status === 'playing', rate)
    const now = performance.now()
    const sameLine = previous && previous.trackKey === next.trackKey && previous.lineIndex === next.lineIndex
      && previous.line === next.line && previous.nextLine === next.nextLine && previous.wordLine === next.wordLine
      && previous.clock.playing === next.clock.playing && previous.clock.rate === next.clock.rate
    if (!force && sameLine) {
      const expected = previous!.clock.elapsedMs + (previous!.clock.playing ? (now - sentAt) * previous!.clock.rate : 0)
      if (Math.abs(expected - next.clock.elapsedMs) < DRIFT_MS) return
    }
    previous = next
    sentAt = now
    desktop.pushNotchLyrics(next)
  }
  push(true)
  const stopLyrics = useLyricsStore.subscribe((state, before) => {
    if (state.currentIndex !== before.currentIndex || state.lines !== before.lines || state.wordLines !== before.wordLines
      || state.trackKey !== before.trackKey || state.offsetSec !== before.offsetSec) push()
  })
  const stopPlayer = usePlayerStore.subscribe((state, before) => {
    if (state.currentTrack !== before.currentTrack || state.status !== before.status || state.rate !== before.rate
      || state.position !== before.position) push()
  })
  const stopSettings = useSettingsStore.subscribe((state, before) => {
    if (state.notchEnabled !== before.notchEnabled) push(true)
  })
  stopNotchLyricsSync = () => {
    stopLyrics()
    stopPlayer()
    stopSettings()
    stopNotchLyricsSync = undefined
  }
  return stopNotchLyricsSync
}
