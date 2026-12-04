import type { IncomingMessage, ServerResponse } from 'node:http'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getCookie } from '../lib/cookie'
import { call, requireLogin } from '../lib/netease-client'
import { neteaseRoutes } from './netease'

vi.mock('../lib/cookie', async original => ({
  ...await original<typeof import('../lib/cookie')>(),
  getCookie: vi.fn(),
}))
vi.mock('../lib/netease-client', async original => ({
  ...await original<typeof import('../lib/netease-client')>(),
  call: vi.fn(),
  requireLogin: vi.fn(),
}))

async function request(mode: string, exclude?: string) {
  const url = new URL('http://localhost/api/netease/listening-modes/tracks')
  url.searchParams.set('mode', mode)
  if (exclude) url.searchParams.set('exclude', exclude)
  const res = { writeHead: vi.fn(), end: vi.fn() }
  await neteaseRoutes({} as IncomingMessage, res as unknown as ServerResponse, url, { userDataDir: '', port: 0 })
  return { status: res.writeHead.mock.calls[0]?.[0], body: JSON.parse(res.end.mock.calls[0]?.[0] ?? '{}') }
}

const response = (data: Record<string, unknown>) => ({ status: 200, cookie: [], body: { code: 200, ...data } })
const song = (id: number) => ({ id, name: `歌曲${id}`, al: { name: '专辑' } })

describe('网易云听歌模式接口', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(getCookie).mockReturnValue('test-cookie')
    vi.mocked(requireLogin).mockResolvedValue({ loggedIn: true, userId: 7 })
  })

  it('以红心歌曲为种子，按网易智能播放返回的顺序映射整曲', async () => {
    vi.mocked(call).mockResolvedValueOnce(response({ playlist: [{ id: 20, specialType: 5 }] }))
      .mockResolvedValueOnce(response({ playlist: { trackIds: [{ id: 1 }, { id: 2 }] } }))
      .mockResolvedValueOnce(response({ data: [song(1), song(4), song(3), song(4)].map(songInfo => ({ songInfo })) }))
    expect(await request('heartbeat', '1')).toMatchObject({ status: 200, body: { tracks: [{ id: 4 }, { id: 3 }] } })
    expect(call).toHaveBeenLastCalledWith('playmode_intelligence_list', { id: '2', pid: '20', count: 20, cookie: 'test-cookie' })
  })

  it('区分红心列表为空和上游异常', async () => {
    vi.mocked(call).mockResolvedValueOnce(response({ playlist: [{ id: 20 }] }))
      .mockResolvedValueOnce(response({ playlist: { trackIds: [] } }))
    expect(await request('heartbeat')).toEqual({ status: 200, body: { tracks: [], noLikes: true } })
    expect(call).toHaveBeenCalledTimes(2)
    vi.mocked(call).mockResolvedValueOnce(response({ code: 500 }))
    expect(await request('heartbeat')).toMatchObject({ status: 502 })
  })

  it('私人漫游有界补齐零散曲目，断网时仍可用已有新歌', async () => {
    vi.mocked(call).mockResolvedValueOnce(response({ data: [song(1), song(2)] }))
      .mockResolvedValueOnce(response({ data: [song(2), song(3)] }))
      .mockRejectedValueOnce(new Error('offline'))
    expect(await request('roam', '1')).toMatchObject({ status: 200, body: { tracks: [{ id: 2 }, { id: 3 }] } })
    expect(call).toHaveBeenCalledTimes(3)
    expect(call).toHaveBeenCalledWith('personal_fm_mode', { mode: 'DEFAULT', limit: 4, cookie: 'test-cookie' })
  })

  it('账号中途切换时停止补货，丢弃旧账号的响应', async () => {
    vi.mocked(call).mockImplementationOnce(async () => {
      vi.mocked(getCookie).mockReturnValue('new-cookie')
      return response({ data: [song(1)] })
    })
    expect(await request('roam')).toMatchObject({ status: 409, body: { error: 'ACCOUNT_CHANGED' } })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('校验模式并要求账号，拒绝后不请求上游推荐', async () => {
    expect(await request('other')).toMatchObject({ status: 400 })
    vi.mocked(requireLogin).mockImplementationOnce(async (res, _ctx, sendJson) => {
      sendJson(res, { error: 'LOGIN_REQUIRED' }, 401)
      return null
    })
    expect(await request('roam')).toMatchObject({ status: 401 })
    expect(call).not.toHaveBeenCalled()
  })
})
