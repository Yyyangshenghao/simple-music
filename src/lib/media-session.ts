import { usePlayerStore } from '../stores/player'
import { matchedBilibiliTrack, trackCoverOf, useBilibiliCoverStore } from '../stores/bilibili-covers'
import { bilibiliTrackDisplay } from './bilibili-track-display'
import { playbackClip, seekPlayback, stepPlayback } from './playback-controls'
import { useSettingsStore } from '../stores/settings'
import { sizedImage } from './image-size'
import { probeCover, recoveredCover } from './cover-probe'
import type { Track } from '../types/domain'

/** 通过系统媒体会话同步曲目信息和播放控制。 */

const POSITION_SYNC_MS = 1000
const MEDIA_ARTWORK_PX = 512

let stopArtworkProbe: (() => void) | undefined

function updateMetadata(track: Track | null): void {
  stopArtworkProbe?.()
  stopArtworkProbe = undefined
  if (!track) {
    navigator.mediaSession.metadata = null
    return
  }
  const cover = trackCoverOf(track)
  const matched = matchedBilibiliTrack(track)
  const display = bilibiliTrackDisplay(track, matched)
  const show = (artwork: string) => { navigator.mediaSession.metadata = new MediaMetadata({
    title: display?.name ?? track.name,
    artist: display?.artist ?? track.artist,
    album: matched?.album ?? (typeof track.album === 'string' ? track.album : undefined),
    // 系统媒体面板只显示小图；原图（常见 3000px PNG）会在播放宿主主线程整张解码
    artwork: artwork ? [{ src: artwork, sizes: `${MEDIA_ARTWORK_PX}x${MEDIA_ARTWORK_PX}` }] : []
  }) }
  const src = cover ? sizedImage(cover, MEDIA_ARTWORK_PX) : ''
  show(recoveredCover(src))
  // 系统取图失败不会通知页面，旁路探测，失败时换成备用地址。
  if (src && typeof Image !== 'undefined') stopArtworkProbe = probeCover(src, show)
}

function syncPositionState(): void {
  const { currentTrack, position, duration, status, rate } = usePlayerStore.getState()
  navigator.mediaSession.playbackState = !currentTrack ? 'none'
    : status === 'playing' || status === 'loading' ? 'playing' : 'paused'
  try {
    if (!currentTrack || !Number.isFinite(duration) || duration <= 0) {
      navigator.mediaSession.setPositionState()
      return
    }
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(Math.max(position, 0), duration),
      playbackRate: rate
    })
  } catch {
    /* 参数瞬时越界(切歌间隙)时忽略 */
  }
}

function seekBy(direction: number, offset = 10): void {
  const { currentTrack, position, duration } = usePlayerStore.getState()
  if (!currentTrack || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(offset)) return
  seekPlayback(Math.max(0, Math.min(duration, position + direction * offset)))
}

let stopMediaSession: (() => void) | undefined

/** 由播放宿主启停；环境不支持 mediaSession 时静默跳过。 */
export function initMediaSession(): () => void {
  if (stopMediaSession) return stopMediaSession
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return () => {}

  const ms = navigator.mediaSession
  let stopped = false
  const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
    play: () => usePlayerStore.getState().play(),
    pause: () => usePlayerStore.getState().pause(),
    previoustrack: () => stepPlayback(-1),
    nexttrack: () => stepPlayback(1),
    stop: () => {
      usePlayerStore.getState().pause()
      // 刷歌停止后回到片段开头，不因此转为听全曲。
      const clip = playbackClip()
      seekPlayback(clip.clipFull ? 0 : clip.clipStart)
    },
    seekbackward: (d) => seekBy(-1, d.seekOffset),
    seekforward: (d) => seekBy(1, d.seekOffset),
    seekto: (d) => {
      if (typeof d.seekTime === 'number') seekPlayback(d.seekTime)
    }
  }
  const applyEnabled = () => {
    const enabled = useSettingsStore.getState().mediaKeysEnabled
    for (const action of Object.keys(handlers) as MediaSessionAction[]) {
      const handler = handlers[action]!
      try {
        // 部分平台不支持 stop 等动作；不影响其他媒体键。
        // null 会恢复浏览器对 HTML audio 的默认控制，关闭时用空处理器阻止默认播放。
        ms.setActionHandler(action, (details) => {
          if (!stopped && useSettingsStore.getState().mediaKeysEnabled) handler(details)
        })
      } catch { /* unsupported action */ }
    }
    if (enabled) {
      updateMetadata(usePlayerStore.getState().currentTrack)
      syncPositionState()
    } else {
      stopArtworkProbe?.()
      stopArtworkProbe = undefined
      ms.metadata = null
      ms.playbackState = 'none'
      try { ms.setPositionState() } catch { /* unsupported position state */ }
    }
  }
  applyEnabled()
  const stopSettings = useSettingsStore.subscribe((state, previous) => {
    if (state.mediaKeysEnabled !== previous.mediaKeysEnabled) applyEnabled()
    else if (state.bilibiliAlbumCover !== previous.bilibiliAlbumCover) refreshCover()
  })

  let lastPositionSync = 0
  const stopPlayer = usePlayerStore.subscribe((s, prev) => {
    if (!useSettingsStore.getState().mediaKeysEnabled) return
    if (s.currentTrack !== prev.currentTrack) {
      coverShown = trackCoverOf(s.currentTrack)
      matchShown = matchedBilibiliTrack(s.currentTrack)
      updateMetadata(s.currentTrack)
    }
    if (s.currentTrack !== prev.currentTrack || s.status !== prev.status || s.duration !== prev.duration
      || s.rate !== prev.rate || (s.status !== 'playing' && s.position !== prev.position)) {
      syncPositionState()
      lastPositionSync = Date.now()
      return
    }
    if (s.position !== prev.position && Date.now() - lastPositionSync >= POSITION_SYNC_MS) {
      syncPositionState()
      lastPositionSync = Date.now()
    }
  })
  // 身份识别完成后同步曲名、歌手及封面，封面不变也需要更新元数据。
  let coverShown = trackCoverOf(usePlayerStore.getState().currentTrack)
  let matchShown = matchedBilibiliTrack(usePlayerStore.getState().currentTrack)
  const refreshCover = () => {
    const track = usePlayerStore.getState().currentTrack
    const cover = trackCoverOf(track)
    const match = matchedBilibiliTrack(track)
    if (cover === coverShown && match === matchShown) return
    coverShown = cover
    matchShown = match
    if (useSettingsStore.getState().mediaKeysEnabled) updateMetadata(track)
  }
  const stopCover = useBilibiliCoverStore.subscribe(refreshCover)
  stopMediaSession = () => {
    if (stopped) return
    stopped = true
    stopSettings()
    stopPlayer()
    stopCover()
    stopArtworkProbe?.()
    stopArtworkProbe = undefined
    for (const action of Object.keys(handlers) as MediaSessionAction[]) {
      try { ms.setActionHandler(action, null) } catch { /* unsupported action */ }
    }
    ms.metadata = null
    ms.playbackState = 'none'
    try { ms.setPositionState() } catch { /* unsupported position state */ }
    stopMediaSession = undefined
  }
  return stopMediaSession
}
