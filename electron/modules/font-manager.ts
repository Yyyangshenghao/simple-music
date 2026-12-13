import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { SystemFontFace, SystemFontFamily } from '../../src/types/ipc'

const execFileAsync = promisify(execFile)

const MAC_FONT_SCRIPT = [
  'ObjC.import("AppKit")',
  'var manager = $.NSFontManager.sharedFontManager',
  'var families = ObjC.deepUnwrap(manager.availableFontFamilies)',
  'var fonts = []',
  'for (var i = 0; i < families.length; i++) {',
  '  var family = families[i]',
  '  var members = ObjC.deepUnwrap(manager.availableMembersOfFontFamily(family) || $())',
  '  var member = members[0]',
  '  for (var j = 0; j < members.length; j++) {',
  '    if (members[j][1] === "Regular") { member = members[j]; break }',
  '  }',
  '  if (!member) { fonts.push({ family: family }); continue }',
  '  var font = $.NSFont.fontWithNameSize(member[0], 12)',
  '  if (!font) { fonts.push({ family: family }); continue }',
  '  var localizedName = ObjC.unwrap(font.displayName) || ""',
  '  var localizedFace = ObjC.unwrap(manager.localizedNameForFamilyFace(family, member[1]))',
  '  if (localizedFace && localizedName.slice(-localizedFace.length - 1) === " " + localizedFace) {',
  '    localizedName = localizedName.slice(0, -localizedFace.length - 1)',
  '  }',
  '  fonts.push(/[\\u3400-\\u9fff]/.test(localizedName) ? { family: family, localizedName: localizedName } : { family: family })',
  '}',
  'JSON.stringify(fonts)'
].join('; ')

const WINDOWS_FONT_SCRIPT = [
  '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
  '$OutputEncoding = [Console]::OutputEncoding',
  'Add-Type -AssemblyName System.Drawing',
  '$fonts = [System.Drawing.Text.InstalledFontCollection]::new()',
  '$items = $fonts.Families | ForEach-Object {',
  '  try { $family = $_.GetName(1033) } catch { $family = $_.Name }',
  '  $localizedName = $null',
  '  try {',
  '    $candidate = $_.GetName(2052)',
  '    if ($candidate -and $candidate -ne $family) { $localizedName = $candidate }',
  '  } catch {}',
  '  [PSCustomObject]@{ family = $family; localizedName = $localizedName }',
  '}',
  '$items | Sort-Object family -Unique | ConvertTo-Json -Compress'
].join('; ')

const KNOWN_CHINESE_NAMES = new Map([
  ['pingfang sc', '苹方-简'],
  ['songti sc', '宋体-简'],
  ['heiti sc', '黑体-简'],
  ['hiragino sans gb', '冬青黑体简体中文'],
  ['stsong', '华文宋体'],
  ['kaiti sc', '楷体-简'],
  ['xingkai sc', '行楷-简'],
  ['harmonyos sans sc', '鸿蒙黑体'],
  ['lxgw wenkai mono', '霞鹜文楷等宽'],
  ['microsoft yahei', '微软雅黑'],
  ['microsoft jhenghei', '微软正黑体'],
  ['simsun', '宋体'],
  ['nsimsun', '新宋体'],
  ['simhei', '黑体'],
  ['kaiti', '楷体'],
  ['fangsong', '仿宋'],
  ['dengxian', '等线']
])

function hasChinese(value: string): boolean {
  return /[\u3400-\u9fff]/.test(value)
}

export function normalizeFontFamilies(values: unknown): SystemFontFamily[] {
  if (!Array.isArray(values)) return []

  const unique = new Map<string, SystemFontFamily>()
  for (const value of values) {
    const familyValue = typeof value === 'string'
      ? value
      : value && typeof value === 'object' && 'family' in value
        ? (value as { family?: unknown }).family
        : ''
    if (typeof familyValue !== 'string') continue
    const family = familyValue.trim()
    if (!family || family.startsWith('.')) continue

    const localizedValue = value && typeof value === 'object' && 'localizedName' in value
      ? (value as { localizedName?: unknown }).localizedName
      : ''
    const suppliedName = typeof localizedValue === 'string' ? localizedValue.trim() : ''
    const localizedName = suppliedName !== family && hasChinese(suppliedName)
      ? suppliedName
      : KNOWN_CHINESE_NAMES.get(family.toLocaleLowerCase())
    const key = family.toLocaleLowerCase()
    const existing = unique.get(key)
    if (!existing || (!existing.localizedName && localizedName)) {
      unique.set(key, localizedName ? { family, localizedName } : { family })
    }
  }

  return [...unique.values()].sort((a, b) => a.family.localeCompare(b.family, undefined, {
    numeric: true,
    sensitivity: 'base'
  }))
}

export function parseFontFamiliesJson(output: string): SystemFontFamily[] {
  const parsed = JSON.parse(output.replace(/^\uFEFF/, '').trim()) as unknown
  return normalizeFontFamilies(Array.isArray(parsed) ? parsed : [parsed])
}

