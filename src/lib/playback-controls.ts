import { usePlayerStore } from '../stores/player'
import { usePlaylistStore } from '../stores/playlist'
import { useShuangeStore } from '../stores/shuange'
import { useSleepTimerStore } from '../stores/sleep-timer'

/** 外部上下首控制跟随当前播放模式，刷歌期间保留原队列。 */
export function stepPlayback(direction: 1 | -1): void {
  const shuange = useShuangeStore.getState()
  const controls = shuange.active ? shuange : usePlaylistStore.getState()
  if (direction === 1) void controls.next()
  else void controls.prev()
}

/** 播放器已由刷歌接管；刚进入刷歌、旧歌还在播时仍按普通播放处理。 */
function playingShuange(): boolean {
  return useShuangeStore.getState().active && String(usePlayerStore.getState().contextId ?? '').startsWith('shuange:')
}

/** 所有进度条与外部定位的统一入口：刷歌中拖出片段转为听全曲，不会被当成片段播完而切歌。 */
export function seekPlayback(seconds: number): void {
  if (playingShuange()) useShuangeStore.getState().seekTo(seconds)
  else usePlayerStore.getState().seek(seconds)
}

export interface PlaybackClip {
  /** 精彩片段区间（秒）；没有片段时两者都为 0。 */
  clipStart: number
  clipEnd: number
  /** 播完整首：进度从头填充，片段只留淡标记。 */
  clipFull: boolean
  /** 刷歌正在换歌，暂不接受定位。 */
  seekLocked: boolean
}

/** 悬浮窗进度条所需的刷歌状态，与刷歌页时间轴同一口径。 */
export function playbackClip(): PlaybackClip {
  const none = { clipStart: 0, clipEnd: 0, clipFull: false, seekLocked: false }
  if (!playingShuange()) return none
  const { loading, offset, full } = useShuangeStore.getState()
  if (loading) return { ...none, seekLocked: true }
  if (!offset || offset.endSec <= offset.startSec) return none
  return { clipStart: offset.startSec, clipEnd: offset.endSec, seekLocked: false,
    clipFull: full || useSleepTimerStore.getState().phase === 'finishing-track' }
}

export function subscribePlaybackClip(listener: () => void): () => void {
  const stopShuange = useShuangeStore.subscribe((state, previous) => {
    if (state.active !== previous.active || state.loading !== previous.loading
      || state.offset !== previous.offset || state.full !== previous.full) listener()
  })
  const stopTimer = useSleepTimerStore.subscribe((state, previous) => {
    if (state.phase !== previous.phase) listener()
  })
  return () => { stopShuange(); stopTimer() }
}
