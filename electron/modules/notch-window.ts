import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { resolveRendererUrl } from './window-manager'
import { hardenOverlayWindow } from './overlay-manager'
import { preventLyricsActivation } from './macos-lyrics-window'
import { readMacNotch } from './macos-notch'
import { NOTCH_PANEL, notchWindowSize } from '../../src/lib/notch-layout'
import type { IpcMainInvokeEvent } from 'electron'
import type { HotBounds, NotchLayout, NotchLyricsPayload, TrayPlaybackState } from '../../src/types/ipc'

/** 光标轮询间隔：窗口平时整窗穿透，只能由主进程判断是否进入刘海热区。 */
const HOVER_POLL_MS = 50

let win: BrowserWindow | null = null
let state: TrayPlaybackState | null = null
let lyrics: NotchLyricsPayload | null = null
let layout: NotchLayout | null = null
let hitBounds: HotBounds | null = null
let hovered = false
let hoverTimer: ReturnType<typeof setInterval> | undefined
let displayListening = false

function computeLayout(): { layout: NotchLayout; bounds: Electron.Rectangle } {
  const display = screen.getPrimaryDisplay()
  const notch = readMacNotch()
  const next: NotchLayout = notch
    ? { mode: 'notch', notchWidth: notch.width, notchHeight: notch.height }
    // 无刘海：在工作区顶部正中显示浮岛；高度参数只用于浮岛收起态。
    : { mode: 'island', notchWidth: NOTCH_PANEL.islandWidth, notchHeight: NOTCH_PANEL.islandHeight }
  const size = notchWindowSize(next)
  // 刘海模式贴屏幕物理顶边（盖住菜单栏），浮岛放在菜单栏/顶部任务栏之下。
  const top = notch ? display.bounds.y : display.workArea.y
  const centerX = display.bounds.x + display.bounds.width / 2
  return {
    layout: next,
    bounds: { x: Math.round(centerX - size.width / 2), y: top, width: size.width, height: size.height }
  }
}

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

function setHovered(next: boolean): void {
  if (!win || win.isDestroyed() || hovered === next) return
  hovered = next
  win.setIgnoreMouseEvents(!next)
  send('overlay:notch-hover', next)
}

function pollHover(): void {
  if (!win || win.isDestroyed() || !hitBounds) {
    setHovered(false)
    return
  }
  const b = win.getBounds()
  const p = screen.getCursorScreenPoint()
  setHovered(p.x >= b.x + hitBounds.left && p.x <= b.x + hitBounds.right
    && p.y >= b.y + hitBounds.top && p.y <= b.y + hitBounds.bottom)
}

function relayout(): void {
  if (!win || win.isDestroyed()) return
  const next = computeLayout()
  layout = next.layout
  win.setBounds(next.bounds, false)
  send('overlay:notch-layout', layout)
}

function onDisplayChanged(): void {
  relayout()
}

function listenDisplays(on: boolean): void {
  if (on === displayListening) return
  displayListening = on
  const method = on ? 'on' : 'off'
  screen[method]('display-added', onDisplayChanged)
  screen[method]('display-removed', onDisplayChanged)
  screen[method]('display-metrics-changed', onDisplayChanged)
}

