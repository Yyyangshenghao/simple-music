import { createRequire } from 'node:module'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * NeteaseCloudMusicApi 接口的按需加载。包入口会一次性 require 全部 380 多个接口外加 Express 服务端，
 * 常驻约 16MB 堆内存，而实际用到的只有几十个。这里按名称单独加载接口文件，调用约定与包入口（main.js）一致。
 */
type NcmModule = (query: Record<string, unknown>, request: (...args: unknown[]) => Promise<unknown>) => Promise<unknown>
export type NcmFunction = (params?: Record<string, unknown>) => Promise<unknown>

const require = createRequire(import.meta.url)
const root = dirname(require.resolve('NeteaseCloudMusicApi/package.json'))
const functions = new Map<string, NcmFunction | null>()

interface NcmInternals {
  request(...args: unknown[]): Promise<unknown>
  option(query: Record<string, unknown>): unknown
  cookieToJson(cookie: string): Record<string, unknown>
}
let internals: NcmInternals | null = null

/** NCM 自己的请求、选项与 Cookie 处理；首次请求时才加载。 */
export function ncmInternals(): NcmInternals {
  if (internals) return internals
  // util/request 加载时会同步读取这个文件，包入口负责预先创建。
  const tokenPath = join(tmpdir(), 'anonymous_token')
  if (!existsSync(tokenPath)) writeFileSync(tokenPath, '', 'utf-8')
  internals = {
    request: require(join(root, 'util/request.js')),
    option: require(join(root, 'util/option.js')),
    cookieToJson: require(join(root, 'util/index.js')).cookieToJson,
  }
  return internals
}

/** 按名称取接口函数；不存在时返回 null。 */
export function ncmFunction(name: string): NcmFunction | null {
  const cached = functions.get(name)
  if (cached !== undefined) return cached
  const file = join(root, 'module', `${name}.js`)
  let fn: NcmFunction | null = null
  if (/^\w+$/.test(name) && existsSync(file)) {
    fn = async (params = {}) => {
      const { request, cookieToJson } = ncmInternals()
      const cookie = typeof params.cookie === 'string' ? cookieToJson(params.cookie) : params.cookie || {}
      return (require(file) as NcmModule)({ ...params, cookie }, async (...args) => request(...args))
    }
  }
  functions.set(name, fn)
  return fn
}
