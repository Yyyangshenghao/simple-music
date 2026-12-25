import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { attachTaskbar } from './windows-taskbar'
import { drawTaskbarIcon, type TaskbarIcon } from './windows-taskbar-icons'

vi.mock('electron', () => ({
  nativeTheme: { on: vi.fn(), off: vi.fn(), shouldUseDarkColorsForSystemIntegratedUI: true },
  screen: { on: vi.fn(), off: vi.fn(), getPrimaryDisplay: () => ({ scaleFactor: 1.5 }) },
  nativeImage: { createFromBitmap: vi.fn() }
}))

it('同步 Windows 任务栏进度、按钮和窗口生命周期', () => {
  vi.useFakeTimers()
  try {
    const win = Object.assign(new EventEmitter(), {
      isVisible: () => true,
      hookWindowMessage: vi.fn(),
      isDestroyed: () => false,
      setProgressBar: vi.fn(), setTitle: vi.fn(),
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
    expect(win.setProgressBar).toHaveBeenLastCalledWith(0.225, { mode: 'normal' })
    const [buttons] = win.setThumbarButtons.mock.calls[0]
    expect(buttons.map(button => button.flags)).toEqual([[], [], [], [], []])
    buttons.forEach(button => button.click())
    expect(control.mock.calls).toEqual([['prev'], ['seek', 12], ['play-pause'], ['seek', 32], ['next']])
    update({ ...state, playing: false })
    expect(win.setProgressBar).toHaveBeenLastCalledWith(expect.closeTo(0.205), { mode: 'paused' })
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
      isVisible: () => true, isDestroyed: () => false, setProgressBar: vi.fn(), setTitle: vi.fn(),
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

function setup(overrides = {}) {
  const win = Object.assign(new EventEmitter(), {
    isVisible: () => true, isDestroyed: () => false, setProgressBar: vi.fn(), setTitle: vi.fn(), setThumbarButtons: vi.fn(() => true)
  })
  const state = {
    title: '晴天', artist: '周杰伦', volume: 1, desktopLyrics: false, hasTrack: true, canSkip: true,
    playing: true, position: 0, positionAt: Date.now(), duration: 200, rate: 1, ...overrides
  }
  const update = attachTaskbar(win as unknown as Electron.BrowserWindow, state, vi.fn(), 0)
  vi.advanceTimersByTime(500)
  return { win, state, update }
}

it('进度每个百分点只刷新一次，无关状态不触发系统调用，隐藏后停止计时', () => {
  vi.useFakeTimers()
  try {
    const { win, state, update } = setup()
    win.setProgressBar.mockClear()
    vi.advanceTimersByTime(20_000)
    expect(win.setProgressBar).toHaveBeenCalledTimes(10)
    const calls = win.setThumbarButtons.mock.calls.length
    update({ ...state, volume: 0.3 })
    expect(win.setProgressBar).toHaveBeenCalledTimes(10)
    expect(win.setThumbarButtons).toHaveBeenCalledTimes(calls)
    win.emit('hide')
    expect(vi.getTimerCount()).toBe(0)
    update({ ...state, volume: 0.4 })
    expect(vi.getTimerCount()).toBe(0)
    win.emit('show')
    vi.advanceTimersByTime(500)
    expect(win.setProgressBar).toHaveBeenCalledTimes(11)
    vi.advanceTimersByTime(300_000)
    expect(win.setProgressBar).toHaveBeenLastCalledWith(1, { mode: 'normal' })
    expect(vi.getTimerCount()).toBe(0)
    win.emit('closed')
  } finally {
    vi.useRealTimers()
  }
})

it('窗口标题显示当前歌曲，没有歌曲时恢复应用名，页面标题不能覆盖', () => {
  vi.useFakeTimers()
  try {
    const { win, state, update } = setup()
    expect(win.setTitle).toHaveBeenLastCalledWith('晴天 - 周杰伦')
    update({ ...state, playing: false })
    expect(win.setTitle).toHaveBeenCalledOnce()
    update({ ...state, hasTrack: false })
    expect(win.setTitle).toHaveBeenLastCalledWith('Simple Music')
    const event = { preventDefault: vi.fn() }
    win.emit('page-title-updated', event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    win.emit('closed')
  } finally {
    vi.useRealTimers()
  }
})

it('按钮图标四周不被裁切，边缘抗锯齿，前后方向互为镜像', () => {
  const alpha = (icon: TaskbarIcon, size: number) => {
    const pixels = drawTaskbarIcon(icon, size, true)
    return (x: number, y: number) => pixels[(y * size + x) * 4 + 3]
  }
  for (const size of [16, 20, 24, 28, 32]) {
    for (const icon of ['prev', 'back', 'play', 'pause', 'forward', 'next'] as const) {
      const at = alpha(icon, size)
      const values = Array.from({ length: size * size }, (_, i) => at(i % size, Math.floor(i / size)))
      expect(values.some(value => value === 255)).toBe(true)
      expect(values.some(value => value > 0 && value < 255)).toBe(true)
      for (let i = 0; i < size; i++) expect([at(0, i), at(size - 1, i), at(i, size - 1)]).toEqual([0, 0, 0])
    }
    const prev = alpha('prev', size)
    const next = alpha('next', size)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) expect(prev(x, y)).toBe(next(size - 1 - x, y))
  }
})
