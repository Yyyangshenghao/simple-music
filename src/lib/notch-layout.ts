import type { NotchLayout } from '../types/ipc'

/** 刘海窗口的共享尺寸（DIP）。单独成文件，主进程与刘海入口都不引入 store。 */
export const NOTCH_PANEL = {
  /** 收起态刘海两侧各伸出的宽度：左封面、右频谱。 */
  wing: 38,
  /** 有歌词时右翅膀加宽，放当前句与频谱。 */
  lyricWing: 176,
  /** 展开态最小宽度。 */
  expandedWidth: 420,
  /** 展开态刘海行下方的内容高度。 */
  expandedBody: 104,
  /** 展开态有歌词时额外的两行歌词高度。 */
  lyricsBlock: 44,
  /** 无刘海时浮岛收起态尺寸与离顶距离；有歌词时加宽。 */
  islandWidth: 150,
  islandLyricWidth: 300,
  islandHeight: 34,
  islandTop: 8,
  /** 展开面板四周给阴影留的空间。 */
  margin: 24,
} as const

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
  // 刘海模式下歌词翅膀只在右侧，窗口仍以刘海为中心，按两侧都伸到歌词翅膀算宽度。
  const compactWidth = layout.mode === 'notch'
    ? layout.notchWidth + NOTCH_PANEL.lyricWing * 2
    : NOTCH_PANEL.islandLyricWidth
  return {
    width: Math.max(notchExpandedWidth(layout), compactWidth) + NOTCH_PANEL.margin * 2,
    height: top + notchExpandedHeight(layout, true) + NOTCH_PANEL.margin,
  }
}
