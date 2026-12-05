import { describe, expect, it } from 'vitest'
import { fontFamilyCssValue } from './font-family'

describe('font family css value', () => {
  it('给字体族加引号并保留系统兜底', () => {
    expect(fontFamilyCssValue('Microsoft YaHei')).toBe(
      "'Microsoft YaHei', -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    )
  })

  it('转义引号和反斜杠', () => {
    expect(fontFamilyCssValue("A\\B's Font")).toContain("'A\\\\B\\'s Font'")
  })

  it('兼容旧版保存的完整 CSS 字体栈', () => {
    expect(fontFamilyCssValue('Segoe UI, sans-serif')).toBe(
      "Segoe UI, sans-serif, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    )
    expect(fontFamilyCssValue('"PingFang SC"')).toMatch(/^"PingFang SC", -apple-system/)
  })

  it('中文字体的仅中日韩别名排最前，西文字体其次，中文字体本身再作回退', () => {
    expect(fontFamilyCssValue('Helvetica Neue', 'LXGW WenKai Mono')).toBe(
      "'SM CJK LXGW WenKai Mono', 'Helvetica Neue', 'LXGW WenKai Mono', -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    )
  })

  it('只设中文字体时别名排在系统西文字体之前，避免系统字体的中文回退抢先', () => {
    expect(fontFamilyCssValue('', 'Songti SC')).toBe(
      "'SM CJK Songti SC', -apple-system, 'Segoe UI', 'Songti SC', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    )
  })

  it('把中文字体插入旧版完整字体栈的首选字体之后', () => {
    expect(fontFamilyCssValue('"A, B", sans-serif', 'Songti SC')).toMatch(
      /^'SM CJK Songti SC', "A, B", 'Songti SC', sans-serif, -apple-system/
    )
  })

  it('旧版完整字体栈形式的中文字体不生成别名', () => {
    expect(fontFamilyCssValue('Inter', 'Songti SC, serif')).toMatch(/^'Inter', Songti SC, serif/)
  })
})
