import { contextBridge, ipcRenderer } from 'electron'
import type { LyricsPayload, WallpaperPayload, MiniPlayerPayload, HotBounds, TrayPlaybackState } from '../../src/types/ipc'
import type { Track } from '../../src/types/domain'

// preload 早于页面脚本执行：先接住首屏快照，避免 React effect 尚未订阅时丢状态。
let lyricsState: LyricsPayload = {}
const lyricsListeners = new Set<(payload: LyricsPayload) => void>()
ipcRenderer.on('overlay:lyrics-state', (_event, payload: LyricsPayload) => {
  lyricsState = { ...lyricsState, ...payload }
  for (const listener of lyricsListeners) listener(lyricsState)
})

let wallpaperState: WallpaperPayload = {}
const wallpaperListeners = new Set<(payload: WallpaperPayload) => void>()
ipcRenderer.on('overlay:wallpaper-state', (_event, payload: WallpaperPayload) => {
  wallpaperState = { ...wallpaperState, ...payload }
  for (const listener of wallpaperListeners) listener(wallpaperState)
})

let miniPlayerState: MiniPlayerPayload = {}
const miniPlayerListeners = new Set<(payload: MiniPlayerPayload) => void>()
ipcRenderer.on('overlay:miniplayer-state', (_event, payload: MiniPlayerPayload) => {
  miniPlayerState = { ...miniPlayerState, ...payload }
  for (const listener of miniPlayerListeners) listener(payload)
})

let trayPlayerState: TrayPlaybackState | null = null
const trayPlayerListeners = new Set<(payload: TrayPlaybackState) => void>()
ipcRenderer.on('overlay:tray-player-state', (_event, payload: TrayPlaybackState) => {
  trayPlayerState = payload
  for (const listener of trayPlayerListeners) listener(payload)
})
type TrayPlayerShown = { placement: 'below' | 'above' }
let trayPlayerShown: TrayPlayerShown | null = null
const trayPlayerShownListeners = new Set<(payload: TrayPlayerShown) => void>()
ipcRenderer.on('overlay:tray-player-shown', (_event, payload: TrayPlayerShown) => {
  trayPlayerShown = payload
  for (const listener of trayPlayerShownListeners) listener(payload)
})

const api = {
  platform: process.platform,
  onLyricsState: (cb: (p: LyricsPayload) => void): (() => void) => {
    lyricsListeners.add(cb)
    if (Object.keys(lyricsState).length) cb(lyricsState)
    return () => { lyricsListeners.delete(cb) }
  },
  onWallpaperState: (cb: (p: WallpaperPayload) => void): (() => void) => {
    wallpaperListeners.add(cb)
    if (Object.keys(wallpaperState).length) cb(wallpaperState)
    return () => { wallpaperListeners.delete(cb) }
  },
  setLyricsDrag: (dragging: boolean) => ipcRenderer.invoke('overlay:lyrics-set-dragging', { dragging }),
  setLyricsPointerCapture: (active: boolean) => ipcRenderer.invoke('overlay:lyrics-set-pointer-capture', { active }),
  setLyricsHotBounds: (bounds: HotBounds) => ipcRenderer.invoke('overlay:lyrics-set-hot-bounds', bounds),
  setLyricsControlBounds: (bounds: HotBounds & { hover?: HotBounds; contentWidth?: number }) => ipcRenderer.invoke('overlay:lyrics-set-control-bounds', bounds),
  setLyricsLockState: (locked: boolean) => ipcRenderer.invoke('overlay:lyrics-set-lock', { locked }),
  moveLyricsBy: (dx: number, dy: number) => ipcRenderer.invoke('overlay:lyrics-move-by', { dx, dy }),
  resizeLyrics: (width: number, height: number, anchor?: 'top-left') => ipcRenderer.invoke('overlay:lyrics-resize', { width, height, ...(anchor ? { anchor } : {}) }),
  closeLyrics: () => ipcRenderer.invoke('overlay:lyrics-close'),

  onMiniPlayerState: (cb: (p: MiniPlayerPayload) => void): (() => void) => {
    miniPlayerListeners.add(cb)
    if (Object.keys(miniPlayerState).length) cb(miniPlayerState)
    return () => { miniPlayerListeners.delete(cb) }
  },
  moveMiniPlayerBy: (dx: number, dy: number) => ipcRenderer.invoke('overlay:miniplayer-move-by', { dx, dy }),
  resizeMiniPlayerBy: (dx: number) => ipcRenderer.invoke('overlay:miniplayer-resize-by', { dx }),
  setMiniPlayerPopover: (open: boolean) => ipcRenderer.invoke('overlay:miniplayer-set-popover', { open }),
  miniPlayerControl: (action: string, value?: number) => ipcRenderer.invoke('overlay:miniplayer-control', { action, value }),
  closeMiniPlayer: () => ipcRenderer.invoke('overlay:miniplayer-close'),
  focusMainFromMiniPlayer: () => ipcRenderer.invoke('overlay:miniplayer-focus-main'),
  addToPlaylistFromMiniPlayer: (track: Track) => ipcRenderer.invoke('overlay:miniplayer-add-to-playlist', track),

  onTrayPlayerState: (cb: (p: TrayPlaybackState) => void): (() => void) => {
    trayPlayerListeners.add(cb)
    if (trayPlayerState) cb(trayPlayerState)
    return () => { trayPlayerListeners.delete(cb) }
  },
  onTrayPlayerShown: (cb: (p: TrayPlayerShown) => void): (() => void) => {
    trayPlayerShownListeners.add(cb)
    if (trayPlayerShown) cb(trayPlayerShown)
    return () => { trayPlayerShownListeners.delete(cb) }
  },
  trayPlayerControl: (action: string, value?: number) => ipcRenderer.invoke('overlay:tray-player-control', { action, value }),
  trayPlayerOpenMain: () => ipcRenderer.invoke('overlay:tray-player-open-main'),
  trayPlayerHide: () => ipcRenderer.invoke('overlay:tray-player-hide')
}

contextBridge.exposeInMainWorld('desktopOverlay', api)
export type DesktopOverlayApi = typeof api