/**
 * Linux 走 fontconfig：`fc-list --format '%{family}\n'` 每行是一款字体的族名列表，
 * 逗号分隔，首个是规范族名，其余是本地化名与样式缩写。样式缩写不含中文，正好被
 * 下面的 hasChinese 过滤掉，只把中文名当本地化显示名。
 */
export function parseFontconfigFamilies(output: string): SystemFontFamily[] {
  const values: Array<{ family: string; localizedName?: string }> = []
  for (const line of output.split(/\r?\n/)) {
    const names = line.split(',').map((name) => name.trim()).filter(Boolean)
    if (names.length === 0) continue
    const localizedName = names.slice(1).find(hasChinese)
    values.push(localizedName ? { family: names[0], localizedName } : { family: names[0] })
  }
  return normalizeFontFamilies(values)
}

export async function listSystemFonts(platform = process.platform): Promise<SystemFontFamily[]> {
  if (platform === 'darwin') {
    const { stdout } = await execFileAsync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_FONT_SCRIPT], {
      encoding: 'utf8',
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024
    })
    return parseFontFamiliesJson(stdout)
  }

  if (platform === 'win32') {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      WINDOWS_FONT_SCRIPT
    ], {
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024
    })
    return parseFontFamiliesJson(stdout)
  }

  if (platform === 'linux') {
    const { stdout } = await execFileAsync('fc-list', ['--format', '%{family}\n'], {
      encoding: 'utf8',
      timeout: 15_000,
      maxBuffer: 8 * 1024 * 1024
    })
    return parseFontconfigFamilies(stdout)
  }

  throw new Error('UNSUPPORTED_PLATFORM')
}

/** 合并并缓存字体读取；失败的读取不缓存，设置页的「重试」能重新读。 */
export function createFontListCache(read: () => Promise<SystemFontFamily[]>): () => Promise<SystemFontFamily[]> {
  let pending: Promise<SystemFontFamily[]> | null = null
  return () => {
    if (!pending) {
      pending = read()
      pending.catch(() => { pending = null })
    }
    return pending
  }
}

/** 读字体要起 osascript / PowerShell / fc-list 子进程，本次运行内只读一次；新装的字体重启应用后出现。 */
export const listSystemFontsCached = createFontListCache(() => listSystemFonts())

/** NSFontManager 的 0-15 字重刻度 → CSS 字重。 */
const MAC_WEIGHTS = [100, 100, 200, 300, 400, 400, 500, 500, 600, 700, 800, 900, 900, 900, 900, 900]

/** 字面名里的字重词 → CSS 字重；Windows 注册表和 fontconfig 无数值时按名字推断。 */
const FACE_WEIGHT_WORDS: Array<[RegExp, number]> = [
  [/\b(thin|hairline)\b/i, 100],
  [/\b(extra|ultra)[\s-]?light\b/i, 200],
  [/\b(semi|demi)[\s-]?light\b/i, 350],
  [/\blight\b/i, 300],
  [/\bmedium\b/i, 500],
  [/\b(semi|demi)[\s-]?bold\b/i, 600],
  [/\b(extra|ultra)[\s-]?bold\b/i, 800],
  [/\b(black|heavy)\b/i, 900],
  [/\bbold\b/i, 700],
  [/\bW([1-9])\b/, -1]
]

const STYLE_ONLY = /^(\s+(regular|normal|book|roman|italic|oblique|thin|hairline|light|medium|bold|black|heavy|(extra|ultra|semi|demi)[\s-]?(light|bold)|W[1-9]))*\s*$/i

export function weightFromFaceName(face: string): number {
  for (const [pattern, weight] of FACE_WEIGHT_WORDS) {
    const match = pattern.exec(face)
    if (match) return weight === -1 ? Number(match[1]) * 100 : weight
  }
  return 400
}

function normalizeFaces(faces: SystemFontFace[]): SystemFontFace[] {
  const unique = new Map<string, SystemFontFace>()
  for (const face of faces) {
    const name = face.name.trim()
    if (!name || unique.has(name)) continue
    unique.set(name, { name, weight: Math.min(1000, Math.max(1, Math.round(face.weight))), italic: face.italic })
  }
  return [...unique.values()]
}

/** macOS osascript 输出：[[PostScript 名, 字面名, NSFontManager 字重, traits]]。 */
export function parseMacFontMembers(output: string): SystemFontFace[] {
  const members = JSON.parse(output.trim()) as unknown
  if (!Array.isArray(members)) return []
  const faces: SystemFontFace[] = []
  for (const member of members) {
    if (!Array.isArray(member) || typeof member[0] !== 'string') continue
    const nsWeight = typeof member[2] === 'number' ? member[2] : 5
    const traits = typeof member[3] === 'number' ? member[3] : 0
    faces.push({ name: member[0], weight: MAC_WEIGHTS[Math.min(15, Math.max(0, nsWeight))], italic: (traits & 1) === 1 })
  }
  return normalizeFaces(faces)
}

