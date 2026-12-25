import { attachTaskbar } from './windows-taskbar'
import { Tray, Menu, nativeImage, app } from 'electron'
import { join } from 'node:path'
import { returnFromMiniPlayer, triggerMiniPlayerControl } from './overlay-manager'
import { getGameMode, setGameMode, onGameModeChange } from './game-mode'
import { destroyTrayPlayer, hideTrayPlayer, setTrayPlayerState, toggleTrayPlayer } from './tray-player'
import { destroyNotch, syncNotch } from './notch-window'
import type { OkResult, TrayPlaybackState } from '../../src/types/ipc'
import { clampNotchLyricWidth } from '../../src/lib/notch-layout'

let tray: Tray | null = null
let menu: Electron.Menu | null = null
let stopGameModeSync: (() => void) | undefined
let playback: TrayPlaybackState = {
  title: '', artist: '', playing: false, hasTrack: false, canSkip: false, volume: 1, desktopLyrics: false
}
let updateTaskbar: ((state: TrayPlaybackState) => void) | undefined

export function attachWindowsTaskbar(win: Electron.BrowserWindow): void {
  const update = attachTaskbar(win, playback, control)
  updateTaskbar = update
  win.once('closed', () => {
    if (updateTaskbar === update) updateTaskbar = undefined
  })
}

let previousVolume = 1
/** 只有这些字段影响原生菜单；封面、进度等只转发给小播放器。 */
const MENU_KEYS = ['title', 'artist', 'playing', 'hasTrack', 'canSkip', 'volume', 'desktopLyrics', 'trayPlayer', 'miniPlayer', 'notch'] as const

function showPlayer(): void {
  const mode = getGameMode()
  if (mode.enabled) setGameMode({ ...mode, enabled: false }, false)
  // macOS 点菜单栏图标不会激活应用，单靠 BrowserWindow.focus() 窗口会留在其他应用后面；
  // 从小播放器里点则因弹窗已持有焦点而正常。托盘入口统一先抢占激活。
  if (process.platform === 'darwin') app.focus({ steal: true })
  returnFromMiniPlayer()
}

function toggleGameMode(): void {
  setGameMode({ ...getGameMode(), enabled: !getGameMode().enabled })
}

/** 小播放器拿到的状态附带游戏模式，供开关按钮显示。 */
function pushTrayPlayerState(): void {
  const next = { ...playback, gameMode: getGameMode().enabled }
  setTrayPlayerState(next)
  // 刘海复用同一份曲目状态。
  syncNotch(next)
}

function onGameModeChanged(): void {
  refreshMenu()
  pushTrayPlayerState()
}

/** 托盘菜单与小播放器共用：没有曲目时不发播放命令（macOS 顶层菜单项无法禁用）。 */
export function trayControl(action: string, value?: number): OkResult {
  // 悬浮窗开关交给播放运行时落设置；游戏模式下同样可用，主窗口已释放时托盘是唯一入口。
  if (action === 'desktop-lyrics' || action === 'mini-player' || action === 'notch') return triggerMiniPlayerControl(action)
  if (action === 'game-mode') {
    toggleGameMode()
    return { ok: true }
  }
  if (action === 'quit') {
    hideTrayPlayer()
    app.quit()
    return { ok: true }
  }
  if (!['play-pause', 'prev', 'next', 'seek', 'volume', 'volume-up', 'volume-down', 'like'].includes(action)) return { ok: false, error: 'INVALID_ACTION' }
  if (action === 'like' && !playback.likeable) return { ok: false, error: 'NOT_LIKEABLE' }
  if (!playback.hasTrack || ((action === 'prev' || action === 'next') && !playback.canSkip)) return { ok: false, error: 'NO_TRACK' }
  return triggerMiniPlayerControl(action, value)
}

function control(action: string, value?: number): void {
  trayControl(action, value)
}

/** 小播放器「打开主窗口」：与托盘菜单同一路径。 */
export function showPlayerFromTray(): OkResult {
  hideTrayPlayer()
  showPlayer()
  return { ok: true }
}

/**
 * 开启小播放器时右键弹出小播放器、左键打开主窗口，不再挂原生菜单。
 * Linux 的 AppIndicator 不发出右键事件，仍保留原生菜单。
 */
function rightClickOpensPlayer(): boolean {
  return !!playback.trayPlayer && process.platform !== 'linux'
}

function refreshMenu(): void {
  if (!tray || tray.isDestroyed()) return
  const mode = getGameMode()
  const track = playback.hasTrack ? [playback.title, playback.artist].filter(Boolean).join(' · ') : '暂无播放歌曲'
  tray.setToolTip(`Simple Music${mode.enabled ? ' · 游戏模式' : ''}\n${track}`)
  menu = Menu.buildFromTemplate([
    { label: track.replace(/&/g, '&&'), enabled: false },
    { type: 'separator' },
    { label: playback.playing ? '暂停' : '播放', enabled: playback.hasTrack, click: () => control('play-pause') },
    { label: '上一首', enabled: playback.canSkip, click: () => control('prev') },
    { label: '下一首', enabled: playback.canSkip, click: () => control('next') },
    { label: '音量', submenu: [
      { label: playback.volume === 0 ? '取消静音' : '静音', enabled: playback.hasTrack,
        click: () => control('volume', playback.volume === 0 ? previousVolume : 0) },
      { label: '增大音量', enabled: playback.hasTrack, click: () => control('volume-up') },
      { label: '减小音量', enabled: playback.hasTrack, click: () => control('volume-down') }
    ] },
    { type: 'separator' },
    { label: '游戏模式', type: 'checkbox', checked: mode.enabled,
      click: toggleGameMode },
    { label: '桌面歌词', type: 'checkbox', checked: playback.desktopLyrics,
      click: () => triggerMiniPlayerControl('desktop-lyrics') },
    { label: '迷你播放条', type: 'checkbox', checked: !!playback.miniPlayer,
      click: () => triggerMiniPlayerControl('mini-player') },
    { label: '灵动岛', type: 'checkbox', checked: !!playback.notch,
      click: () => triggerMiniPlayerControl('notch') },
    { label: '显示主窗口', click: showPlayer },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() }
  ])
  tray.setContextMenu(rightClickOpensPlayer() ? null : menu)
}

