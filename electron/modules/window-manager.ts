import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { openExternalSafely } from './safe-open'
import type { WindowState, DisplayBounds } from '../../src/types/ipc'
import { serverPortArgs } from '../server-ports'

const APP_NAME = 'Simple Music'
const WINDOWED_ASPECT = 16 / 9
const WINDOWED_SCALE = 3 / 4
const WINDOWED_MARGIN = 32
const MIN_WINDOWED_WIDTH = 960
const MIN_WINDOWED_HEIGHT = 540

let mainWindow: BrowserWindow | null = null
let restoreMainWindow: (() => void) | undefined
const releasedWindows = new WeakSet<BrowserWindow>()
let releasedBounds: Electron.Rectangle | undefined

export function setMainWindowRestorer(restore: () => void): void { restoreMainWindow = restore }
export function isReleasedMainWindow(win: BrowserWindow): boolean { return releasedWindows.has(win) }
export function releaseMainWindow(): boolean {
  const win = mainWindow
  if (!win || win.isDestroyed()) return false
  releasedBounds = win.getNormalBounds()
  releasedWindows.add(win)
  win.destroy()
  return true
}

export function sendMainWindowEvent(channel: string, payload: unknown): void {
  focusMainWindow()
  const win = mainWindow
  if (!win || win.isDestroyed()) return
  const send = () => {
    if (mainWindow === win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }
  if (win.webContents.isLoadingMainFrame()) win.webContents.once('did-finish-load', send)
  else send()
}
let mainServerPort = 0
let mainServerToken = ''
let htmlFullscreenActive = false
let windowFullscreenActive = false
let stateTimer: NodeJS.Timeout | null = null

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

export function setShortcutRecording(recording: boolean): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.setIgnoreMenuShortcuts(recording)
}

export function getServerPort(): number {
  return mainServerPort
}

export function getServerToken(): string {
  return mainServerToken
}

/** 解析渲染层入口 URL：dev 走 vite，prod 走打包文件。 */
export function resolveRendererUrl(entry: string): string {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) return new URL(entry, devUrl.endsWith('/') ? devUrl : `${devUrl}/`).toString()
  return `file://${join(import.meta.dirname, '../renderer', entry)}`
}

/**
 * 目标 URL 是否仍在应用内。dev 下渲染层由 vite 提供，同 origin 即站内；
 * prod 是 file://，限定在打包出的 renderer 目录下，防止导航到磁盘上的其它文件。
 */
export function isInAppUrl(target: string, entry = resolveRendererUrl('index.html')): boolean {
  let url: URL
  let base: URL
  try {
    url = new URL(target)
    base = new URL(entry)
  } catch {
    return false
  }
  if (base.protocol === 'file:') {
    if (url.protocol !== 'file:') return false
    const dir = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1)
    return url.pathname.startsWith(dir)
  }
  return url.origin === base.origin
}

function rectsOverlapOnY(a: Electron.Rectangle, b: Electron.Rectangle): boolean {
  const aBottom = a.y + a.height
  const bBottom = b.y + b.height
  return aBottom > b.y && bBottom > a.y
}

function getDisplayState(win: BrowserWindow): {
  isPrimaryDisplay: boolean
  hasDisplayOnLeft: boolean
  hasDisplayOnRight: boolean
  displayBounds: DisplayBounds | null
} {
  const displays = screen.getAllDisplays()
  const primary = screen.getPrimaryDisplay()
  const display = win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : primary
  const bounds = display.bounds ?? primary.bounds
  const tol = 2
  const hasDisplayOnLeft = displays.some(
    (c) =>
      c.id !== display.id &&
      rectsOverlapOnY(bounds, c.bounds) &&
      Math.abs(c.bounds.x + c.bounds.width - bounds.x) <= tol
  )
  const hasDisplayOnRight = displays.some(
    (c) =>
      c.id !== display.id &&
      rectsOverlapOnY(bounds, c.bounds) &&
      Math.abs(bounds.x + bounds.width - c.bounds.x) <= tol
  )
  return {
    isPrimaryDisplay: display.id === primary.id,
    hasDisplayOnLeft,
    hasDisplayOnRight,
    displayBounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  }
}

