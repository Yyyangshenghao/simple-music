import { mkdirSync, readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { asArr, asNum, asObj, call } from './netease-client'
import { fetchQQTrySection } from './qq-client'
import { fetchKugouClimax } from './kugou-account'

/**
 * 歌曲高潮区间：平台自己的标注（网易副歌、QQ 试听区间、酷狗高潮），以及渲染层算好后存回来的结果。
 * 都不需要登录；按“来源:歌曲 id”落在 userData 的 chorus-cache.json，同一首歌只查一次。
 */

export const CHORUS_SOURCES = ['netease', 'qq', 'kugou', 'apple', 'qishui', 'bilibili', 'local'] as const
export type ChorusSource = (typeof CHORUS_SOURCES)[number]
/** platform 为平台标注；match 取自其他平台的同一首歌；audio 由音频分析得出。 */
export type ChorusVia = 'platform' | 'match' | 'audio'
/** 单位毫秒，与 Track.duration 一致。 */
export interface Chorus { start: number; end: number; via: ChorusVia }
interface Entry { at: number; chorus: Chorus | null }

const FILE = 'chorus-cache.json'
const MAX_ENTRIES = 5000
const MISSING_TTL_MS = 7 * 24 * 60 * 60 * 1000
const WRITE_DELAY_MS = 1500
const MIN_SECTION_MS = 5000

/** 剔除无效区间；太短的标注无法代表一段副歌。 */
export function normalizeChorus(start: unknown, end: unknown, via: ChorusVia): Chorus | null {
  const from = Number(start)
  const to = Number(end)
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to - from < MIN_SECTION_MS) return null
  return { start: Math.round(from), end: Math.round(to), via }
}

interface Store { entries: Map<string, Entry>; timer: ReturnType<typeof setTimeout> | null; writing: Promise<void> }
const stores = new Map<string, Store>()
const pending = new Map<string, Promise<Chorus | null>>()

function storeFor(dir: string): Store {
  let store = stores.get(dir)
  if (store) return store
  const entries = new Map<string, Entry>()
  try {
    const saved = asObj(JSON.parse(readFileSync(join(dir, FILE), 'utf-8')))
    for (const [key, value] of Object.entries(asObj(saved.entries))) {
      const { at, chorus } = asObj(value)
      const { start, end, via } = asObj(chorus)
      const known = chorus === null ? null : normalizeChorus(start, end, via === 'match' || via === 'audio' ? via : 'platform')
      if (asNum(at) > 0 && (known || chorus === null)) entries.set(key, { at: asNum(at), chorus: known })
    }
  } catch {
    /* 没有缓存或文件损坏时重新积累。 */
  }
  store = { entries, timer: null, writing: Promise.resolve() }
  stores.set(dir, store)
  return store
}

function remember(dir: string, key: string, chorus: Chorus | null): void {
  const store = storeFor(dir)
  store.entries.delete(key)
  store.entries.set(key, { at: Date.now(), chorus })
  while (store.entries.size > MAX_ENTRIES) store.entries.delete(store.entries.keys().next().value!)
  if (store.timer) return
  store.timer = setTimeout(() => {
    store.timer = null
    store.writing = store.writing.then(async () => {
      const file = join(dir, FILE)
      mkdirSync(dir, { recursive: true })
      await writeFile(`${file}.tmp`, JSON.stringify({ entries: Object.fromEntries(store.entries) }), 'utf-8')
      await rename(`${file}.tmp`, file)
    }).catch(error => console.warn('[Chorus] 缓存写入失败', error instanceof Error ? error.message : error))
  }, WRITE_DELAY_MS)
  store.timer.unref?.()
}

async function fetchPlatformChorus(source: ChorusSource, id: string): Promise<Chorus | null> {
  if (source === 'netease') {
    const body = asObj((await call('song_chorus', { id })).body)
    const first = asObj(asArr(body.chorus)[0])
    return normalizeChorus(first.startTime, first.endTime, 'platform')
  }
  const section = source === 'qq' ? await fetchQQTrySection(id) : source === 'kugou' ? await fetchKugouClimax(id) : null
  return section && normalizeChorus(section.start, section.end, 'platform')
}

/** 查一首歌的高潮区间；没有标注返回 null 并记住一周，上游失败则抛出且不记录。 */
export function getChorus(dir: string, source: ChorusSource, id: string): Promise<Chorus | null> {
  const key = `${source}:${id}`
  const known = storeFor(dir).entries.get(key)
  if (known && (known.chorus || Date.now() - known.at < MISSING_TTL_MS)) return Promise.resolve(known.chorus)
  if (source !== 'netease' && source !== 'qq' && source !== 'kugou') return Promise.resolve(null)
  const task = `${dir}\n${key}`
  const running = pending.get(task)
  if (running) return running
  const request = fetchPlatformChorus(source, id).then(chorus => {
    remember(dir, key, chorus)
    return chorus
  }).finally(() => pending.delete(task))
  pending.set(task, request)
  return request
}

/** 存下渲染层得出的结果；平台自己的标注始终优先，不被覆盖。 */
export function saveChorus(dir: string, source: ChorusSource, id: string, chorus: Chorus): void {
  const key = `${source}:${id}`
  if (storeFor(dir).entries.get(key)?.chorus?.via === 'platform') return
  remember(dir, key, chorus)
}

/** 测试用：等缓存写完并清空内存。 */
export async function __resetChorusStores(): Promise<void> {
  for (const store of stores.values()) {
    if (store.timer) clearTimeout(store.timer)
    await store.writing
  }
  stores.clear()
  pending.clear()
}
