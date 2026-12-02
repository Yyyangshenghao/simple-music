import { lyricPlaybackPosition } from './lyric-playback-position'
import { usePlayerStore } from '../stores/player'
import { useLyricsStore } from '../stores/lyrics'
import { useGameModeStore } from '../stores/game-mode'
import { useVisualStore } from '../stores/visual'
import { useSettingsStore } from '../stores/settings'
import { overlaysNeedLyrics } from './game-mode-overlays'

/** 普通音频的实时播放位置：timeupdate 约 250ms 才报一次，换句不能等它。 */
function livePosition(state: ReturnType<typeof usePlayerStore.getState>): number {
  if (state.playbackTransport === 'musickit') return lyricPlaybackPosition(state)
  if (state.status !== 'playing' || typeof state._engine !== 'function') return state.position
  try {
    const position = lyricPlaybackPosition(state)
    return Number.isFinite(position) ? position : state.position
  } catch {
    // 引擎不可用（如无音频环境）时退回上报的位置。
    return state.position
  }
}

/** 只为一秒半内的下一句定时；更远的等后续 timeupdate 再排，变速播放也不会长时间偏离。 */
const MAX_BOUNDARY_WAIT_MS = 1500

function startClock(): () => void {
  let disposed = false
  let timer: ReturnType<typeof setInterval> | undefined
  let boundary: ReturnType<typeof setTimeout> | undefined
  const clearBoundary = () => {
    if (boundary !== undefined) clearTimeout(boundary)
    boundary = undefined
  }
  /** 在下一句开始的时刻主动换句，而不是等下一次 timeupdate（平均晚 125ms，最多晚 250ms）。 */
  const scheduleBoundary = (position: number) => {
    clearBoundary()
    const state = usePlayerStore.getState()
    if (disposed || state.status !== 'playing' || state.playbackTransport === 'musickit') return
    const { lines, offsetSec, currentIndex } = useLyricsStore.getState()
    const next = lines[currentIndex + 1]
    if (!next) return
    const wait = (next.time - (position + offsetSec)) * 1000
    if (!Number.isFinite(wait) || wait > MAX_BOUNDARY_WAIT_MS) return
    boundary = setTimeout(() => {
      boundary = undefined
      tick()
    }, Math.max(0, wait) + 1)
  }
  const tick = () => {
    if (disposed) return
    const position = livePosition(usePlayerStore.getState())
    useLyricsStore.getState().tick(position)
    scheduleBoundary(position)
  }
  const syncTimer = () => {
    const state = usePlayerStore.getState()
    const continuous = state.playbackTransport === 'musickit' && state.status === 'playing'
    if (continuous && timer === undefined) timer = setInterval(tick, 50)
    else if (!continuous && timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }
  tick()
  syncTimer()
  const stopPlayer = usePlayerStore.subscribe((state, previous) => {
    if (state.position !== previous.position || state.status !== previous.status
      || state.playbackTransport !== previous.playbackTransport || state.currentTrack !== previous.currentTrack) tick()
    if (state.status !== previous.status || state.playbackTransport !== previous.playbackTransport) syncTimer()
  })
  const stopLyrics = useLyricsStore.subscribe((state, previous) => {
    if (state.offsetSec !== previous.offsetSec || state.lines !== previous.lines) tick()
  })
  return () => {
    disposed = true
    stopPlayer()
    stopLyrics()
    clearBoundary()
    if (timer !== undefined) clearInterval(timer)
  }
}

let stopLyricsClock: (() => void) | undefined

/** 歌词时钟随宿主存活；游戏模式纯播放不订阅位置，开着桌面歌词、迷你条或刘海时照常走时。 */
export function initLyricsClock(): () => void {
  if (stopLyricsClock) return stopLyricsClock
  let mode: 'off' | 'normal' | undefined
  let stopClock: (() => void) | undefined
  const sync = () => {
    const game = useGameModeStore.getState().enabled
    const next = game && !overlaysNeedLyrics() ? 'off' : 'normal'
    if (mode === next) return
    stopClock?.()
    mode = next
    stopClock = next === 'off' ? undefined : startClock()
  }
  const stopGame = useGameModeStore.subscribe((state, previous) => {
    if (state.enabled !== previous.enabled) sync()
  })
  const stopVisual = useVisualStore.subscribe((state, previous) => {
    if (state.fx.desktopLyrics !== previous.fx.desktopLyrics) sync()
  })
  const stopSettings = useSettingsStore.subscribe((state, previous) => {
    if (state.miniPlayerEnabled !== previous.miniPlayerEnabled || state.notchEnabled !== previous.notchEnabled) sync()
  })
  sync()
  let stopped = false
  stopLyricsClock = () => {
    if (stopped) return
    stopped = true
    stopGame()
    stopVisual()
    stopSettings()
    stopClock?.()
    stopLyricsClock = undefined
  }
  return stopLyricsClock
}
