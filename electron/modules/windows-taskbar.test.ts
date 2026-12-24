import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { attachTaskbar } from './windows-taskbar'

vi.mock('electron', () => ({
  nativeTheme: { on: vi.fn(), off: vi.fn(), shouldUseDarkColors: true },
  nativeImage: { createFromBitmap: vi.fn() }
}))

it('同步 Windows 任务栏进度、按钮和窗口生命周期', () => {
  vi.useFakeTimers()
  try {
    const win = Object.assign(new EventEmitter(), {
      isVisible: () => true,
      hookWindowMessage: vi.fn(),
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      setThumbarButtons: vi.fn((buttons: Electron.ThumbarButton[]) =>
        buttons.every(button => button.flags?.every(flag => flag === 'disabled')))
    })
    const control = vi.fn()
    const state = {
      title: '', artist: '', volume: 1, desktopLyrics: false, hasTrack: true, canSkip: true,
      playing: true, position: 20, positionAt: Date.now(), duration: 100, rate: 2
    }
    const update = attachTaskbar(win as unknown as Electron.BrowserWindow, state, control, 1234)
    expect(win.setThumbarButtons).not.toHaveBeenCalled()
    win.hookWindowMessage.mock.calls[0][1]()
    vi.advanceTimersByTime(1000)
    expect(win.setProgressBar).toHaveBeenLastCalledWith(0.22, { mode: 'normal' })
    const [buttons] = win.setThumbarButtons.mock.calls[0]
    expect(buttons.map(button => button.flags)).toEqual([[], [], [], [], []])
    buttons.forEach(button => button.click())
    expect(control.mock.calls).toEqual([['prev'], ['seek', 12], ['play-pause'], ['seek', 32], ['next']])
    update({ ...state, playing: false })
    expect(win.setProgressBar).toHaveBeenLastCalledWith(0.2, { mode: 'paused' })
    update({ ...state, hasTrack: false })
    expect(win.setProgressBar).toHaveBeenLastCalledWith(-1)
    expect(win.setThumbarButtons.mock.calls.at(-1)?.[0].every(b => b.flags?.includes('disabled'))).toBe(true)
    update(state)
    win.emit('closed')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('窗口恢复时重新注册按钮，失败后重试并在关闭时取消定时器', () => {
  vi.useFakeTimers()
  try {
    const win = Object.assign(new EventEmitter(), {
      isVisible: () => true, isDestroyed: () => false, setProgressBar: vi.fn(),
      setThumbarButtons: vi.fn(() => true).mockReturnValueOnce(false)
    })
    attachTaskbar(win as unknown as Electron.BrowserWindow, {
      title: '', artist: '', volume: 1, desktopLyrics: false, hasTrack: true, canSkip: true, playing: false
    }, vi.fn(), 0)
    vi.advanceTimersByTime(500)
    expect(win.setThumbarButtons).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(150)
    expect(win.setThumbarButtons).toHaveBeenCalledTimes(2)
    win.emit('hide')
    win.emit('show')
    vi.advanceTimersByTime(500)
    expect(win.setThumbarButtons).toHaveBeenCalledTimes(3)
    win.emit('hide')
    win.emit('show')
    win.emit('closed')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
