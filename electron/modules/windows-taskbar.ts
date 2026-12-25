import { createRequire } from 'node:module'
import { nativeImage, nativeTheme, screen, type BrowserWindow, type NativeImage, type ThumbarButton } from 'electron'
import type { TrayPlaybackState } from '../../src/types/ipc'
import { drawTaskbarIcon, type TaskbarIcon } from './windows-taskbar-icons'

type Control = (action: string, value?: number) => void

const APP_NAME = 'Simple Music'
/** 系统按百分比整数绘制进度，更密的刷新不会产生任何画面变化。 */
const PROGRESS_STEPS = 100
const MIN_PROGRESS_DELAY_MS = 50

/** 缩略图按钮在 100% 缩放下为 16px，按任务栏所在主屏的缩放取实际像素。 */
function iconSize(): number {
  return Math.max(16, Math.min(64, Math.round(16 * screen.getPrimaryDisplay().scaleFactor)))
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
  let timer: ReturnType<typeof setTimeout> | undefined
  let previous = ''
  let previousProgress = ''
  let previousTitle = ''
  let iconKey = ''
  const icons = new Map<TaskbarIcon, NativeImage>()
  const icon = (name: TaskbarIcon, size: number, dark: boolean) => {
    let image = icons.get(name)
    if (!image) {
      image = nativeImage.createFromBitmap(drawTaskbarIcon(name, size, dark), { width: size, height: size })
      icons.set(name, image)
    }
    return image
  }
  const position = () => {
    const elapsed = state.playing && state.positionAt ? Math.max(0, Date.now() - state.positionAt) / 1000 : 0
    return (state.position ?? 0) + elapsed * (state.rate ?? 1)
  }
  /** 只在百分比或状态变化时调用系统接口；播放中睡到下一个百分点，窗口隐藏时完全不计时。 */
  const progress = () => {
    clearTimeout(timer)
    timer = undefined
    if (!ready || win.isDestroyed()) return
    const duration = state.duration ?? 0
    const active = state.hasTrack && duration > 0
    const current = position()
    const step = active ? Math.min(PROGRESS_STEPS, Math.floor(current / duration * PROGRESS_STEPS)) : -1
    const key = `${step}/${state.playing}`
    if (key !== previousProgress) {
      previousProgress = key
      // 加半格，避免系统侧截断小数时少一个百分点。
      const value = Math.min(1, (step + 0.5) / PROGRESS_STEPS)
      if (!active) win.setProgressBar(-1)
      else {
        win.setProgressBar(value, { mode: 'normal' })
        if (!state.playing) win.setProgressBar(value, { mode: 'paused' })
      }
    }
    if (active && state.playing && step < PROGRESS_STEPS) {
      const next = (step + 1) / PROGRESS_STEPS * duration
      timer = setTimeout(progress, Math.max(MIN_PROGRESS_DELAY_MS, Math.ceil((next - current) / (state.rate ?? 1) * 1000)))
    }
  }
  /** 窗口标题显示在缩略图顶部和 Alt+Tab 中。 */
  const title = () => {
    if (win.isDestroyed()) return
    const next = (state.hasTrack && [state.title, state.artist].filter(Boolean).join(' - ')) || APP_NAME
    if (next === previousTitle) return
    previousTitle = next
    win.setTitle(next)
  }
  const seek = (seconds: number) => {
    control('seek', Math.max(0, Math.min(state.duration ?? 0, position() + seconds)))
  }
  const render = () => {
    if (!ready || win.isDestroyed()) return
    progress()
    // 任务栏跟随系统主题，与应用主题可以不同。
    const dark = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI
    const size = iconSize()
    const skip = state.hasTrack && state.canSkip
    const canSeek = state.hasTrack && (state.duration ?? 0) > 0
    const key = [dark, size, skip, canSeek, state.hasTrack, state.playing].join('/')
    if (key === previous) return
    if (iconKey !== `${dark}/${size}`) {
      iconKey = `${dark}/${size}`
      icons.clear()
    }
    const button = (name: TaskbarIcon, tooltip: string, enabled: boolean, click: () => void): ThumbarButton =>
      ({ icon: icon(name, size, dark), tooltip, flags: enabled ? [] : ['disabled'], click })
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
    title()
    render()
  }
  const reset = () => {
    ready = false
    previous = ''
    previousProgress = ''
    retries = 0
    clearTimeout(pending)
    clearTimeout(timer)
    timer = undefined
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
  screen.on('display-metrics-changed', render)
  // 页面加载或刷新会用自带标题覆盖歌名。
  win.on('page-title-updated', event => event.preventDefault())
  win.once('closed', () => {
    reset()
    nativeTheme.off('updated', render)
    screen.off('display-metrics-changed', render)
  })
  update(initial)
  return update
}
