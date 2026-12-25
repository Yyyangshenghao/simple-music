import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ windows: [] as any[], failLoad: false }))
vi.mock('electron', () => ({
  BrowserWindow: vi.fn(function () {
    let visible = false
    let destroyed = false
    const win: any = Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), { send: vi.fn() }),
      isVisible: () => visible, isDestroyed: () => destroyed, isFocused: () => true,
      show: vi.fn(() => { visible = true }), hide: vi.fn(() => { visible = false }), focus: vi.fn(),
      destroy: vi.fn(() => { destroyed = true; win.emit('closed') }),
      setBounds: vi.fn(), setAlwaysOnTop: vi.fn(), setVisibleOnAllWorkspaces: vi.fn(), loadURL: vi.fn(async () => { if (h.failLoad) throw new Error('load failed') })
    })
    h.windows.push(win)
    return win
  }),
  screen: {
    getCursorScreenPoint: () => ({ x: 900, y: 900 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })
  }
}))
vi.mock('./window-manager', () => ({ resolveRendererUrl: () => 'app://tray' }))
vi.mock('./overlay-manager', () => ({ hardenOverlayWindow: vi.fn() }))
import { destroyTrayPlayer, hideTrayPlayer, isTrayPlayerVisible, toggleTrayPlayer } from './tray-player'

const platform = process.platform
// 模块级时间戳跨用例保留，时钟必须一直向前。
let clock = Date.now()
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(clock += 3_600_000)
  Object.defineProperty(process, 'platform', { value: 'win32' })
  h.windows.length = 0
})
afterEach(() => {
  destroyTrayPlayer()
  Object.defineProperty(process, 'platform', { value: platform })
  vi.useRealTimers()
})

function open() {
  toggleTrayPlayer()
  const win = h.windows[0]
  win.emit('ready-to-show')
  return win
}

it('加载期间的重复右键不提前显示，就绪后只弹出一次', () => {
  toggleTrayPlayer()
  const win = h.windows[0]
  vi.advanceTimersByTime(120)
  toggleTrayPlayer()
  vi.advanceTimersByTime(600)
  toggleTrayPlayer()
  expect(win.show).not.toHaveBeenCalled()
  win.emit('ready-to-show')
  expect(h.windows).toHaveLength(1)
  expect(win.show).toHaveBeenCalledOnce()
})

it('右键收起后，同一次点击松开时的事件不重新弹出', () => {
  const win = open()
  vi.advanceTimersByTime(2000)
  win.emit('blur')
  toggleTrayPlayer()
  vi.advanceTimersByTime(400)
  toggleTrayPlayer()
  expect(win.show).toHaveBeenCalledOnce()
  expect(isTrayPlayerVisible()).toBe(false)
  vi.advanceTimersByTime(500)
  toggleTrayPlayer()
  expect(win.show).toHaveBeenCalledTimes(2)
})

it('先通知页面清空画面，再隐藏窗口，期间失焦不抢回焦点', () => {
  const win = open()
  vi.advanceTimersByTime(100)
  win.focus.mockClear()
  hideTrayPlayer()
  expect(win.webContents.send).toHaveBeenLastCalledWith('overlay:tray-player-shown', { placement: 'above', open: false })
  expect(win.hide).not.toHaveBeenCalled()
  win.emit('blur')
  hideTrayPlayer()
  vi.advanceTimersByTime(60)
  expect(win.hide).toHaveBeenCalledOnce()
  expect(win.focus).not.toHaveBeenCalled()
  vi.advanceTimersByTime(45_000)
  expect(win.destroy).toHaveBeenCalledOnce()
})

it('页面加载失败后销毁窗口，下次右键可以重新打开', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  h.failLoad = true
  toggleTrayPlayer()
  await vi.advanceTimersByTimeAsync(1000)
  h.failLoad = false
  expect(h.windows.at(-1).destroy).toHaveBeenCalledOnce()
  toggleTrayPlayer()
  h.windows.at(-1).emit('ready-to-show')
  expect(isTrayPlayerVisible()).toBe(true)
  warn.mockRestore()
})
