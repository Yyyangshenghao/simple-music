import { useEffect } from 'react'
import { useSettingsStore } from '../stores/settings'
import { useAmbientStore } from '../stores/ambient'
import { accentSourceColor, applyAccentTheme, TEXT_TINT_K } from '../lib/accent-theme'
import { useLightTheme } from './useLightTheme'

export { TEXT_TINT_K }

/** 按设置与当前主题（以及跟随封面时的封面主色）同步主题色。 */
export function useAccentTheme(): void {
  const mode = useSettingsStore((s) => s.accentMode)
  const custom = useSettingsStore((s) => s.accentCustom)
  const textTint = useSettingsStore((s) => s.textTint)
  const coverColor = useAmbientStore((s) => (mode === 'cover' ? s.palette[0] : null))
  const light = useLightTheme()

  useEffect(() => {
    applyAccentTheme(document.documentElement, {
      source: accentSourceColor(mode, custom, coverColor),
      k: TEXT_TINT_K[textTint] ?? TEXT_TINT_K.soft,
      light,
      // 固定主题色时大标题跟主题色；跟随封面时仍用封面氛围色（与主题色同源）
      titles: mode !== 'cover',
      mode,
    })
  }, [mode, custom, coverColor, light, textTint])
}
