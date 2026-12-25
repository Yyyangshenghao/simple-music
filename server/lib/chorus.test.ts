import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ call: vi.fn(), qq: vi.fn(), kugou: vi.fn() }))
vi.mock('./netease-client', async importOriginal => ({ ...await importOriginal<typeof import('./netease-client')>(), call: h.call }))
vi.mock('./qq-client', async importOriginal => ({ ...await importOriginal<typeof import('./qq-client')>(), fetchQQTrySection: h.qq }))
vi.mock('./kugou-account', async importOriginal => ({ ...await importOriginal<typeof import('./kugou-account')>(), fetchKugouClimax: h.kugou }))

import { __resetChorusStores, getChorus, saveChorus } from './chorus'
import { chorusRoutes } from '../routes/chorus'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sm-chorus-')); vi.clearAllMocks() })
afterEach(async () => {
  vi.useRealTimers()
  await __resetChorusStores()
  rmSync(dir, { recursive: true, force: true })
})

async function request(method: string, query: string, body?: unknown) {
  const res = { writeHead: vi.fn(), end: vi.fn() }
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, headers: {} })
  const handled = await chorusRoutes(req as unknown as IncomingMessage, res as unknown as ServerResponse, new URL(`http://localhost/api/chorus?${query}`), { userDataDir: dir, port: 0 })
  return { handled, status: res.writeHead.mock.calls[0]?.[0], body: JSON.parse(String(res.end.mock.calls[0][0])) }
}

describe('歌曲高潮区间', () => {
  it('读取三个平台的标注，同一首只查一次', async () => {
    h.call.mockResolvedValue({ body: { code: 200, chorus: [{ startTime: 63083, endTime: 94670 }] } })
    h.qq.mockResolvedValue({ start: 84346, end: 142843 })
    h.kugou.mockResolvedValue({ start: 62700, end: 94900 })
    await Promise.all([getChorus(dir, 'netease', '1'), getChorus(dir, 'netease', '1')])
    expect(await getChorus(dir, 'netease', '1')).toEqual({ start: 63083, end: 94670, via: 'platform' })
    expect(h.call).toHaveBeenCalledOnce()
    expect(await getChorus(dir, 'qq', 'mid')).toMatchObject({ start: 84346 })
    expect(await getChorus(dir, 'kugou', 'hash')).toMatchObject({ start: 62700 })
  })

  it('没有标注记住一周，上游失败不记录', async () => {
    vi.useFakeTimers()
    h.call.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ body: { chorus: [] } })
    await expect(getChorus(dir, 'netease', '2')).rejects.toThrow('timeout')
    expect(await getChorus(dir, 'netease', '2')).toBeNull()
    await getChorus(dir, 'netease', '2')
    expect(h.call).toHaveBeenCalledTimes(2)
    vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000)
    await getChorus(dir, 'netease', '2')
    expect(h.call).toHaveBeenCalledTimes(3)
  })

  it('落盘后重启仍可读取，平台标注不被推算结果覆盖', async () => {
    h.kugou.mockResolvedValue({ start: 60000, end: 90000 })
    await getChorus(dir, 'kugou', 'a')
    saveChorus(dir, 'kugou', 'a', { start: 1000, end: 13000, via: 'audio' })
    saveChorus(dir, 'qishui', 'b', { start: 50000, end: 62000, via: 'audio' })
    await vi.waitFor(() => expect(JSON.parse(readFileSync(join(dir, 'chorus-cache.json'), 'utf-8')).entries).toHaveProperty('qishui:b'), { timeout: 3000 })
    await __resetChorusStores()
    expect(await getChorus(dir, 'kugou', 'a')).toEqual({ start: 60000, end: 90000, via: 'platform' })
    expect(await getChorus(dir, 'qishui', 'b')).toEqual({ start: 50000, end: 62000, via: 'audio' })
    expect(h.kugou).toHaveBeenCalledOnce()
  })

  it('接口校验参数，保存后可读回', async () => {
    expect((await request('GET', 'source=netease&id=abc')).status).toBe(400)
    expect((await request('GET', 'source=other&id=1')).status).toBe(400)
    expect(await request('GET', 'source=local&id=x')).toMatchObject({ status: 200, body: { chorus: null } })
    expect((await request('POST', '', { source: 'local', id: 'x', start: 5000, end: 6000, via: 'audio' })).status).toBe(400)
    expect((await request('POST', '', { source: 'local', id: 'x', start: 5000, end: 17000, via: 'platform' })).status).toBe(400)
    expect((await request('POST', '', { source: 'local', id: 'x', start: 5000, end: 17000, via: 'audio' })).status).toBe(200)
    expect((await request('GET', 'source=local&id=x')).body).toEqual({ chorus: { start: 5000, end: 17000, via: 'audio' } })
    expect((await request('PUT', 'source=local&id=x')).status).toBe(405)
    h.qq.mockRejectedValueOnce(new Error('down'))
    expect((await request('GET', 'source=qq&id=mid')).status).toBe(502)
  })
})
