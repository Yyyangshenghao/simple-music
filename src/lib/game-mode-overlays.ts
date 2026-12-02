import { useSettingsStore } from '../stores/settings'
import { useVisualStore } from '../stores/visual'

/**
 * 游戏模式下主窗口已释放，悬浮窗照常以完整外观运行。
 * 只有开着需要的悬浮窗时，才保留对应的后台生产（歌词、封面取色）。
 */
export function overlaysNeedLyrics(): boolean {
  const settings = useSettingsStore.getState()
  return useVisualStore.getState().fx.desktopLyrics || settings.miniPlayerEnabled || settings.notchEnabled
}

export function overlaysNeedAmbient(): boolean {
  const settings = useSettingsStore.getState()
  return settings.miniPlayerEnabled || settings.notchEnabled
}
