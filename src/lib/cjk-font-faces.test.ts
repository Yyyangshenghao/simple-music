import { describe, expect, it } from 'vitest'
import { CJK_UNICODE_RANGE, faceCandidates } from './cjk-font-faces'

describe('cjk font faces', () => {
  it('按字重分组，系统字面名优先，族名兜底常规体', () => {
    const groups = faceCandidates('Songti SC', [
      { name: 'STSongti-SC-Regular', weight: 400, italic: false },
      { name: 'STSongti-SC-Bold', weight: 700, italic: false }
    ])
    expect(groups).toEqual([
      { weight: 400, italic: false, names: ['STSongti-SC-Regular', 'Songti SC', 'Songti SC Regular'] },
      { weight: 700, italic: false, names: ['STSongti-SC-Bold'] }
    ])
  })

  it('字符范围覆盖汉字与全角标点，不含基本拉丁', () => {
    expect(CJK_UNICODE_RANGE).toContain('U+4E00-9FFF')
    expect(CJK_UNICODE_RANGE).toContain('U+3000-303F')
    expect(CJK_UNICODE_RANGE).toContain('U+FF00-FFEF')
    expect(CJK_UNICODE_RANGE).not.toMatch(/U\+00/)
  })
})