/**
 * Windows 注册表 Fonts 键的值名形如「Microsoft YaHei & Microsoft YaHei UI (TrueType)」「Microsoft YaHei Bold & …」，
 * 每段就是字体全名，正好是 CSS local() 认的名字。只取以族名开头的段。
 */
export function parseWindowsFontRegistry(names: string[], family: string): SystemFontFace[] {
  const target = family.toLocaleLowerCase()
  const faces: SystemFontFace[] = []
  for (const raw of names) {
    const value = raw.replace(/\s*\((TrueType|OpenType|All res)\)\s*$/i, '')
    for (const part of value.split(' & ')) {
      const name = part.trim()
      const lower = name.toLocaleLowerCase()
      if (lower !== target && !lower.startsWith(`${target} `)) continue
      const rest = name.slice(family.length)
      // 「Microsoft YaHei UI」这类同前缀的别的字体族要排除：剩余部分只能是字重/样式词
      if (!STYLE_ONLY.test(rest)) continue
      faces.push({ name, weight: weightFromFaceName(rest), italic: /\b(italic|oblique)\b/i.test(rest) })
    }
  }
  return normalizeFaces(faces)
}

/** fontconfig 字重刻度 → CSS 字重。 */
function fontconfigWeight(value: number): number {
  const table: Array<[number, number]> = [[0, 100], [40, 200], [50, 300], [55, 350], [75, 400], [80, 400], [100, 500], [180, 600], [200, 700], [205, 800], [210, 900]]
  let best = table[0]
  for (const entry of table) if (Math.abs(entry[0] - value) < Math.abs(best[0] - value)) best = entry
  return best[1]
}

/** `fc-list` 每行「PostScript 名\t全名\t字重\t倾斜」；全名可能是逗号分隔的多语言列表，取第一个。 */
export function parseFontconfigFaces(output: string): SystemFontFace[] {
  const faces: SystemFontFace[] = []
  for (const line of output.split(/\r?\n/)) {
    const [postscript = '', fullName = '', weight = '', slant = ''] = line.split('\t')
    const italic = Number(slant) > 0
    const cssWeight = fontconfigWeight(Number(weight) || 80)
    if (postscript.trim()) faces.push({ name: postscript.trim(), weight: cssWeight, italic })
    const full = fullName.split(',')[0]?.trim()
    if (full) faces.push({ name: full, weight: cssWeight, italic })
  }
  return normalizeFaces(faces)
}

/** 一个字体族下各字重的本地字面名（PostScript 名或全名），供渲染层用 @font-face local() 按字符范围单独引用。 */
export async function listFontFaces(family: string, platform = process.platform): Promise<SystemFontFace[]> {
  const name = family.trim()
  if (!name || name.length > 200) return []

  if (platform === 'darwin') {
    const script = [
      'ObjC.import("AppKit")',
      'function run(argv) {',
      '  var members = $.NSFontManager.sharedFontManager.availableMembersOfFontFamily(argv[0])',
      '  return JSON.stringify(members ? ObjC.deepUnwrap(members) : [])',
      '}'
    ].join('\n')
    const { stdout } = await execFileAsync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, name], {
      encoding: 'utf8',
      timeout: 10_000
    })
    return parseMacFontMembers(stdout)
  }

  if (platform === 'win32') {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
        "$keys = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts', 'HKCU:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'",
        '$names = foreach ($key in $keys) { if (Test-Path $key) { (Get-Item $key).GetValueNames() } }',
        '@($names) | ConvertTo-Json -Compress'
      ].join('; ')
    ], {
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024
    })
    const parsed = JSON.parse(stdout.replace(/^\uFEFF/, '').trim() || '[]') as unknown
    const names = (Array.isArray(parsed) ? parsed : [parsed]).filter((item): item is string => typeof item === 'string')
    return parseWindowsFontRegistry(names, name)
  }

  if (platform === 'linux') {
    const { stdout } = await execFileAsync('fc-list', [`:family=${name.replace(/[\\:,=-]/g, (char) => `\\${char}`)}`, '--format', '%{postscriptname}\t%{fullname}\t%{weight}\t%{slant}\n'], {
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 4 * 1024 * 1024
    })
    return parseFontconfigFaces(stdout)
  }

  return []
}

const fontFaceCache = new Map<string, Promise<SystemFontFace[]>>()

/** 按族名缓存；失败不缓存。 */
export function listFontFacesCached(family: string): Promise<SystemFontFace[]> {
  const key = family.trim().toLocaleLowerCase()
  let pending = fontFaceCache.get(key)
  if (!pending) {
    pending = listFontFaces(family)
    fontFaceCache.set(key, pending)
    pending.catch(() => { fontFaceCache.delete(key) })
  }
  return pending
}
