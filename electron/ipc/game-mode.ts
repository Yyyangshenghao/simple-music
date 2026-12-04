import { ipcMain } from 'electron'
import { getGameMode, setGameMode } from '../modules/game-mode'
import { showPlayerFromTray, trayControl, updateTrayPlayback } from '../modules/tray-manager'
import { hideTrayPlayer, isTrayPlayerSender } from '../modules/tray-player'
import { isNotchSender, pushNotchLyrics, pushNotchSpectrum, setNotchHitBounds } from '../modules/notch-window'
import type { GameModeState, HotBounds, TrayPlaybackState } from '../../src/types/ipc'

export function registerGameModeIpc(): void {
  ipcMain.handle('game-mode:get-state', () => getGameMode())
  ipcMain.handle('game-mode:set-state', (_event, value: GameModeState) =>
    setGameMode({ enabled: !!value?.enabled })
  )
  ipcMain.handle('tray:update-playback', (_event, value: TrayPlaybackState) => updateTrayPlayback(value))

  // 托盘小播放器内部通道：只认小播放器自身发来的请求。
  const denied = { ok: false, error: 'INVALID_TRAY_PLAYER_SENDER' }
  ipcMain.handle('overlay:tray-player-control', (event, arg: { action: string; value?: number }) =>
    isTrayPlayerSender(event)
      ? trayControl(String(arg?.action ?? ''), typeof arg?.value === 'number' && Number.isFinite(arg.value) ? arg.value : undefined)
      : denied
  )
  ipcMain.handle('overlay:tray-player-open-main', (event) => isTrayPlayerSender(event) ? showPlayerFromTray() : denied)
  ipcMain.handle('overlay:tray-player-hide', (event) => {
    if (!isTrayPlayerSender(event)) return denied
    hideTrayPlayer()
    return { ok: true }
  })

  // 刘海：频谱由播放运行时单向推送；其余通道只认刘海窗口自身。
  ipcMain.on('notch:spectrum', (_event, bars: unknown) => pushNotchSpectrum(bars))
  ipcMain.on('notch:lyrics', (_event, payload: unknown) => pushNotchLyrics(payload))
  const notchDenied = { ok: false, error: 'INVALID_NOTCH_SENDER' }
  ipcMain.handle('overlay:notch-control', (event, arg: { action: string; value?: number }) =>
    isNotchSender(event)
      ? trayControl(String(arg?.action ?? ''), typeof arg?.value === 'number' && Number.isFinite(arg.value) ? arg.value : undefined)
      : notchDenied
  )
  ipcMain.handle('overlay:notch-open-main', (event) => isNotchSender(event) ? showPlayerFromTray() : notchDenied)
  ipcMain.handle('overlay:notch-set-hit-bounds', (event, bounds: HotBounds | null) => {
    if (!isNotchSender(event)) return notchDenied
    setNotchHitBounds(bounds)
    return { ok: true }
  })
}
