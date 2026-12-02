import { lyricPlaybackPosition } from './lyric-playback-position'
import { usePlayerStore } from '../stores/player'
import { useLyricsStore } from '../stores/lyrics'
import { useGameModeStore } from '../stores/game-mode'
import { useVisualStore } from '../stores/visual'
import { useSettingsStore } from '../stores/settings'
import { overlaysNeedLyrics } from './game-mode-overlays'

function startClock(): () => void {
  let disposed = false
  let timer: ReturnType<typeof setInterval> | undefined
  const tick = () => {
    if (disposed) return
    const state = usePlayerStore.getState()
    useLyricsStore.getState().tick(state.playbackTransport === 'musickit'
      ? lyricPlaybackPosition(state)
      : state.position)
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
  const stopOffset = useLyricsStore.subscribe((state, previous) => {
    if (state.offsetSec !== previous.offsetSec) tick()
  })
  return () => {
    disposed = true
    stopPlayer()
    stopOffset()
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
