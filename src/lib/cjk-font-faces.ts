import type { SystemFontFace } from '../types/ipc'
import { cjkFontAlias, isSingleFontFamily } from './font-family'

/**
 * 中日韩字符所在的 Unicode 区段：部首、标点、假名、注音、汉字（含扩展 A–G 与兼容区）、竖排与全角形式。
 * 西文、数字和半角标点不在内，仍由西文字体渲染。
 */
export const CJK_UNICODE_RANGE = [
  'U+2E80-2FDF', 'U+2FF0-2FFF', 'U+3000-303F', 'U+3040-30FF', 'U+3100-312F', 'U+3190-31FF',
  'U+3400-4DBF', 'U+4E00-9FFF', 'U+F900-FAFF', 'U+FE10-FE1F', 'U+FE30-FE4F', 'U+FF00-FFEF',
  'U+20000-2FA1F', 'U+30000-323AF'
].join(', ')

function localSource(name: string): string {
  return `local("${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}")`
}

type FaceLister = (family: string) => Promise<SystemFontFace[]>

function faceLister(): FaceLister | null {
  if (typeof window === 'undefined') return null
  return window.desktop?.listFontFaces ?? window.desktopOverlay?.listFontFaces ?? null
}

/** 按字重/斜体分组，每组按候选顺序取第一个能加载的；系统查不到时用族名本身兜底（Windows 常规体的全名通常就是族名）。 */
export function faceCandidates(family: string, faces: SystemFontFace[]): Array<{ weight: number; italic: boolean; names: string[] }> {
  const groups = new Map<string, { weight: number; italic: boolean; names: string[] }>()
  const add = (name: string, weight: number, italic: boolean) => {
    const key = `${weight}-${italic}`
    const group = groups.get(key) ?? { weight, italic, names: [] }
    if (!group.names.includes(name)) group.names.push(name)
    groups.set(key, group)
  }
  for (const face of faces) add(face.name, face.weight, face.italic)
  add(family, 400, false)
  add(`${family} Regular`, 400, false)
  return [...groups.values()]
}

const registered = new Map<string, Promise<boolean>>()

async function register(family: string): Promise<boolean> {
  if (typeof document === 'undefined' || !document.fonts || typeof FontFace === 'undefined') return false
  let faces: SystemFontFace[] = []
  try {
    faces = (await faceLister()?.(family)) ?? []
  } catch {
    faces = []
  }
  const alias = cjkFontAlias(family)
  let loaded = false
  for (const group of faceCandidates(family, faces)) {
    for (const name of group.names) {
      const face = new FontFace(alias, localSource(name), {
        weight: String(group.weight),
        style: group.italic ? 'italic' : 'normal',
        unicodeRange: CJK_UNICODE_RANGE
      })
      try {
        await face.load()
        document.fonts.add(face)
        loaded = true
        break
      } catch {
        // 该名字不是本机字体的全名/PostScript 名，试下一个候选
      }
    }
  }
  return loaded
}

/**
 * 注册「只覆盖中日韩字符」的字体别名（见 cjkFontAlias），让中文字体设置真正接管中文字形。
 * 直接把中文字体排在西文字体之后是不够的：西文字体或系统字体自带中文字形时，中文永远轮不到它。
 * 同一字体只注册一次；注册失败时别名在字体栈里会被跳过，回到原有的西文优先顺序。
 */
export function ensureCjkFontFace(family: string): Promise<boolean> {
  const name = family.trim()
  if (!name || !isSingleFontFamily(name)) return Promise.resolve(false)
  const key = name.toLocaleLowerCase()
  let pending = registered.get(key)
  if (!pending) {
    pending = register(name)
    registered.set(key, pending)
  }
  return pending
}
