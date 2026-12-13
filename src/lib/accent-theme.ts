import { ACCENT_PRESETS, accentTokensFor, parseColor, type AccentMode } from './theme-tone'
import type { TextTint } from '../types/domain'

/** 主题色写进根节点的变量；mono 时全部移除，回到 tokens.css 的黑白单色。 */
const ACCENT_VARS = ['--sm-accent', '--sm-accent-hover', '--sm-accent-pressed', '--sm-accent-warm', '--sm-text-on-accent', '--sm-switch-track-on', '--sm-tint', '--sm-tint-strength', '--sm-ink-tint', '--sm-ink-tint-k', '--title-1', '--title-2', '--title-3', '--title-ink-k'] as const
const TITLE_VARS = ['--title-1', '--title-2', '--title-3', '--title-ink-k'] as const
/** 玻璃面板、弹窗混入主题色的比例：浅色底更显色，比例更低。 */
const TINT_STRENGTH = { dark: '9%', light: '6%' }
/** 文字染色强度：tokens.css 里各级文字的混色比例再乘这个系数。 */
export const TEXT_TINT_K: Record<TextTint, number> = { off: 0, soft: 1, strong: 2 }
/** 大标题渐变两端各偏一点色相，主题色本色放在中段（短标题主要露出中段）。 */
const TITLE_SHIFT = { first: -18, third: 20 }

/** 主题色的原始取色（统一成 #rrggbb）：mono 或跟随封面但还没有封面色时为 null。 */
export function accentSourceColor(mode: AccentMode, custom: string, coverColor: string | null | undefined): string | null {
  const source = mode === 'mono' ? null
    : mode === 'cover' ? coverColor
      : mode === 'custom' ? custom
        : ACCENT_PRESETS.find(item => item.id === mode)?.color
  const rgb = source ? parseColor(source) : null
  return rgb ? `#${rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}` : null
}

/** 悬浮窗（迷你播放条、灵动岛、托盘播放器）用的染色参数：source 为空串表示不染。 */
export function overlayInkTint(settings: { accentMode: AccentMode; accentCustom: string; textTint: TextTint }, coverColor: string | null | undefined): { inkTint: string; inkTintK: number } {
  const source = accentSourceColor(settings.accentMode, settings.accentCustom, coverColor)
  return source ? { inkTint: source, inkTintK: TEXT_TINT_K[settings.textTint] ?? TEXT_TINT_K.soft } : { inkTint: '', inkTintK: 0 }
}

export interface AccentThemeOptions {
  /** 主题色原始取色；null 回到黑白单色。 */
  source: string | null
  /** 文字染色系数（TEXT_TINT_K）。 */
  k: number
  light: boolean
  /** 固定主题色时大标题也跟主题色；跟随封面时大标题仍用封面氛围色。 */
  titles?: boolean
  /** 写进 data-accent 的值。 */
  mode?: string
}

/** 把主题色写到根节点：主窗口与各悬浮窗共用，悬浮窗引入 tokens.css 后文字、播放键随之染色。 */
export function applyAccentTheme(root: HTMLElement, { source, k, light, titles = false, mode = 'custom' }: AccentThemeOptions): void {
  const tokens = source ? accentTokensFor(source, light) : null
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
  root.style.setProperty('--sm-ink-tint', tokens.accent)
  root.style.setProperty('--sm-ink-tint-k', String(k))
  if (k > 0) root.setAttribute('data-text-tint', String(k))
  else root.removeAttribute('data-text-tint')
  if (titles) {
    root.style.setProperty('--title-1', `oklch(from ${tokens.accent} l c calc(h + ${TITLE_SHIFT.first}))`)
    root.style.setProperty('--title-2', tokens.accent)
    root.style.setProperty('--title-3', `oklch(from ${tokens.accent} l c calc(h + ${TITLE_SHIFT.third}))`)
    root.style.setProperty('--title-ink-k', '0.25')
  } else {
    for (const name of TITLE_VARS) root.style.removeProperty(name)
  }
}
