import { usePlayerStore } from '../stores/player'
import { usePlaylistStore } from '../stores/playlist'
import { useVisualStore } from '../stores/visual'
import { useSettingsStore } from '../stores/settings'
import { useAmbientStore } from '../stores/ambient'
import { overlayInkTint } from './accent-theme'
import { matchedBilibiliTrack, subscribeCurrentTrackCover, trackCoverOf, useBilibiliCoverStore } from '../stores/bilibili-covers'
import { bilibiliTrackDisplay } from './bilibili-track-display'
import { playbackClip, subscribePlaybackClip } from './playback-controls'
import { sizedImage } from './image-size'
import { likeKeyOf, useLikesStore } from '../stores/likes'

let stopTraySync: (() => void) | undefined

/** 进度只在播放状态、曲目变化或跳转时推送快照，托盘小播放器自行按时间推算，避免高频 IPC。 */
const SEEK_DRIFT_SECONDS = 1.5

export function initTraySync(): () => void {
  if (stopTraySync) return stopTraySync
  const desktop = window.desktop
  if (!desktop?.updateTrayPlayback) return () => {}
  let snapshot = { position: 0, at: 0, playing: false }
  const push = () => {
    const player = usePlayerStore.getState()
    const track = player.currentTrack
    const display = bilibiliTrackDisplay(track, matchedBilibiliTrack(track))
    const cover = trackCoverOf(track)
    const playing = player.status === 'playing' || (track?.source === 'apple' && player.status === 'loading')
    snapshot = { position: player.position, at: Date.now(), playing }
    const settings = useSettingsStore.getState()
    const likes = useLikesStore.getState()
    // 与播放栏红心按钮同一可见条件；首次遇到的曲目补查红心状态，结果经订阅回推。
    const likeable = !!track && likes.supports(track) && (track.source !== 'netease' || settings.neteaseLoggedIn)
    if (track && likeable && !(likeKeyOf(track) in likes.likedByKey)) void likes.ensureChecked(track).catch(() => {})
    void desktop.updateTrayPlayback({
      title: display?.name ?? track?.name ?? '', artist: display?.artist ?? track?.artist ?? '',
      hasTrack: !!track,
      playing,
      canSkip: usePlaylistStore.getState().queue.length > 0,
      volume: player.volume, desktopLyrics: useVisualStore.getState().fx.desktopLyrics,
      trayPlayer: settings.trayPlayerEnabled, notch: settings.notchEnabled, miniPlayer: settings.miniPlayerEnabled,
      notchLyrics: settings.notchAppearance.lyrics, notchLyricWidth: settings.notchAppearance.lyricWidth, notchSpectrum: settings.notchAppearance.spectrum, surfaceStyle: settings.surfaceStyle, sliderMotion: settings.performance.sliderMotion,
      likeable, liked: !!track && !!likes.likedByKey[likeKeyOf(track)],
      coverUrl: cover ? sizedImage(cover, 240) : '',
      accent: useAmbientStore.getState().palette[0] ?? '',
      ...overlayInkTint(settings, useAmbientStore.getState().palette[0]),
      position: player.position, rate: player.rate, positionAt: snapshot.at, duration: player.duration,
      ...playbackClip()
    }).catch(() => {})
  }
  push()
  const stopPlayer = usePlayerStore.subscribe((state, previous) => {
    if (state.currentTrack !== previous.currentTrack || state.status !== previous.status || state.volume !== previous.volume
      || state.rate !== previous.rate || state.duration !== previous.duration || state.seekRevision !== previous.seekRevision) {
      push()
      return
    }
    if (state.position === previous.position) return
    // 主动定位由 seekRevision 立即推送；其余跳转表现为单次大跨度；播放中再按时间校验，卡顿缓冲导致的累计偏差也会重新对齐。
    const jumped = Math.abs(state.position - previous.position) > SEEK_DRIFT_SECONDS
    const drifted = snapshot.playing && Math.abs(state.position - snapshot.position - (Date.now() - snapshot.at) * state.rate / 1000) > SEEK_DRIFT_SECONDS * 2
    const pausedSeek = desktop.platform === 'win32' && state.currentTrack && state.status === 'paused'
    if (jumped || drifted || pausedSeek) push()
  })
  const stopQueue = usePlaylistStore.subscribe((state, previous) => {
    if (state.queue !== previous.queue) push()
  })
  const stopLyrics = useVisualStore.subscribe((state, previous) => {
    if (state.fx.desktopLyrics !== previous.fx.desktopLyrics) push()
  })
  const stopSettings = useSettingsStore.subscribe((state, previous) => {
    if (state.trayPlayerEnabled !== previous.trayPlayerEnabled || state.notchEnabled !== previous.notchEnabled || state.notchAppearance !== previous.notchAppearance || state.miniPlayerEnabled !== previous.miniPlayerEnabled || state.neteaseLoggedIn !== previous.neteaseLoggedIn
      || state.surfaceStyle !== previous.surfaceStyle || state.performance.sliderMotion !== previous.performance.sliderMotion || state.accentMode !== previous.accentMode || state.accentCustom !== previous.accentCustom
      || state.textTint !== previous.textTint) push()
  })
  const stopLikes = useLikesStore.subscribe((state, previous) => {
    const track = usePlayerStore.getState().currentTrack
    if (!track) return
    const key = likeKeyOf(track)
    if (state.likedByKey[key] !== previous.likedByKey[key] || state.revision !== previous.revision) push()
  })
  const stopAmbient = useAmbientStore.subscribe((state, previous) => {
    if (state.palette[0] !== previous.palette[0]) push()
  })
  const stopCover = subscribeCurrentTrackCover(push)
  const stopIdentity = useBilibiliCoverStore.subscribe((state, previous) => {
    const track = usePlayerStore.getState().currentTrack
    if (matchedBilibiliTrack(track, state.entries) !== matchedBilibiliTrack(track, previous.entries)) push()
  })
  const stopClip = subscribePlaybackClip(push)
  let stopped = false
  stopTraySync = () => {
    if (stopped) return
    stopped = true
    stopPlayer()
    stopQueue()
    stopLyrics()
    stopSettings()
    stopLikes()
    stopAmbient()
    stopCover()
    stopIdentity()
    stopClip()
    stopTraySync = undefined
  }
  return stopTraySync
}
