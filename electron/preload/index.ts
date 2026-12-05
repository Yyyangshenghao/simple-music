import { contextBridge, ipcRenderer } from 'electron'
import type { Track } from '../../src/types/domain'
import type {
  PlaybackRequest,
  PlaybackHostCommand,
  PlaybackHostReply,
  KaraokeHelperEvent,
  KaraokeHelperRequest,
  WindowState,
  WindowCloseState,
  WindowCloseBehavior,
  WindowCloseChoice,
  GameModeState,
  TrayPlaybackState,
  NotchLyricsPayload,
  LoginResult,
  QrLoginPoll,
  OkResult,
  LastUpdateInstall,
  LyricsPayload,
  WallpaperPayload,
  MiniPlayerPayload,
  HotkeyBinding,
  HotkeyResult,
  ExportPayload,
  BackgroundImportResult,
  FileResult,
  ImportResult,
  SystemFontFace,
  SystemFontResult
} from '../../src/types/ipc'
import type { DevMetricsSnapshot } from '../../src/types/dev-metrics'

function readServerPort(): number {
  const arg = process.argv.find((a) => a.startsWith('--simplemusic-server-port='))
  return arg ? Number(arg.split('=')[1]) || 0 : 0
}

function readServerPorts(): number[] {
  const arg = process.argv.find((a) => a.startsWith('--simplemusic-server-ports='))
  const ports = arg ? arg.split('=')[1].split(',').map(Number).filter(port => port > 0) : []
  return ports.length ? ports : [readServerPort()].filter(port => port > 0)
}

