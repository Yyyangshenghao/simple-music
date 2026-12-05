import { describe, expect, it } from 'vitest'
import { accentSourceColor, overlayInkTint } from './accent-theme'

describe('accentSourceColor', () => {
  it('单色或跟随封面但没有封面色时不染', () => {
    expect(accentSourceColor('mono', '#6366f1', '#ff0000')).toBeNull()
    expect(accentSourceColor('cover', '#6366f1', null)).toBeNull()
  })

  it('预设、自定义与封面色统一成 #rrggbb', () => {
    expect(accentSourceColor('sky', '#6366f1', null)).toBe('#0ea5e9')
    expect(accentSourceColor('custom', '#ABCDEF', null)).toBe('#abcdef')
    expect(accentSourceColor('cover', '#6366f1', 'rgb(10, 20, 30)')).toBe('#0a141e')
  })
})

describe('overlayInkTint', () => {
  it('悬浮窗拿到主题色与染色系数', () => {
    expect(overlayInkTint({ accentMode: 'rose', accentCustom: '', textTint: 'strong' }, null)).toEqual({ inkTint: '#f43f5e', inkTintK: 2 })
    expect(overlayInkTint({ accentMode: 'rose', accentCustom: '', textTint: 'off' }, null)).toEqual({ inkTint: '#f43f5e', inkTintK: 0 })
  })

  it('单色时为空串，悬浮窗回到原配色', () => {
    expect(overlayInkTint({ accentMode: 'mono', accentCustom: '', textTint: 'soft' }, '#123456')).toEqual({ inkTint: '', inkTintK: 0 })
  })
})
