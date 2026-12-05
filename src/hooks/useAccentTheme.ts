import { useEffect } from 'react'
import { useSettingsStore } from '../stores/settings'
import { useAmbientStore } from '../stores/ambient'
import { ACCENT_PRESETS, accentTokensFor } from '../lib/theme-tone'
import { useLightTheme } from './useLightTheme'
import type { TextTint } from '../types/domain'

/** 主题色写进根节点的变量；mono 时全部移除，回到 tokens.css 的黑白单色。 */
const ACCENT_VARS = ['--sm-accent', '--sm-accent-hover', '--sm-accent-pressed', '--sm-accent-warm', '--sm-text-on-accent', '--sm-switch-track-on', '--sm-tint', '--sm-tint-strength', '--sm-ink-tint', '--sm-ink-tint-k', '--title-1', '--title-2', '--title-3', '--title-ink-k'] as const
/** 玻璃面板、弹窗混入主题色的比例：浅色底更显色，比例更低。 */
const TINT_STRENGTH = { dark: '9%', light: '6%' }
/** 文字染色强度：tokens.css 里各级文字的混色比例再乘这个系数。 */
export const TEXT_TINT_K: Record<TextTint, number> = { off: 0, soft: 1, strong: 2 }
/** 大标题渐变两端各偏一点色相，主题色本色放在中段（短标题主要露出中段）。 */
const TITLE_SHIFT = { first: -18, third: 20 }

/** 按设置与当前主题（以及跟随封面时的封面主色）同步主题色。 */
export function useAccentTheme(): void {
  const mode = useSettingsStore((s) => s.accentMode)
  const custom = useSettingsStore((s) => s.accentCustom)
  const textTint = useSettingsStore((s) => s.textTint)
  const coverColor = useAmbientStore((s) => (mode === 'cover' ? s.palette[0] : null))
  const light = useLightTheme()

  useEffect(() => {
    const root = document.documentElement
    const source = mode === 'cover' ? coverColor
      : mode === 'custom' ? custom
        : ACCENT_PRESETS.find(item => item.id === mode)?.color ?? null
    const tokens = mode === 'mono' || !source ? null : accentTokensFor(source, light)
    if (!tokens) {
      for (const name of ACCENT_VARS) root.style.removeProperty(name)
      root.removeAttribute('data-accent')
      root.removeAttribute('data-text-tint')
      return
    }
    root.style.setProperty('--sm-accent', tokens.accent)
    root.style.setProperty('--sm-accent-hover', tokens.hover)
    root.style.setProperty('--sm-accent-pressed', tokens.pressed)
    root.style.setProperty('--sm-accent-warm', `color-mix(in srgb, ${tokens.accent} 72%, transparent)`)
    root.style.setProperty('--sm-text-on-accent', tokens.onAccent)
    root.style.setProperty('--sm-switch-track-on', tokens.accent)
    root.style.setProperty('--sm-tint', tokens.accent)
    root.style.setProperty('--sm-tint-strength', light ? TINT_STRENGTH.light : TINT_STRENGTH.dark)
    root.setAttribute('data-accent', mode)
    const k = TEXT_TINT_K[textTint] ?? TEXT_TINT_K.soft
    root.style.setProperty('--sm-ink-tint', tokens.accent)
    root.style.setProperty('--sm-ink-tint-k', String(k))
    if (k > 0) root.setAttribute('data-text-tint', textTint)
    else root.removeAttribute('data-text-tint')
    // 固定主题色时大标题跟主题色；跟随封面时仍用封面氛围色（与主题色同源）
    if (mode !== 'cover') {
      root.style.setProperty('--title-1', `oklch(from ${tokens.accent} l c calc(h + ${TITLE_SHIFT.first}))`)
      root.style.setProperty('--title-2', tokens.accent)
      root.style.setProperty('--title-3', `oklch(from ${tokens.accent} l c calc(h + ${TITLE_SHIFT.third}))`)
      root.style.setProperty('--title-ink-k', '0.25')
    } else {
      for (const name of ['--title-1', '--title-2', '--title-3', '--title-ink-k']) root.style.removeProperty(name)
    }
  }, [mode, custom, coverColor, light, textTint])
}