function readServerToken(): string {
  const arg = process.argv.find((a) => a.startsWith('--simplemusic-server-token='))
  return arg ? arg.slice('--simplemusic-server-token='.length) : ''
}

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: Electron.IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  isDesktop: true,
  playbackRole: process.argv.includes('--simplemusic-playback-host') ? 'host' as const : 'ui' as const,
  playbackRequest: (request: PlaybackRequest): Promise<unknown> => ipcRenderer.invoke('playback:request', request),
  onPlaybackCommand: (cb: (command: PlaybackHostCommand) => void) => on('playback:command', cb),
  playbackReply: (id: string, result: PlaybackHostReply): void => ipcRenderer.send('playback:reply', { id, result }),
  publishPlayback: (snapshot: unknown): void => ipcRenderer.send('playback:publish', snapshot),
  karaokeRequest: (request: KaraokeHelperRequest): void => ipcRenderer.send('karaoke:request', request),
  onKaraokeEvent: (cb: (event: KaraokeHelperEvent) => void) => on('karaoke:event', cb),
  onPlaybackSnapshot: (cb: (snapshot: unknown) => void) => on('playback:snapshot', cb),
  platform: process.platform,
  isPortable: process.platform === 'win32' && Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE),
  serverPort: readServerPort(),
  serverPorts: readServerPorts(),
  serverToken: readServerToken(),

  // 窗口
  showMainWindow: (): Promise<void> => ipcRenderer.invoke('window:show'),
  minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  toggleFullscreen: (): Promise<void> => ipcRenderer.invoke('window:toggle-fullscreen'),
  exitFullscreenWindowed: (): Promise<void> => ipcRenderer.invoke('window:exit-fullscreen-windowed'),
  getState: (): Promise<WindowState> => ipcRenderer.invoke('window:get-state'),
  close: (): Promise<void> => ipcRenderer.invoke('window:close'),
  getWindowCloseState: (): Promise<WindowCloseState> => ipcRenderer.invoke('window:get-close-state'),
  setWindowCloseBehavior: (behavior: WindowCloseBehavior): Promise<WindowCloseState> => ipcRenderer.invoke('window:set-close-behavior', behavior),
  resolveWindowClose: (choice: WindowCloseChoice): Promise<WindowCloseState> => ipcRenderer.invoke('window:resolve-close', choice),
  onWindowCloseState: (cb: (state: WindowCloseState) => void) => on<WindowCloseState>('window:close-state-changed', cb),
  maximize: (): Promise<void> => ipcRenderer.invoke('window:maximize'),
  onStateChange: (cb: (s: WindowState) => void) => on<WindowState>('window:state-changed', cb),
  getGameMode: (): Promise<GameModeState> => ipcRenderer.invoke('game-mode:get-state'),
  setGameMode: (state: GameModeState): Promise<GameModeState> => ipcRenderer.invoke('game-mode:set-state', state),
  onGameModeChange: (cb: (state: GameModeState) => void) => on<GameModeState>('game-mode:state-changed', cb),
  updateTrayPlayback: (state: TrayPlaybackState): Promise<OkResult> => ipcRenderer.invoke('tray:update-playback', state),
  pushNotchSpectrum: (bars: number[]): void => ipcRenderer.send('notch:spectrum', bars),
  pushNotchLyrics: (payload: NotchLyricsPayload): void => ipcRenderer.send('notch:lyrics', payload),
  startAppleAudioCapture: (): Promise<boolean> => ipcRenderer.invoke('apple:audio-capture-start'),
  onFlushListeningReports: (cb: () => Promise<void>): (() => void) => on<unknown>('playback:flush-listening', (id) => {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return
    void Promise.resolve().then(cb).catch(() => {}).finally(() => ipcRenderer.send('playback:listening-flushed', id))
  }),

  // 登录
  openNeteaseLogin: (): Promise<LoginResult> => ipcRenderer.invoke('login:netease-open'),
  clearNeteaseLogin: (): Promise<OkResult> => ipcRenderer.invoke('login:netease-clear'),
  openQQLogin: (): Promise<LoginResult> => ipcRenderer.invoke('login:qq-open'),
  clearQQLogin: (): Promise<OkResult> => ipcRenderer.invoke('login:qq-clear'),
  startNeteaseQrLogin: (): Promise<QrLoginPoll> => ipcRenderer.invoke('login:netease-qr-start'),
  pollNeteaseQrLogin: (): Promise<QrLoginPoll> => ipcRenderer.invoke('login:netease-qr-poll'),
  cancelNeteaseQrLogin: (): Promise<OkResult> => ipcRenderer.invoke('login:netease-qr-cancel'),

  // 桌面歌词
  setDesktopLyricsEnabled: (enabled: boolean, payload?: LyricsPayload): Promise<OkResult> =>
    ipcRenderer.invoke('lyrics:set-enabled', { enabled, payload }),
  updateDesktopLyrics: (payload: LyricsPayload): Promise<OkResult> => ipcRenderer.invoke('lyrics:update', payload),
  setDesktopLyricsLock: (locked: boolean): Promise<OkResult> => ipcRenderer.invoke('lyrics:set-lock', { locked }),
  moveDesktopLyricsBy: (dx: number, dy: number): Promise<OkResult> => ipcRenderer.invoke('lyrics:move-by', { dx, dy }),
  onDesktopLyricsLockState: (cb: (p: { locked: boolean }) => void) => on('lyrics:lock-state-changed', cb),
  onDesktopLyricsSizeState: (cb: (p: { size: number }) => void) => on('lyrics:size-changed', cb),
  onDesktopLyricsEnabledState: (cb: (p: { enabled: boolean; requested?: boolean }) => void) => on('lyrics:enabled-state-changed', cb),

  // 壁纸
  setWallpaperEnabled: (enabled: boolean, payload?: WallpaperPayload): Promise<OkResult> =>
    ipcRenderer.invoke('wallpaper:set-enabled', { enabled, payload }),
  updateWallpaper: (payload: WallpaperPayload): Promise<OkResult> => ipcRenderer.invoke('wallpaper:update', payload),

  // 迷你播放条
  setMiniPlayerEnabled: (enabled: boolean, width?: number): Promise<OkResult> =>
    ipcRenderer.invoke('miniplayer:set-enabled', { enabled, width }),
  updateMiniPlayer: (payload: MiniPlayerPayload): Promise<OkResult> => ipcRenderer.invoke('miniplayer:update', payload),
  onMiniPlayerControl: (cb: (p: { action: string; value?: number }) => void) => on('miniplayer:control', cb),
  onMiniPlayerWidthChanged: (cb: (p: { width: number }) => void) => on('miniplayer:width-changed', cb),
  onMiniPlayerAddToPlaylist: (cb: (track: Track) => void) => on('miniplayer:add-to-playlist', cb),

  // 快捷键
  configureHotkeys: (bindings: HotkeyBinding[], recording = false, settingsAccelerator?: string): Promise<HotkeyResult> =>
    ipcRenderer.invoke('hotkeys:configure', { bindings: bindings ?? [], recording, settingsAccelerator }),
  onHotkey: (cb: (p: { action: string; source?: 'menu' }) => void) => on('hotkey:triggered', cb),

  // 文件 / 应用
  exportJson: (payload: ExportPayload): Promise<FileResult> => ipcRenderer.invoke('file:export-json', payload),
  importJson: (): Promise<ImportResult> => ipcRenderer.invoke('file:import-json'),
  selectDirectory: (arg?: { title?: string; defaultPath?: string }): Promise<FileResult> =>
    ipcRenderer.invoke('file:select-directory', arg ?? {}),
  openDirectory: (path: string): Promise<OkResult> => ipcRenderer.invoke('file:open-directory', { path }),
  revealLocalTrack: (id: string): Promise<OkResult> => ipcRenderer.invoke('file:reveal-local-track', { id }),
  importBackground: (): Promise<BackgroundImportResult> => ipcRenderer.invoke('background:import'),
  removeBackground: (id: string): Promise<OkResult> => ipcRenderer.invoke('background:remove', { id }),
  listSystemFonts: (): Promise<SystemFontResult> => ipcRenderer.invoke('system:list-fonts'),
  listFontFaces: (family: string): Promise<SystemFontFace[]> => ipcRenderer.invoke('system:font-faces', family),
  restartApp: (): Promise<OkResult> => ipcRenderer.invoke('app:restart'),
  installUpdate: (filePath: string, version?: string): Promise<OkResult> =>
    ipcRenderer.invoke('app:install-update', { filePath, version }),
  takeLastUpdateInstall: (): Promise<LastUpdateInstall | null> => ipcRenderer.invoke('app:last-update-install'),

  // 开发模式资源监控（打包版未注册，调用会失败）
  getDevMetrics: (): Promise<DevMetricsSnapshot> => ipcRenderer.invoke('dev:metrics')
}

contextBridge.exposeInMainWorld('desktop', api)
export type DesktopApi = typeof api

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.classList.add('desktop-shell-root')
  document.body.classList.add('desktop-shell')
})
