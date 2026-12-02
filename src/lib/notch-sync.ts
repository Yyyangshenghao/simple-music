import { usePlayerStore } from '../stores/player'
import { useSettingsStore } from '../stores/settings'
import { useGameModeStore } from '../stores/game-mode'
import { logBandsFrom } from './audio-energy'

/** 刘海频谱条数与推送间隔（约 20fps，刘海侧再做 CSS 补间）。 */
export const NOTCH_SPECTRUM_BARS = 5
const PUSH_MS = 50
const RAW_BANDS = 20

/** 把频谱压成若干段 0–1 能量；全零（无分析器或 Apple Music）时返回 null，由刘海自行模拟律动。 */
export function notchBarsFrom(data: Uint8Array | number[]): number[] | null {
  const bands = logBandsFrom(data, RAW_BANDS)
  const per = RAW_BANDS / NOTCH_SPECTRUM_BARS
  const bars: number[] = []
  let total = 0
  for (let i = 0; i < NOTCH_SPECTRUM_BARS; i++) {
    let sum = 0
    for (let j = 0; j < per; j++) sum += bands[i * per + j]
    // 高频天然偏弱，按段位逐级补偿，避免右侧几条一直贴底。
    const value = Math.min(1, (sum / per) * (1 + i * 0.35) * 1.4)
    bars.push(Math.round(value * 100) / 100)
    total += value
  }
  return total > 0 ? bars : null
}

let stopNotchSync: (() => void) | undefined

/** 只在刘海开启、正在播放且不在游戏模式时推送频谱。 */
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
    const active = useSettingsStore.getState().notchEnabled
      && usePlayerStore.getState().status === 'playing'
      && !useGameModeStore.getState().enabled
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
    if (state.notchEnabled !== previous.notchEnabled) update()
  })
  const stopGame = useGameModeStore.subscribe(update)
  stopNotchSync = () => {
    stopPlayer()
    stopSettings()
    stopGame()
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
    stopNotchSync = undefined
  }
  return stopNotchSync
}
