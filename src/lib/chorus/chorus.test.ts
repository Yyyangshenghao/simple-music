import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../../types/domain'

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), mode: vi.fn(), match: vi.fn(), statuses: vi.fn(), url: vi.fn(), reply: null as unknown }))
vi.mock('../api', () => ({ api: { get: h.get, post: h.post } }))
vi.mock('../audio-engine', () => ({ mediaUrl: ({ url }: { url: string }) => `proxy:${url}` }))
vi.mock('../lyric-service', () => ({ lyricServiceMode: h.mode }))
vi.mock('../lyrics-fetch', () => ({ findLyricMatch: h.match, lyricMatchTargets: (_: Track, match: { track: Track } | null) => match ? [match.track] : [] }))
vi.mock('../offline-cache', () => ({ fetchOfflineStatuses: h.statuses, isCacheableSource: (source: string) => source === 'netease', offlineFileUrl: () => null }))
vi.mock('../track-preload', () => ({ resolveSongUrl: h.url }))
vi.mock('./analyze.worker?worker&inline', () => ({ default: class {
  onmessage?: (event: { data: unknown }) => void
  postMessage() { queueMicrotask(() => this.onmessage?.({ data: h.reply })) }
  terminate() {}
} }))

import { __resetChorus, discoverChorus, getChorus } from '.'

const track = (source: Track['source'], id: string, duration = 200_000): Track =>
  ({ provider: source, source, type: 'song', id, name: id, artist: 'a', artists: [], duration })
const signal = () => new AbortController().signal

describe('高潮区间的取用顺序', () => {
  beforeEach(() => {
    __resetChorus()
    vi.resetAllMocks()
    h.get.mockResolvedValue({ chorus: null })
    h.post.mockResolvedValue({ ok: true })
    h.mode.mockReturnValue('guest')
    h.match.mockResolvedValue(null)
    h.statuses.mockResolvedValue([])
    h.url.mockResolvedValue({ url: 'https://cdn/a.m4a' })
    h.reply = { start: 80, end: 92, seconds: 200.4 }
    vi.stubGlobal('Worker', class {})
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(8))))
  })

  it('有平台标注时直接用，不再查第二次', async () => {
    h.get.mockResolvedValue({ chorus: { start: 60000, end: 90000, via: 'platform' } })
    const qq = { ...track('qq', '1'), mid: 'MID' }
    expect(await discoverChorus(qq, signal())).toMatchObject({ start: 60000 })
    await getChorus(qq)
    expect(h.get).toHaveBeenCalledOnce()
    expect(h.get.mock.calls[0][1]).toEqual({ source: 'qq', id: 'MID' })
    expect(h.match).not.toHaveBeenCalled()
  })

  it('借用其他平台同一首歌的标注并保存', async () => {
    h.match.mockResolvedValue({ track: track('netease', '9', 201_000) })
    h.get.mockImplementation(async (_: string, params: { source: string }) => ({ chorus: params.source === 'netease' ? { start: 61000, end: 91000, via: 'platform' } : null }))
    expect(await discoverChorus(track('apple', '1'), signal())).toEqual({ start: 61000, end: 91000, via: 'match' })
    expect(h.post).toHaveBeenCalledWith('/api/chorus', { source: 'apple', id: '1', start: 61000, end: 91000, via: 'match' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('时长对不上的版本不借用，改为分析最低音质的音频', async () => {
    h.match.mockResolvedValue({ track: track('netease', '9', 230_000) })
    expect(await discoverChorus(track('qishui', '2'), signal())).toEqual({ start: 80000, end: 92000, via: 'audio' })
    expect(h.url.mock.calls[0][1]).toBe('standard')
    expect(fetch).toHaveBeenCalledWith('proxy:https://cdn/a.m4a', expect.anything())
  })

  it('试听片段、Apple Music 与长度不符的音频不分析', async () => {
    h.url.mockResolvedValue({ url: 'https://cdn/a.m4a', trial: true })
    expect(await discoverChorus(track('qishui', '3'), signal())).toBeNull()
    expect(await discoverChorus(track('apple', '4'), signal())).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    h.url.mockResolvedValue({ url: 'https://cdn/a.m4a' })
    h.reply = { start: 20, end: 32, seconds: 60 }
    expect(await discoverChorus(track('qishui', '5'), signal())).toBeNull()
    expect(h.post).not.toHaveBeenCalled()
  })

  it('用户未允许查询的平台不参与匹配', async () => {
    h.mode.mockReturnValue(null)
    await discoverChorus(track('apple', '6'), signal())
    expect(h.match).not.toHaveBeenCalled()
  })
})

/** 合成一首“主歌—副歌—另一段主歌—副歌—尾段”的单声道 WAV；只有副歌的和声重复，并且更响。 */
function song(): { data: Uint8Array; choruses: number[] } {
  const rate = 11025
  const section = 20
  // 每段十个和弦、每个两秒；主歌各不相同。
  const chorus = [0, 5, 7, 3, 9, 2, 10, 4, 8, 0]
  const parts = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], chorus, [11, 4, 9, 2, 7, 0, 5, 10, 3, 8], chorus, [6, 6, 1, 8, 1, 3, 11, 1, 6, 5]]
  const pcm = new Int16Array(rate * section * parts.length)
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate
    const part = Math.floor(t / section)
    const root = 220 * 2 ** (parts[part][Math.floor((t % section) / 2)] / 12)
    const level = parts[part] === chorus ? 7000 : 3000
    pcm[i] = level * (Math.sin(2 * Math.PI * root * t) + Math.sin(2 * Math.PI * root * 2 ** (4 / 12) * t))
  }
  const data = new Uint8Array(44 + pcm.byteLength)
  const view = new DataView(data.buffer)
  const text = (at: number, value: string) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + pcm.byteLength, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, pcm.byteLength, true)
  data.set(new Uint8Array(pcm.buffer), 44)
  return { data, choruses: [section, section * 3] }
}

describe('音频分析 wasm', () => {
  const module = new WebAssembly.Module(readFileSync(new URL('./chorus.wasm', import.meta.url)))
  const analyze = (data: Uint8Array) => {
    const wasm = new WebAssembly.Instance(module).exports as { memory: WebAssembly.Memory; alloc(n: number): number; analyze(p: number, n: number): number }
    const pointer = wasm.alloc(data.length)
    new Uint8Array(wasm.memory.buffer, pointer, data.length).set(data)
    const result = wasm.analyze(pointer, data.length)
    return result ? [...new Float32Array(wasm.memory.buffer, result, 3)] : null
  }

  it('找到重复且更响的副歌', () => {
    const { data, choruses } = song()
    const [start, end, seconds] = analyze(data)!
    expect(seconds).toBeCloseTo(100, 0)
    expect(end - start).toBeCloseTo(12, 1)
    expect(choruses.some(at => start >= at - 2 && end <= at + 22)).toBe(true)
  })

  it('无法解码或太短时返回空', () => {
    expect(analyze(new Uint8Array(4096).fill(7))).toBeNull()
    expect(analyze(song().data.slice(0, 44 + 11025 * 2 * 10))).toBeNull()
  })
})
