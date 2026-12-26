import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 远程封面必须走统一的失败处理，否则图床繁忙时会一直裂图：
 * 组件里用 CoverImage；CSS 背景用 useWorkingCover；画布取像素用 api.coverImage（由本地代理换地址）。
 * 下面只列出不加载远程封面、或本身就是统一实现的文件。
 */
const RAW_IMG = {
  'src/components/ui/CoverImage.tsx': '统一实现',
  'src/components/ui/brand-logos.tsx': '内置图标',
  'src/components/Settings/QrLoginDialog.tsx': '登录二维码',
  'src/components/Settings/WallpaperEnginePicker.tsx': '本机壁纸预览',
  'src/components/Layout/SceneWallpaper.tsx': '本机壁纸预览',
  'src/components/Layout/AmbientBackground.tsx': '本机背景图片',
}
const RAW_IMAGE_OBJECT = {
  'src/lib/cover-probe.ts': '统一实现',
  'src/lib/track-preload.ts': '交给 probeCover',
  'src/lib/liquid-lens.ts': '界面自绘贴图',
}
const RAW_BACKGROUND = {
  'src/components/Roam/ArtistPickerOverlay.tsx': '沿用画面上已显示的头像地址',
}

const root = join(import.meta.dirname, '../..')
const files = ['src', 'overlays'].flatMap(dir => readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
  .filter(name => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
  .map(name => join(root, dir, name)))
  .map(path => ({
    path: relative(root, path).split(sep).join('/'),
    // 去掉注释，说明文字里提到 <img> 不算
    code: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1'),
  }))
const matching = (pattern: RegExp) => files.filter(file => pattern.test(file.code))

describe('远程封面统一走失败处理', () => {
  it('扫描到了源码', () => expect(files.length).toBeGreaterThan(200))

  it('不直接写 <img>，改用 CoverImage', () => {
    expect(matching(/<(motion\.)?img\b|createElement\(\s*['"]img['"]/).map(file => file.path).sort()).toEqual(Object.keys(RAW_IMG).sort())
  })

  it('new Image() 只用于统一实现，或经 api.coverImage 取图', () => {
    const direct = matching(/new Image\(/).filter(file => !/api\.coverImage\(/.test(file.code))
    expect(direct.map(file => file.path).sort()).toEqual(Object.keys(RAW_IMAGE_OBJECT).sort())
  })

  it('CSS 背景封面使用 useWorkingCover', () => {
    const direct = matching(/backgroundImage\s*[:=][^,;\n]*url\(/).filter(file => !/useWorkingCover\(/.test(file.code))
    expect(direct.map(file => file.path)).toEqual(Object.keys(RAW_BACKGROUND))
    // 即便文件用了 useWorkingCover，也不能把缩图地址直接拼进背景
    expect(matching(/url\([^)\n]*(sizedImage|\.cover\b|\.avatar\b)/).map(file => file.path)).toEqual([])
  })
})
