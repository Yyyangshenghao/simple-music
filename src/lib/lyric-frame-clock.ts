import { usePlayerStore } from '../stores/player'
import { useLyricsStore } from '../stores/lyrics'
import { lyricPlaybackPosition } from './lyric-playback-position'
import { startThrottledFrameLoop } from './throttled-frame'

export interface LyricFrame {
  /** 歌词时间轴上的秒数（已含用户歌词偏移） */
  time: number
  /** 正在逐帧推进：播放中且页面可见 */
  running: boolean
  /** performance.now() */
  now: number
}

type Listener = (frame: LyricFrame) => void

/**
 * 歌词逐字高亮与动态样式共用的帧时钟：全局只开一个限帧循环（60fps，高刷屏不按刷新率空转）。
 * 播放且页面可见时逐帧推送；暂停、隐藏时停帧，拖动、暂停和歌词偏移变化各推送一次，
 * 样式不必各自订阅播放器或自己开定时器。
 */
const listeners = new Set<Listener>()
/** 逐字扫光与动态样式 60fps 已足够顺滑；120/144Hz 屏上不限帧会让整页按刷新率重绘。 */
const FRAME_FPS = 60
let stopLoop: (() => void) | null = null
let detach: (() => void) | null = null

function frame(now = performance.now()): LyricFrame {
  const player = usePlayerStore.getState()
  const running = player.status === 'playing' && !document.hidden
  return { time: lyricPlaybackPosition(player) + useLyricsStore.getState().offsetSec, running, now }
}

function emit(value: LyricFrame): void {
  for (const listener of [...listeners]) {
    try { listener(value) } catch (error) { console.error('[lyric-frame-clock]', error) }
  }
}

function startLoop(): void {
  const loop = startThrottledFrameLoop(FRAME_FPS, (now) => {
    const value = frame(now)
    emit(value)
    // 监听器在推送中触发 refresh 时已换上新循环，这条循环就此结束，保持只有一条。
    if (stopLoop !== loop) return false
    if (value.running && listeners.size) return true
    stopLoop = null
    return false
  })
  stopLoop = loop
}

function stop(): void {
  stopLoop?.()
  stopLoop = null
}

/** 状态变化时推送一次，并按需启停逐帧循环。 */
function refresh(): void {
  stop()
  const value = frame()
  emit(value)
  if (value.running && listeners.size && !stopLoop) startLoop()
}

function attach(): () => void {
  const stopPlayer = usePlayerStore.subscribe((state, previous) => {
    if (state.status !== previous.status || state.currentTrack !== previous.currentTrack
      || state.playbackTransport !== previous.playbackTransport) refresh()
    // 暂停时拖动进度没有逐帧循环；跳到相同的存储位置也可能重置媒体时钟。
    else if (!stopLoop && (state.position !== previous.position || state.seekRevision !== previous.seekRevision)) refresh()
  })
  const stopLyrics = useLyricsStore.subscribe((state, previous) => {
    if (state.offsetSec !== previous.offsetSec && !stopLoop) refresh()
  })
  document.addEventListener('visibilitychange', refresh)
  return () => {
    stopPlayer()
    stopLyrics()
    document.removeEventListener('visibilitychange', refresh)
  }
}

/** 当前帧（不订阅）：参数或排版变化后、暂停没有新推送时，样式用它立刻按当前时间重写一次。 */
export function readLyricFrame(): LyricFrame {
  return frame()
}

export function subscribeLyricFrames(listener: Listener): () => void {
  listeners.add(listener)
  detach ??= attach()
  // 新订阅者立刻拿到当前位置；正在逐帧时下一帧自然会带上它。
  if (stopLoop) listener(frame())
  else refresh()
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    stop()
    detach?.()
    detach = null
  }
}
