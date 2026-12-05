const SYSTEM_WESTERN_FALLBACK = "-apple-system, 'Segoe UI'"
const SYSTEM_CJK_FALLBACK = "'PingFang SC', 'Microsoft YaHei'"

function selectedFontCssValue(fontFamily: string): string {
  const family = fontFamily.trim()
  // 2.0.1 及更早的设置页允许手输完整 CSS 字体栈；升级后仍按原语义应用。
  if (family.includes(',') || /^(['"]).*\1$/.test(family)) return family
  const escaped = family.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  return `'${escaped}'`
}

function insertAfterFirstFamily(fontStack: string, fallback: string): string {
  let quote = ''
  let escaped = false
  for (let index = 0; index < fontStack.length; index++) {
    const char = fontStack[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === '\\') {
      escaped = true
      continue
    }
    if (quote) {
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === ',') return `${fontStack.slice(0, index)}, ${fallback},${fontStack.slice(index + 1)}`
  }
  return `${fontStack}, ${fallback}`
}

/** 旧版设置允许手输完整字体栈（含逗号或整体带引号）；这类值不能拆出单个字体族。 */
export function isSingleFontFamily(fontFamily: string): boolean {
  const family = fontFamily.trim()
  return !!family && !family.includes(',') && !/^(['"]).*\1$/.test(family)
}

/** 中文字体的「仅中日韩字符」别名；由 cjk-font-faces 用 unicode-range 注册，排在字体栈最前面。 */
export function cjkFontAlias(cjkFont: string): string {
  return `SM CJK ${cjkFont.trim()}`
}

/**
 * 中文字体别名（只覆盖中日韩字符）排最前，其余字符交给西文字体；再依次回落到中文字体本身与系统兜底。
 * 别名尚未注册或注册失败时会被浏览器跳过，等同于西文优先。
 */
export function fontFamilyCssValue(westernFont: string, cjkFont = ''): string {
  const families: string[] = []
  const western = westernFont.trim()
  const cjk = cjkFont.trim()
  if (isSingleFontFamily(cjk)) families.push(selectedFontCssValue(cjkFontAlias(cjk)))
  if (western) {
    const westernValue = selectedFontCssValue(western)
    if (cjk && western.includes(',')) {
      families.push(insertAfterFirstFamily(westernValue, selectedFontCssValue(cjk)))
    } else {
      families.push(westernValue)
      if (cjk) families.push(selectedFontCssValue(cjk))
    }
  } else {
    families.push(SYSTEM_WESTERN_FALLBACK)
    if (cjk) families.push(selectedFontCssValue(cjk))
  }
  if (westernFont.trim()) families.push(SYSTEM_WESTERN_FALLBACK)
  families.push(SYSTEM_CJK_FALLBACK, 'sans-serif')
  return families.join(', ')
}
