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
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      setThumbarButtons: vi.fn(() => true)
    })
    const control = vi.fn()
    const state = {
      title: '', artist: '', volume: 1, desktopLyrics: false, hasTrack: true, canSkip: true,
      playing: true, position: 20, positionAt: Date.now(), duration: 100, rate: 2
    }
    const update = attachTaskbar(win as unknown as Electron.BrowserWindow, state, control)
    vi.advanceTimersByTime(1000)
    expect(win.setProgressBar).toHaveBeenLastCalledWith(0.22, { mode: 'normal' })
    const [buttons] = win.setThumbarButtons.mock.calls[0] as unknown as [Electron.ThumbarButton[]]
    buttons.forEach(button => button.click())
    expect(control.mock.calls).toEqual([['prev'], ['seek', 12], ['play-pause'], ['seek', 32], ['next']])
    update({ ...state, playing: false })
    expect(win.setProgressBar).toHaveBeenLastCalledWith(0.2, { mode: 'paused' })
    update({ ...state, hasTrack: false })
    expect(win.setProgressBar).toHaveBeenLastCalledWith(-1)
    update(state)
    win.emit('closed')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
