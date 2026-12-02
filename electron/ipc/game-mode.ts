import { ipcMain } from 'electron'
import { getGameMode, setGameMode } from '../modules/game-mode'
import { showPlayerFromTray, trayControl, updateTrayPlayback } from '../modules/tray-manager'
import { hideTrayPlayer, isTrayPlayerSender } from '../modules/tray-player'
import type { GameModeState, TrayPlaybackState } from '../../src/types/ipc'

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
}