function createWindow(): BrowserWindow {
  const initial = computeLayout()
  layout = initial.layout
  const next = new BrowserWindow({
    ...initial.bounds,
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
    focusable: false,
    skipTaskbar: true,
    // macOS 默认会把窗口挤到菜单栏下方；无框窗口开启后按给定位置摆放，才能贴住屏幕顶边的刘海。
    enableLargerThanScreen: true,
    title: 'Simple Music Notch',
    // 不激活应用的面板，点击刘海控件不会把主窗口带到前台。
    ...(process.platform === 'darwin' ? { type: 'panel' as const, acceptFirstMouse: true } : {}),
    ...(process.platform === 'win32' ? { thickFrame: false } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/overlay.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true
    }
  })
  preventLyricsActivation(next)
  hardenOverlayWindow(next)
  next.setIgnoreMouseEvents(true)
  try {
    // 高于菜单栏才能盖住刘海两侧。
    next.setAlwaysOnTop(true, 'screen-saver')
    if (process.platform !== 'darwin') next.setVisibleOnAllWorkspaces(true)
  } catch (e) {
    console.warn('Notch topmost setup skipped:', (e as Error).message)
  }
  next.once('ready-to-show', () => {
    if (win !== next || next.isDestroyed()) return
    next.showInactive()
  })
  next.webContents.on('did-finish-load', () => {
    if (win !== next || next.isDestroyed()) return
    send('overlay:notch-layout', layout)
    if (state) send('overlay:notch-state', state)
    if (lyrics) send('overlay:notch-lyrics', lyrics)
  })
  next.on('closed', () => {
    if (win !== next) return
    cleanup()
  })
  next.loadURL(resolveRendererUrl('overlays/notch/notch.html')).catch((e) =>
    console.warn('Notch load failed:', (e as Error).message)
  )
  hoverTimer = setInterval(pollHover, HOVER_POLL_MS)
  hoverTimer.unref()
  listenDisplays(true)
  return next
}

function cleanup(): void {
  if (hoverTimer !== undefined) clearInterval(hoverTimer)
  hoverTimer = undefined
  listenDisplays(false)
  win = null
  hitBounds = null
  hovered = false
}

export function destroyNotch(): void {
  const target = win
  cleanup()
  if (target && !target.isDestroyed()) target.destroy()
}

/** 托盘状态推送时一并同步：开关开启即显示刘海（游戏模式同样显示）。 */
export function syncNotch(next: TrayPlaybackState): void {
  state = next
  if (!next.notch) {
    destroyNotch()
    return
  }
  if (!win || win.isDestroyed()) win = createWindow()
  else send('overlay:notch-state', state)
}

/** 频谱只在窗口存在时转发，渲染层收不到时自行模拟律动。 */
export function pushNotchSpectrum(bars: unknown): void {
  if (!win || win.isDestroyed() || !Array.isArray(bars)) return
  const clean = bars.slice(0, 8).map((v) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0
  })
  send('overlay:notch-spectrum', clean)
}

/** 歌词快照缓存一份，窗口重载后重放；只做形状校验，文本截断防止异常大包。 */
export function pushNotchLyrics(payload: unknown): void {
  const p = payload as Partial<NotchLyricsPayload> | null
  if (!p || typeof p !== 'object' || typeof p.line !== 'string' || !p.clock || typeof p.clock !== 'object') return
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  lyrics = {
    trackKey: typeof p.trackKey === 'string' ? p.trackKey.slice(0, 200) : null,
    lineIndex: num(p.lineIndex),
    line: p.line.slice(0, 500),
    nextLine: typeof p.nextLine === 'string' ? p.nextLine.slice(0, 500) : '',
    lineDurationMs: Math.max(0, num(p.lineDurationMs)),
    wordLine: p.wordLine && Array.isArray(p.wordLine.words) && p.wordLine.words.length <= 300 ? p.wordLine : undefined,
    clock: { elapsedMs: num(p.clock.elapsedMs), playing: !!p.clock.playing, rate: num(p.clock.rate) || 1 },
  }
  send('overlay:notch-lyrics', lyrics)
}

export function setNotchHitBounds(bounds: Partial<HotBounds> | null): void {
  if (!win || win.isDestroyed()) return
  if (!bounds) {
    hitBounds = null
    return
  }
  const { width, height } = win.getBounds()
  const clamp = (v: unknown, max: number) => Math.max(0, Math.min(max, Number(v) || 0))
  const left = clamp(bounds.left, width)
  const top = clamp(bounds.top, height)
  const right = clamp(bounds.right, width)
  const bottom = clamp(bounds.bottom, height)
  hitBounds = right > left && bottom > top ? { left, top, right, bottom } : null
  pollHover()
}

/** 只接受刘海窗口自身主框架发来的请求。 */
export function isNotchSender(event: IpcMainInvokeEvent): boolean {
  return !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
}
