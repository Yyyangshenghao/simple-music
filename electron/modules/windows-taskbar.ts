import { createRequire } from 'node:module'
import { nativeImage, nativeTheme, type BrowserWindow, type ThumbarButton } from 'electron'
import type { TrayPlaybackState } from '../../src/types/ipc'

type Control = (action: string, value?: number) => void

// 以 BGRA 格式绘制透明图标，随 Windows 主题切换前景色。
function icon(shape: string, dark: boolean) {
  const pixels = Buffer.alloc(32 * 32 * 4)
  const color = dark ? 255 : 32
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const u = shape === 'prev' || shape === 'back' ? 31 - x : x
      const v = Math.abs(y - 15.5)
      const double = shape === 'prev' || shape === 'next'
      const inside = shape === 'pause'
        ? v < 11 && ((x >= 7 && x < 13) || (x >= 19 && x < 25))
        : double
          ? u >= 4 && u < 28 && v < 10 - ((u - 4) % 12) * 0.8
          : u >= 8 && u < 26 && v < (26 - u) * 0.62
      if (inside) {
        const offset = (y * 32 + x) * 4
        pixels.fill(color, offset, offset + 3)
        pixels[offset + 3] = 255
      }
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: 32, height: 32 })
}

function taskbarMessage(): number {
  try {
    const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi')
    const user = koffi.load('user32.dll')
    const register = user.func('__stdcall', 'RegisterWindowMessageW', 'uint', ['str16'])
    return Number(register('TaskbarButtonCreated'))
  } catch {
    return 0
  }
}

export function attachTaskbar(win: BrowserWindow, initial: TrayPlaybackState, control: Control, message = taskbarMessage()) {
  let ready = false
  let pending: ReturnType<typeof setTimeout> | undefined
  let retries = 0
  let state = initial
  let timer: ReturnType<typeof setInterval> | undefined
  let previous = ''
  const position = () => {
    const elapsed = state.playing && state.positionAt ? Math.max(0, Date.now() - state.positionAt) / 1000 : 0
    return (state.position ?? 0) + elapsed * (state.rate ?? 1)
  }
  const progress = () => {
    if (!ready || win.isDestroyed()) return
    const duration = state.duration ?? 0
    if (!state.hasTrack || duration <= 0) return win.setProgressBar(-1)
    const fraction = Math.min(1, position() / duration)
    win.setProgressBar(fraction, { mode: 'normal' })
    if (!state.playing) win.setProgressBar(fraction, { mode: 'paused' })
  }
  const seek = (seconds: number) => {
    control('seek', Math.max(0, Math.min(state.duration ?? 0, position() + seconds)))
  }
  const render = () => {
    if (!ready || win.isDestroyed()) return
    progress()
    const dark = nativeTheme.shouldUseDarkColors
    const skip = state.hasTrack && state.canSkip
    const canSeek = state.hasTrack && (state.duration ?? 0) > 0
    const key = [dark, skip, canSeek, state.hasTrack, state.playing].join('/')
    if (key === previous) return
    const button = (shape: string, tooltip: string, enabled: boolean, click: () => void): ThumbarButton =>
      ({ icon: icon(shape, dark), tooltip, flags: enabled ? [] : ['disabled'], click })
    if (win.setThumbarButtons([
      button('prev', '上一首', skip, () => control('prev')),
      button('back', '快退 10 秒', canSeek, () => seek(-10)),
      button(state.playing ? 'pause' : 'play', state.playing ? '暂停' : '播放', state.hasTrack, () => control('play-pause')),
      button('forward', '快进 10 秒', canSeek, () => seek(10)),
      button('next', '下一首', skip, () => control('next'))
    ])) {
      previous = key
      retries = 0
      clearTimeout(pending)
    } else {
      previous = ''
      clearTimeout(pending)
      if (retries < 5) pending = setTimeout(render, 150 * 2 ** retries++)
    }
  }
  const update = (next: TrayPlaybackState) => {
    state = next
    const running = state.hasTrack && state.playing && (state.duration ?? 0) > 0
    if (running && !timer) timer = setInterval(progress, 500)
    if (!running && timer) {
      clearInterval(timer)
      timer = undefined
    }
    render()
  }
  const reset = () => {
    ready = false
    previous = ''
    retries = 0
    clearTimeout(pending)
  }
  const activate = () => {
    if (win.isDestroyed() || !win.isVisible()) return
    ready = true
    render()
  }
  const shown = () => {
    if (ready) return
    clearTimeout(pending)
    // 某些桌面环境不发送任务栏通知，窗口显示后再尝试注册。
    pending = setTimeout(activate, message ? 2500 : 500)
  }
  if (message) win.hookWindowMessage(message, () => {
    reset()
    pending = setTimeout(activate, 0)
  })
  win.on('show', shown)
  win.on('hide', reset)
  if (win.isVisible()) shown()
  nativeTheme.on('updated', render)
  win.once('closed', () => {
    reset()
    clearInterval(timer)
    nativeTheme.off('updated', render)
  })
  update(initial)
  return update
}
