import { usePlayerStore } from '../stores/player'
import { useSettingsStore } from '../stores/settings'
import { logBandsFrom } from './audio-energy'

import { NOTCH_SPECTRUM_BARS } from './notch-spectrum-bars'

export { NOTCH_SPECTRUM_BARS }
/** 推送间隔约 30fps；刘海侧逐帧插值，并按频段自适应增益。 */
const PUSH_MS = 33
const RAW_BANDS = 24

/** 把频谱压成若干段 0–1 能量；全零（无分析器或 Apple Music）时返回 null，由刘海自行模拟律动。 */
export function notchBarsFrom(data: Uint8Array | number[]): number[] | null {
  const bands = logBandsFrom(data, RAW_BANDS)
  const per = RAW_BANDS / NOTCH_SPECTRUM_BARS
  const bars: number[] = []
  let total = 0
  for (let i = 0; i < NOTCH_SPECTRUM_BARS; i++) {
    let sum = 0
    for (let j = 0; j < per; j++) sum += bands[i * per + j]
    // 只做轻微高频补偿；动态范围由刘海侧按频段自适应增益处理。
    const value = Math.min(1, (sum / per) * (1 + i * 0.12))
    bars.push(Math.round(value * 100) / 100)
    total += value
  }
  return total > 0 ? bars : null
}

let stopNotchSync: (() => void) | undefined

/** 只在刘海开启且正在播放时推送频谱（游戏模式同样推送）。 */
export function initNotchSync(): () => void {
  if (stopNotchSync) return stopNotchSync
  const desktop = window.desktop
  if (!desktop?.pushNotchSpectrum) return () => {}
  let timer: ReturnType<typeof setInterval> | undefined
  let silent = false
  const tick = () => {
    const bars = notchBarsFrom(usePlayerStore.getState()._frequencyData())
    if (!bars) {
      // 静默只推一次空数组，刘海据此切到模拟律动。
      if (!silent) desktop.pushNotchSpectrum([])
      silent = true
      return
    }
    silent = false
    desktop.pushNotchSpectrum(bars)
  }
  const update = () => {
    const settings = useSettingsStore.getState()
    // 关掉频谱条时不再采样推送。
    const active = settings.notchEnabled && settings.notchAppearance.spectrum
      && usePlayerStore.getState().status === 'playing'
    if (active && timer === undefined) {
      silent = false
      timer = setInterval(tick, PUSH_MS)
    } else if (!active && timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }
  update()
  const stopPlayer = usePlayerStore.subscribe((state, previous) => {
    if (state.status !== previous.status) update()
  })
  const stopSettings = useSettingsStore.subscribe((state, previous) => {
    if (state.notchEnabled !== previous.notchEnabled || state.notchAppearance !== previous.notchAppearance) update()
  })
  stopNotchSync = () => {
    stopPlayer()
    stopSettings()
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
    stopNotchSync = undefined
  }
  return stopNotchSync
}
