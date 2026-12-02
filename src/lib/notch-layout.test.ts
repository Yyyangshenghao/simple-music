import { describe, expect, it } from 'vitest'
import { clampNotchLyricWidth, DEFAULT_NOTCH_APPEARANCE, NOTCH_PANEL, notchExpandedWidth, notchWindowSize, notchWings } from './notch-layout'

describe('notch layout', () => {
  it('窗口按最大形态定尺寸：两侧都容得下最宽歌词翼，并含带歌词的展开面板', () => {
    const layout = { mode: 'notch' as const, notchWidth: 185, notchHeight: 32 }
    const widest = NOTCH_PANEL.wing + NOTCH_PANEL.lyricWidthMax + NOTCH_PANEL.spectrumSlot
    expect(notchWindowSize(layout)).toEqual({
      width: 185 + widest * 2 + NOTCH_PANEL.margin * 2,
      height: 32 + NOTCH_PANEL.expandedBody + NOTCH_PANEL.lyricsBlock + NOTCH_PANEL.margin,
    })
  })

  it('刘海特别宽时展开面板随之加宽', () => {
    expect(notchExpandedWidth({ mode: 'notch', notchWidth: 360, notchHeight: 38 })).toBeGreaterThan(360 + NOTCH_PANEL.wing * 2)
  })
})

describe('notchWings', () => {
  const base = { ...DEFAULT_NOTCH_APPEARANCE, lyricWidth: 120 }

  it('歌词在右：右翼 = 歌词区 + 频谱；左翼只放封面', () => {
    expect(notchWings({ ...base, lyrics: 'right' }, true)).toEqual({ left: NOTCH_PANEL.wing, right: 120 + NOTCH_PANEL.spectrumSlot })
  })

  it('歌词在左：左翼加宽，右翼只剩频谱', () => {
    expect(notchWings({ ...base, lyrics: 'left' }, true)).toEqual({ left: NOTCH_PANEL.wing + 120, right: NOTCH_PANEL.spectrumSlot })
  })

  it('不显示歌词或当前无歌词时两翼收窄；关闭频谱时右翼只留收口', () => {
    expect(notchWings({ ...base, lyrics: 'off' }, true)).toEqual({ left: NOTCH_PANEL.wing, right: NOTCH_PANEL.spectrumSlot })
    expect(notchWings({ ...base, lyrics: 'right' }, false).right).toBe(NOTCH_PANEL.spectrumSlot)
    expect(notchWings({ ...base, lyrics: 'off', spectrum: false }, true).right).toBe(NOTCH_PANEL.wingEnd)
  })

  it('歌词宽度夹在可调范围内', () => {
    expect(clampNotchLyricWidth(10)).toBe(NOTCH_PANEL.lyricWidthMin)
    expect(clampNotchLyricWidth(9999)).toBe(NOTCH_PANEL.lyricWidthMax)
    expect(clampNotchLyricWidth('x')).toBe(DEFAULT_NOTCH_APPEARANCE.lyricWidth)
  })
})
