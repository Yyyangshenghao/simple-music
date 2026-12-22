import { createRequire } from 'node:module'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ncmFunction } from './ncm-modules'

const root = dirname(createRequire(import.meta.url).resolve('NeteaseCloudMusicApi/package.json'))

describe('NCM 接口按需加载', () => {
  it('不存在或非法名称返回 null，同名复用同一函数', () => {
    expect(ncmFunction('not_exist')).toBeNull()
    expect(ncmFunction('../main')).toBeNull()
    expect(ncmFunction('cloudsearch')).toBeTypeOf('function')
    expect(ncmFunction('cloudsearch')).toBe(ncmFunction('cloudsearch'))
  })

  it('server 直接调用的接口名在包里都有对应文件', () => {
    const files = new Set(readdirSync(join(root, 'module')).map((file) => file.replace(/\.js$/, '')))
    const serverDir = join(import.meta.dirname, '..')
    const names = new Set<string>()
    for (const dir of ['lib', 'routes']) {
      for (const file of readdirSync(join(serverDir, dir))) {
        if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
        for (const match of readFileSync(join(serverDir, dir, file), 'utf8').matchAll(/\b(?:call|callOptional)\('(\w+)'/g)) names.add(match[1])
      }
    }
    expect(names.size).toBeGreaterThan(10)
    expect([...names].filter((name) => !files.has(name))).toEqual([])
  })
})
