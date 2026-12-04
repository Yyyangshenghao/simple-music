import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { resolveRendererUrl } from './window-manager'
import { hardenOverlayWindow } from './overlay-manager'
import type { IpcMainInvokeEvent } from 'electron'
import type { TrayPlaybackState } from '../../src/types/ipc'

/** 卡片尺寸；窗口四周留出阴影区，靠近托盘一侧留得少，卡片贴近图标。 */
export const TRAY_PLAYER_CARD = { width: 320, height: 212 }
const SHADOW_SIDE = 14
const SHADOW_NEAR = 6
const SHADOW_FAR = 22
const WINDOW_WIDTH = TRAY_PLAYER_CARD.width + SHADOW_SIDE * 2
const WINDOW_HEIGHT = TRAY_PLAYER_CARD.height + SHADOW_NEAR + SHADOW_FAR
/** 失焦隐藏后保留一段时间，短时间内再次点开无需重新加载；之后销毁省内存。 */
const IDLE_DESTROY_MS = 45_000
/** 点托盘图标时窗口先因失焦隐藏，紧随其后的 click 不应立刻重新弹出。 */
const REOPEN_GUARD_MS = 300
/**
 * Windows 点托盘图标后，任务栏会在鼠标抬起时把前台抢回去，同一次右键还可能连发两次事件；
 * 刚弹出的这段时间里失焦就把焦点拿回来，重复的切换请求直接忽略，否则窗口闪一下就没了。
 */
const SHOW_GRACE_MS = 450

type Placement = 'below' | 'above'

let win: BrowserWindow | null = null
let state: TrayPlaybackState | null = null
let placement: Placement = 'below'
let hiddenAt = 0
let shownAt = 0
let destroyTimer: ReturnType<typeof setTimeout> | undefined

function clearDestroyTimer(): void {
  if (destroyTimer !== undefined) clearTimeout(destroyTimer)
  destroyTimer = undefined
}

function sendState(): void {
  if (!win || win.isDestroyed() || !state) return
  win.webContents.send('overlay:tray-player-state', state)
}

/**
 * 依锚点位置决定弹出方向：锚点在屏幕上半向下弹，否则向上弹。
 * 不给锚点（Windows）时以鼠标位置为锚：任务栏可能被 MyDockFinder 之类的工具隐藏或替换，图标坐标不可信。
 */
function computeBounds(anchor?: Electron.Rectangle): { bounds: Electron.Rectangle; placement: Placement } {
  const valid = !!anchor && anchor.width > 0 && anchor.height > 0
  const point = valid
    ? { x: Math.round(anchor.x + anchor.width / 2), y: Math.round(anchor.y + anchor.height / 2) }
    : screen.getCursorScreenPoint()
  const area = screen.getDisplayNearestPoint(point).workArea
  const below = point.y < area.y + area.height / 2
  const minX = area.x
  const maxX = area.x + Math.max(0, area.width - WINDOW_WIDTH)
  const x = Math.round(Math.min(maxX, Math.max(minX, point.x - WINDOW_WIDTH / 2)))
  const edge = valid && anchor ? (below ? anchor.y + anchor.height : anchor.y) : point.y
  const y = below
    ? Math.max(area.y, edge + 4 - SHADOW_NEAR)
    : Math.min(area.y + area.height - WINDOW_HEIGHT, edge - 4 - WINDOW_HEIGHT + SHADOW_NEAR)
  return { bounds: { x, y: Math.round(y), width: WINDOW_WIDTH, height: WINDOW_HEIGHT }, placement: below ? 'below' : 'above' }
}

function createWindow(): BrowserWindow {
  const next = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Simple Music',
    // macOS 用不激活应用的面板：弹出时不把主窗口一起带到前台。
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    ...(process.platform === 'win32' ? { thickFrame: false } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/overlay.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true
    }
  })
  hardenOverlayWindow(next)
  try {
    next.setAlwaysOnTop(true, 'pop-up-menu')
    next.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } catch (e) {
    console.warn('Tray player topmost setup skipped:', (e as Error).message)
  }
  next.on('blur', () => {
    if (Date.now() - shownAt < SHOW_GRACE_MS) {
      setTimeout(() => {
        if (!next.isDestroyed() && next.isVisible() && !next.isFocused()) next.focus()
      }, 0)
      return
    }
    hideTrayPlayer()
  })
  next.webContents.on('did-finish-load', sendState)
  next.on('closed', () => {
    if (win === next) win = null
  })
  next.loadURL(resolveRendererUrl('overlays/tray-player/tray-player.html')).catch((e) =>
    console.warn('Tray player load failed:', (e as Error).message)
  )
  return next
}

function present(target: BrowserWindow, anchor?: Electron.Rectangle): void {
  const { bounds, placement: side } = computeBounds(anchor)
  shownAt = Date.now()
  placement = side
  target.setBounds(bounds, false)
  target.webContents.send('overlay:tray-player-shown', { placement })
  target.show()
  target.focus()
}

export function isTrayPlayerVisible(): boolean {
  return !!win && !win.isDestroyed() && win.isVisible()
}

/** 托盘右键：已显示则收起，否则在锚点（缺省为鼠标）旁弹出。 */
export function toggleTrayPlayer(anchor?: Electron.Rectangle): void {
  if (Date.now() - shownAt < SHOW_GRACE_MS) return
  if (isTrayPlayerVisible()) {
    hideTrayPlayer()
    return
  }
  if (Date.now() - hiddenAt < REOPEN_GUARD_MS) return
  clearDestroyTimer()
  if (win && !win.isDestroyed()) {
    present(win, anchor)
    return
  }
  const created = createWindow()
  win = created
  // 首次加载完成后再显示，避免透明窗口先闪一帧空白。
  created.once('ready-to-show', () => {
    if (win === created && !created.isDestroyed()) present(created, anchor)
  })
}

export function hideTrayPlayer(): void {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  hiddenAt = Date.now()
  win.hide()
  clearDestroyTimer()
  const target = win
  destroyTimer = setTimeout(() => {
    destroyTimer = undefined
    if (win === target && !target.isDestroyed() && !target.isVisible()) target.destroy()
  }, IDLE_DESTROY_MS)
}

export function destroyTrayPlayer(): void {
  clearDestroyTimer()
  const target = win
  win = null
  if (target && !target.isDestroyed()) target.destroy()
}

export function setTrayPlayerState(next: TrayPlaybackState): void {
  state = next
  sendState()
}

/** 只接受托盘小播放器自身主框架发来的请求。 */
export function isTrayPlayerSender(event: IpcMainInvokeEvent): boolean {
  return !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
}
