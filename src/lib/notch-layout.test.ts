import { describe, expect, it } from 'vitest'
import { NOTCH_PANEL, notchExpandedWidth, notchWindowSize } from './notch-layout'

describe('notch layout', () => {
  it('窗口按最大形态定尺寸：容得下两侧歌词翅膀与带歌词的展开面板', () => {
    const layout = { mode: 'notch' as const, notchWidth: 185, notchHeight: 32 }
    expect(notchWindowSize(layout)).toEqual({
      width: 185 + NOTCH_PANEL.lyricWing * 2 + NOTCH_PANEL.margin * 2,
      height: 32 + NOTCH_PANEL.expandedBody + NOTCH_PANEL.lyricsBlock + NOTCH_PANEL.margin,
    })
  })

  it('刘海特别宽时展开面板随之加宽', () => {
    expect(notchExpandedWidth({ mode: 'notch', notchWidth: 360, notchHeight: 38 })).toBeGreaterThan(360 + NOTCH_PANEL.wing * 2)
  })
})