export function getWindowState(win: BrowserWindow | null): WindowState {
  if (!win || win.isDestroyed()) {
    return {
      isMaximized: false,
      isNativeFullScreen: false,
      isHtmlFullScreen: false,
      isWindowFullScreen: false,
      isFullScreen: false,
      isMinimized: false,
      isVisible: false,
      isFocused: false,
      isPrimaryDisplay: true,
      hasDisplayOnLeft: false,
      hasDisplayOnRight: false,
      displayBounds: null
    }
  }
  return {
    isMaximized: win.isMaximized(),
    isNativeFullScreen: win.isFullScreen(),
    isHtmlFullScreen: htmlFullscreenActive,
    isWindowFullScreen: windowFullscreenActive,
    isFullScreen: win.isFullScreen() || htmlFullscreenActive || windowFullscreenActive,
    isMinimized: win.isMinimized(),
    isVisible: win.isVisible() && hiding?.win !== win,
    isFocused: win.isFocused(),
    ...getDisplayState(win)
  }
}

export function sendWindowState(win: BrowserWindow | null = mainWindow): void {
  if (!win || win.isDestroyed()) return
  win.webContents.send('window:state-changed', getWindowState(win))
}

export function scheduleWindowStateSend(win: BrowserWindow | null = mainWindow, delay = 80): void {
  if (!win || win.isDestroyed()) return
  if (stateTimer) clearTimeout(stateTimer)
  stateTimer = setTimeout(() => {
    stateTimer = null
    sendWindowState(win)
  }, delay)
}

function getWindowedBounds(win: BrowserWindow | null): Electron.Rectangle {
  const display =
    win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()
  const area = display.workArea
  const basis = display.bounds ?? area
  const maxWidth = Math.max(640, area.width - WINDOWED_MARGIN)
  const maxHeight = Math.max(360, area.height - WINDOWED_MARGIN)

  let width = Math.round(basis.width * WINDOWED_SCALE)
  let height = Math.round(width / WINDOWED_ASPECT)
  const scaledHeight = Math.round(basis.height * WINDOWED_SCALE)
  if (height > scaledHeight) {
    height = scaledHeight
    width = Math.round(height * WINDOWED_ASPECT)
  }
  if (width < MIN_WINDOWED_WIDTH && maxWidth >= MIN_WINDOWED_WIDTH && maxHeight >= MIN_WINDOWED_HEIGHT) {
    width = MIN_WINDOWED_WIDTH
    height = MIN_WINDOWED_HEIGHT
  }
  if (width > maxWidth) {
    width = maxWidth
    height = Math.round(width / WINDOWED_ASPECT)
  }
  if (height > maxHeight) {
    height = maxHeight
    width = Math.round(height * WINDOWED_ASPECT)
  }
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height
  }
}

export function applyWindowedBounds(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  if (win.isMaximized()) win.unmaximize()
  win.setMinimumSize(MIN_WINDOWED_WIDTH, MIN_WINDOWED_HEIGHT)
  win.setBounds(getWindowedBounds(win), false)
  sendWindowState(win)
}

export function exitFullscreenToWindow(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  windowFullscreenActive = false
  if (!win.isFullScreen()) {
    applyWindowedBounds(win)
    return
  }
  let applied = false
  const applyOnce = () => {
    if (applied || !win || win.isDestroyed() || win.isFullScreen()) return
    applied = true
    applyWindowedBounds(win)
  }
  win.once('leave-full-screen', () => setTimeout(applyOnce, 50))
  win.setFullScreen(false)
  setTimeout(applyOnce, 500)
}

export function toggleFullscreen(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  if (win.isFullScreen() || windowFullscreenActive) {
    exitFullscreenToWindow(win)
    return
  }
  windowFullscreenActive = true
  win.setFullScreen(true)
  sendWindowState(win)
}

/** 留给渲染层卸载界面并提交一个空帧的时间；超时未完成也照常隐藏。 */
const RELEASE_FRAME_MS = 200
let hiding: { win: BrowserWindow; timer: NodeJS.Timeout } | null = null

/**
 * 隐藏窗口，并让它不再占用画面显存。窗口一旦隐藏就不再出新帧，合成器会一直留着最后一帧的全部图块
 * （2256×1269@2x 窗口实测约 160MB）。macOS 上先设为全透明，等界面卸载、画出空帧后再真正隐藏。
 * Windows 的 setOpacity 会给窗口留下分层样式，因此其他平台直接隐藏。
 */
