import { startPlaybackCore, flushListeningReports, usePlayerStore } from '../stores/player'
import { useSettingsStore } from '../stores/settings'
import { initProviderStore } from '../stores/providers'
import { initProviderAuthFailureSync } from '../stores/provider-auth'
import { initRecentPlaysTracking } from '../stores/recent'
import { initPlaybackPersistence } from './playback-persistence'
import { initMediaSession } from './media-session'
import { initTraySync } from './tray-sync'
import { initNotchSync } from './notch-sync'
import { initNotchLyricsSync } from './notch-lyrics-sync'
import { initDesktopPlaybackControls } from './desktop-playback-controls'
import { initGlobalShortcuts } from './global-shortcuts'
import { initGameModeSync } from './game-mode-sync'
import { initMiniPlayerSync } from './mini-player-sync'
import { initLyricsClock } from './lyrics-clock'
import { initLyricsLoader } from './lyrics-loader'
import { loadLyricsSourcePreferences } from '../stores/lyrics-source'
import { initDesktopLyricsSync } from './desktop-lyrics-sync'
import { initAmbientPaletteSync } from './ambient-palette-sync'
import { initWallpaperSync } from './wallpaper-sync'
import { initShuangePlayback } from './shuange-playback'
import { initDownloadQueueRuntime } from './download-queue-runtime'
import { initKaraokeQueueRuntime, useKaraokeStore } from '../stores/karaoke'
import { accompanimentId } from './karaoke-library'
import { initLoginStatusSync } from './login-status-sync'
import { initQishuiRadio } from './qishui-radio'
import { initRoamRadio } from './roam-radio'
import { initNeteaseListeningModes } from './netease-listening-modes'
import { useSleepTimerStore } from '../stores/sleep-timer'

let stopRuntime: (() => void) | undefined

/** 每个渲染宿主只启动一次；React 挂载/卸载不拥有播放生命周期，释放后不重启该核心。 */
export function startPlaybackRuntime(): () => void {
  if (stopRuntime) return stopRuntime
  useSettingsStore.getState().loadFromLocal()
  loadLyricsSourcePreferences()
  const stopProviders = initProviderStore()
  const stopAuth = initProviderAuthFailureSync()
  const stopCore = startPlaybackCore()
  const stopRecent = initRecentPlaysTracking()
  const stopPersistence = initPlaybackPersistence()
  const stopShuange = initShuangePlayback()
  const stopDownloads = initDownloadQueueRuntime()
  const stopKaraoke = initKaraokeQueueRuntime()
  const stopKaraokePlayed = initKaraokePlayedTracking()
  const stopLyricsClock = initLyricsClock()
  const stopLyricsLoader = initLyricsLoader()
  const stopDesktopLyrics = initDesktopLyricsSync()
  const stopAmbientPalette = initAmbientPaletteSync()
  const stopWallpaper = initWallpaperSync()
  const stopDesktopControls = initDesktopPlaybackControls()
  const stopShortcuts = initGlobalShortcuts()
  const stopMiniPlayer = initMiniPlayerSync()
  const stopGameMode = initGameModeSync(() => {
    // 初值先完成且期间没有模式广播时恢复一次；游戏模式下迷你条同样可开。
    const { miniPlayerEnabled, miniPlayerWidth } = useSettingsStore.getState()
    if (miniPlayerEnabled) void window.desktop?.setMiniPlayerEnabled(true, miniPlayerWidth).catch(() => {})
  })
  const stopLoginStatus = initLoginStatusSync()
  const stopQishuiRadio = initQishuiRadio()
  const stopRoamRadio = initRoamRadio()
  const stopNeteaseListeningModes = initNeteaseListeningModes()
  // 初始展示读取已经恢复的暂停态，不先向系统发布空状态。
  const stopTray = initTraySync()
  const stopNotch = initNotchSync()
  const stopNotchLyrics = initNotchLyricsSync()
  const stopMedia = initMediaSession()
  const stopListeningFlush = window.desktop?.onFlushListeningReports(async () => {
    // 主进程随后会强制销毁隐藏窗口，不能依赖 unload 才保存断点/取消任务。
    stopPersistence()
    await flushListeningReports()
    stopRuntime?.()
  })
  let stopped = false
  stopRuntime = () => {
    if (stopped) return
    stopped = true
    stopLoginStatus()
    stopQishuiRadio()
    stopRoamRadio()
    stopNeteaseListeningModes()
    // 最后存档在音频与会话释放前完成；取消待写定时器，避免退出后回写。
    stopPersistence()
    useSleepTimerStore.getState().cancel()
    stopDownloads()
    stopKaraoke()
    stopKaraokePlayed()
    stopRecent()
    stopShuange()
    stopLyricsLoader()
    stopLyricsClock()
    stopDesktopLyrics()
    stopAmbientPalette()
    stopWallpaper()
    stopMiniPlayer()
    stopGameMode()
    stopDesktopControls()
    stopShortcuts()
    stopTray()
    stopNotch()
    stopNotchLyrics()
    stopMedia()
    stopListeningFlush?.()
    stopCore()
    stopAuth()
    stopProviders()
  }
  return stopRuntime
}

/** 记录每个伴奏最近一次开始播放的时间；直接切换和从“我的伴奏”播放都算。 */
function initKaraokePlayedTracking(): () => void {
  const playingId = (state: ReturnType<typeof usePlayerStore.getState>) => state.currentTrack ? accompanimentId(state.accompaniment ?? state.currentTrack) : null
  let last = playingId(usePlayerStore.getState())
  return usePlayerStore.subscribe(state => {
    const id = playingId(state)
    if (id === last) return
    last = id
    if (id) useKaraokeStore.getState().markPlayed(id)
  })
}