function handleClick(): void {
  if (!tray || tray.isDestroyed()) return
  // 开启小播放器后左键直接回主窗口；未开启时 macOS 单击由原生菜单处理。
  if (rightClickOpensPlayer() || process.platform !== 'darwin') showPlayerFromTray()
}

function handleRightClick(): void {
  if (!tray || tray.isDestroyed()) return
  // macOS 贴着菜单栏图标弹出；Windows 跟随鼠标，任务栏可能被隐藏或换成第三方 Dock，图标坐标不可信。
  if (rightClickOpensPlayer()) toggleTrayPlayer(process.platform === 'darwin' ? tray.getBounds() : undefined)
}

/** 只在曲目、播放状态或控制设置变化时更新，不订阅高频进度。 */
export function updateTrayPlayback(value: TrayPlaybackState): OkResult {
  const next: TrayPlaybackState = {
    title: typeof value?.title === 'string' ? value.title.slice(0, 160) : '',
    artist: typeof value?.artist === 'string' ? value.artist.slice(0, 160) : '',
    playing: !!value?.playing, hasTrack: !!value?.hasTrack, canSkip: !!value?.canSkip,
    volume: Number.isFinite(value?.volume) ? Math.max(0, Math.min(1, value.volume)) : 1,
    desktopLyrics: !!value?.desktopLyrics,
    trayPlayer: !!value?.trayPlayer,
    notch: !!value?.notch,
    miniPlayer: !!value?.miniPlayer,
    notchLyrics: value?.notchLyrics === 'left' || value?.notchLyrics === 'off' ? value.notchLyrics : 'right',
    notchLyricWidth: clampNotchLyricWidth(value?.notchLyricWidth),
    notchSpectrum: value?.notchSpectrum !== false,
    coverUrl: typeof value?.coverUrl === 'string' && /^(https?:|data:image\/)/.test(value.coverUrl) ? value.coverUrl.slice(0, 4096) : '',
    accent: typeof value?.accent === 'string' && /^#[0-9a-f]{3,8}$/i.test(value.accent) ? value.accent : '',
    inkTint: typeof value?.inkTint === 'string' && /^#[0-9a-f]{6}$/i.test(value.inkTint) ? value.inkTint : '',
    inkTintK: Number.isFinite(value?.inkTintK) ? Math.max(0, Math.min(2, Number(value.inkTintK))) : 0,
    position: Number.isFinite(value?.position) ? Math.max(0, Number(value.position)) : 0,
    rate: Number.isFinite(value?.rate) && Number(value.rate) > 0 ? value.rate : 1,
    positionAt: Number.isFinite(value?.positionAt) ? Number(value.positionAt) : 0,
    duration: Number.isFinite(value?.duration) ? Math.max(0, Number(value.duration)) : 0,
    clipStart: Number.isFinite(value?.clipStart) ? Math.max(0, Number(value.clipStart)) : 0,
    clipEnd: Number.isFinite(value?.clipEnd) ? Math.max(0, Number(value.clipEnd)) : 0,
    clipFull: !!value?.clipFull,
    seekLocked: !!value?.seekLocked,
    likeable: !!value?.likeable,
    surfaceStyle: value?.surfaceStyle === 'plain' || value?.surfaceStyle === 'liquid' ? value.surfaceStyle : 'frosted',
    sliderMotion: value?.sliderMotion !== false,
    liked: !!value?.liked
  }
  const keys = Object.keys(next) as (keyof TrayPlaybackState)[]
  if (keys.every(key => next[key] === playback[key])) return { ok: true }
  const menuChanged = MENU_KEYS.some(key => next[key] !== playback[key])
  playback = next
  updateTaskbar?.(next)
  if (next.volume > 0) previousVolume = next.volume
  if (!next.trayPlayer) hideTrayPlayer()
  pushTrayPlayerState()
  if (menuChanged) refreshMenu()
  return { ok: true }
}

/**
 * 托盘图标。build/icon.png 经 package.json build.files 打进 asar 根，
 * dev 下相对 out/main 回到仓库根，两种环境同一相对路径可用。
 */
function trayImage(): Electron.NativeImage {
  const img = nativeImage.createFromPath(join(import.meta.dirname, '../../build/icon.png'))
  if (img.isEmpty()) return img
  const size = process.platform === 'darwin' ? 18 : 16
  return img.resize({ width: size, height: size })
}

export function createTray(): void {
  if (tray && !tray.isDestroyed()) return
  tray = new Tray(trayImage())
  refreshMenu()
  stopGameModeSync = onGameModeChange(onGameModeChanged)
  tray.on('click', handleClick)
  tray.on('right-click', handleRightClick)
  tray.on('double-click', showPlayerFromTray)
}

export function destroyTray(): void {
  destroyTrayPlayer()
  destroyNotch()
  menu = null
  stopGameModeSync?.()
  stopGameModeSync = undefined
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
}