export function hideWindow(win: BrowserWindow): void {
  if (win.isDestroyed() || hiding?.win === win) return
  if (process.platform !== 'darwin' || !win.isVisible() || win.isMinimized() || win.isFullScreen()) {
    win.hide()
    sendWindowState(win)
    return
  }
  win.setOpacity(0)
  hiding = {
    win,
    timer: setTimeout(() => {
      hiding = null
      if (win.isDestroyed()) return
      win.hide()
      win.setOpacity(1)
      sendWindowState(win)
    }, RELEASE_FRAME_MS)
  }
  sendWindowState(win)
}

/** 隐藏途中又要显示时撤销，避免稍后把刚唤回的窗口藏掉。 */
function cancelHide(win: BrowserWindow): void {
  if (hiding?.win !== win) return
  clearTimeout(hiding.timer)
  hiding = null
  win.setOpacity(1)
}

export function focusMainWindow(): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) restoreMainWindow?.()
  if (!mainWindow || mainWindow.isDestroyed()) return false
  cancelHide(mainWindow)
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
  sendWindowState(mainWindow)
  return true
}

/** 隐藏主窗口（迷你播放条互斥 / 退居托盘用）。窗口仍存活，仅不可见。 */
export function hideMainWindow(): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false
  if (!mainWindow.isVisible()) return true
  hideWindow(mainWindow)
  return true
}

export function createMainWindow(serverPort: number, serverToken = ''): BrowserWindow {
  mainServerPort = serverPort
  mainServerToken = serverToken
  htmlFullscreenActive = false
  windowFullscreenActive = false

  const initialBounds = releasedBounds ?? getWindowedBounds(null)
  // macOS 用原生 hiddenInset + 内嵌交通灯；其余平台没有该 API，改用完全无边框窗口，
  // 顶栏自绘的最小化/最大化/关闭按钮见 WindowChrome。
  const platformChrome: Electron.BrowserWindowConstructorOptions =
    process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 14 } }
      : { frame: false }
  const win = new BrowserWindow({
    ...initialBounds,
    minWidth: MIN_WINDOWED_WIDTH,
    minHeight: MIN_WINDOWED_HEIGHT,
    show: false,
    ...platformChrome,
    fullscreen: false,
    backgroundColor: '#0a101c',
    hasShadow: true,
    autoHideMenuBar: true,
    title: APP_NAME,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true,
      additionalArguments: [
        ...serverPortArgs(serverPort),
        `--simplemusic-server-token=${serverToken}`
      ]
    }
  })

  mainWindow = win

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url)
    return { action: 'deny' }
  })

  // 渲染层不应导航离开应用入口；一旦离开，外部页面就继承了 preload 暴露的 desktop 桥。
  // 站内导航（hash 路由、dev 下的整页重载）放行，其余交给系统浏览器。
  win.webContents.on('will-navigate', (event, url) => {
    if (isInAppUrl(url)) return
    event.preventDefault()
    openExternalSafely(url)
  })

  win.webContents.once('did-finish-load', () => sendWindowState(win))
  win.once('ready-to-show', () => {
    if (mainWindow !== win || win.isDestroyed()) return
    win.show()
    sendWindowState(win)
  })

  const pushState = () => sendWindowState(win)
  win.on('maximize', pushState)
  win.on('unmaximize', pushState)
  win.on('minimize', pushState)
  win.on('restore', pushState)
  win.on('show', pushState)
  win.on('hide', pushState)
  win.on('focus', pushState)
  win.on('blur', pushState)
  win.on('move', () => scheduleWindowStateSend(win))
  win.on('resize', () => scheduleWindowStateSend(win))
  win.on('enter-full-screen', () => {
    windowFullscreenActive = true
    sendWindowState(win)
  })
  win.on('leave-full-screen', () => {
    windowFullscreenActive = false
    setTimeout(() => { if (mainWindow === win && !win.isDestroyed()) applyWindowedBounds(win) }, 50)
  })
  win.on('enter-html-full-screen', () => {
    htmlFullscreenActive = true
    sendWindowState(win)
  })
  win.on('leave-html-full-screen', () => {
    htmlFullscreenActive = false
    setTimeout(() => { if (mainWindow === win && !win.isDestroyed()) applyWindowedBounds(win) }, 50)
  })
  win.on('closed', () => {
    if (mainWindow !== win) return
    if (stateTimer) {
      clearTimeout(stateTimer)
      stateTimer = null
    }
    mainWindow = null
  })

  win.loadURL(resolveRendererUrl('index.html'))
  return win
}
