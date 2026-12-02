import type { NotchAppearance, NotchLayout } from '../types/ipc'

/** 刘海窗口的共享尺寸（DIP）。单独成文件，主进程与刘海入口都不引入 store。 */
export const NOTCH_PANEL = {
  /** 收起态刘海两侧各伸出的宽度：左封面、右频谱。 */
  wing: 38,
  /** 收起态歌词区宽度范围（设置可调）。 */
  lyricWidthMin: 80,
  lyricWidthMax: 280,
  /** 频谱区宽度（含间距）；关闭频谱时翅膀末端只留这点收口。 */
  spectrumSlot: 38,
  wingEnd: 12,
  /** 展开态最小宽度。 */
  expandedWidth: 420,
  /** 展开态刘海行下方的内容高度。 */
  expandedBody: 104,
  /** 展开态有歌词时额外的两行歌词高度。 */
  lyricsBlock: 44,
  /** 无刘海时浮岛收起态尺寸与离顶距离；有歌词时加宽。 */
  islandWidth: 150,
  /** 浮岛有歌词时 = 歌词区宽度 + 封面/频谱/内边距。 */
  islandChrome: 96,
  islandHeight: 34,
  islandTop: 8,
  /** 展开面板四周给阴影留的空间。 */
  margin: 24,
} as const

export const DEFAULT_NOTCH_APPEARANCE: NotchAppearance = { lyrics: 'right', lyricWidth: 140, spectrum: true }

export function clampNotchLyricWidth(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_NOTCH_APPEARANCE.lyricWidth
  return Math.round(Math.min(NOTCH_PANEL.lyricWidthMax, Math.max(NOTCH_PANEL.lyricWidthMin, n)))
}

/** 刘海模式收起态两翼宽度：左翼固定放封面，歌词按设置放左或右，右翼末端放频谱。 */
export function notchWings(appearance: NotchAppearance, hasLyric: boolean): { left: number; right: number } {
  const lyric = hasLyric && appearance.lyrics !== 'off' ? appearance.lyrics : null
  const width = clampNotchLyricWidth(appearance.lyricWidth)
  const tail = appearance.spectrum ? NOTCH_PANEL.spectrumSlot : NOTCH_PANEL.wingEnd
  return {
    left: NOTCH_PANEL.wing + (lyric === 'left' ? width : 0),
    right: (lyric === 'right' ? width : 0) + tail,
  }
}

export function notchExpandedWidth(layout: NotchLayout): number {
  return layout.mode === 'notch'
    ? Math.max(NOTCH_PANEL.expandedWidth, layout.notchWidth + NOTCH_PANEL.wing * 2 + 80)
    : NOTCH_PANEL.expandedWidth
}

/** 展开态整体高度：刘海模式含刘海行；浮岛模式为一个完整卡片。有歌词时多两行。 */
export function notchExpandedHeight(layout: NotchLayout, withLyrics = false): number {
  const body = NOTCH_PANEL.expandedBody + (withLyrics ? NOTCH_PANEL.lyricsBlock : 0)
  return layout.mode === 'notch' ? layout.notchHeight + body : body
}

/** 窗口尺寸按最大形态一次定死（含歌词翅膀与歌词行），收起/展开只在页面内变形，避免窗口跳动。 */
export function notchWindowSize(layout: NotchLayout): { width: number; height: number } {
  const top = layout.mode === 'island' ? NOTCH_PANEL.islandTop : 0
  // 窗口以刘海为中心，歌词可能在任一侧，按两侧都伸到最宽歌词翼算宽度。
  const widestWing = NOTCH_PANEL.wing + NOTCH_PANEL.lyricWidthMax + NOTCH_PANEL.spectrumSlot
  const compactWidth = layout.mode === 'notch'
    ? layout.notchWidth + widestWing * 2
    : NOTCH_PANEL.lyricWidthMax + NOTCH_PANEL.islandChrome
  return {
    width: Math.max(notchExpandedWidth(layout), compactWidth) + NOTCH_PANEL.margin * 2,
    height: top + notchExpandedHeight(layout, true) + NOTCH_PANEL.margin,
  }
}
