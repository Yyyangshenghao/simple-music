import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePlayerStore } from '../stores/player'
import { usePlaylistStore } from '../stores/playlist'
import { useProviderStore } from '../stores/providers'
import type { Track } from '../types/domain'
import { api } from './api'
import { initNeteaseListeningModes, neteaseListeningMode, startNeteaseListeningMode } from './netease-listening-modes'
import { beginPlaybackIntent } from './playback-intent'
import { advanceProviderAccountSession, providerAccountSession } from './provider-account-session'

const song = (id: number): Track => ({ id, provider: 'netease', source: 'netease', type: 'song', name: `歌曲${id}`, artist: '歌手', artists: [] })
const account = () => providerAccountSession('netease')
const context = (mode: 'heartbeat' | 'roam' = 'roam') => `netease-radio:${mode}:${account()}:10`
function setQueue(ids: number[], queueIndex: number, queueContextId: unknown = context()) {
  usePlaylistStore.setState({ queue: ids.map(song), queueIndex, queueContextId, shuffleOrder: ids.map((_, index) => index) })
  usePlayerStore.setState({ contextId: queueContextId })
}
const ids = () => usePlaylistStore.getState().queue.map(track => track.id)
const flush = () => vi.advanceTimersByTimeAsync(0)

describe('网易云听歌模式播放宿主', () => {
  let stop: (() => void) | undefined
  const originalProviders = useProviderStore.getState().byId
  const originalPlayer = usePlayerStore.getState()
  const originalQueue = usePlaylistStore.getState()

  beforeEach(() => {
    vi.useFakeTimers()
    useProviderStore.setState({ byId: { ...originalProviders, netease: { enabled: true, auth: 'authenticated' } } })
    usePlayerStore.setState({ status: 'paused', loadTrack: vi.fn(async () => {}) })
    setQueue([99], 0, null)
  })

  afterEach(() => {
    stop?.()
    stop = undefined
    usePlayerStore.setState(originalPlayer, true)
    usePlaylistStore.setState(originalQueue, true)
    useProviderStore.setState({ byId: originalProviders })
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('点播成功才更换队列，心动无红心时保留现有队列', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({ tracks: [], noLikes: true }).mockResolvedValueOnce({ tracks: [song(1), song(2)] })
    expect(await startNeteaseListeningMode('heartbeat')).toBe('no-likes')
    expect(ids()).toEqual([99])
    expect(await startNeteaseListeningMode('roam')).toBe('started')
    expect(ids()).toEqual([1, 2])
    expect(neteaseListeningMode(usePlaylistStore.getState().queueContextId, account())).toBe('roam')
    expect(usePlayerStore.getState().loadTrack).toHaveBeenCalledWith(song(1), expect.objectContaining({ contextId: expect.any(String) }))
  })

  it('带着预取的曲目开播时不再请求，首曲即预取的第一首', async () => {
    const get = vi.spyOn(api, 'get')
    expect(await startNeteaseListeningMode('roam', [song(7), song(8)])).toBe('started')
    expect(get).not.toHaveBeenCalled()
    expect(ids()).toEqual([7, 8])
    expect(usePlayerStore.getState().loadTrack).toHaveBeenCalledWith(song(7), expect.anything())
  })

  it('预取内容不是网易曲目时忽略，改为现场请求', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValueOnce({ tracks: [song(1)] })
    expect(await startNeteaseListeningMode('roam', [{ ...song(5), source: 'qq' }])).toBe('started')
    expect(get).toHaveBeenCalledTimes(1)
    expect(ids()).toEqual([1])
  })

  it('较早的模式请求不会抢占用户后来发起的普通播放', async () => {
    let resolve!: (value: { tracks: Track[] }) => void
    vi.spyOn(api, 'get').mockImplementation(() => new Promise(done => { resolve = done }))
    const pending = startNeteaseListeningMode('heartbeat')
    beginPlaybackIntent()
    setQueue([100], 0, '普通歌单')
    resolve({ tracks: [song(1)] })
    expect(await pending).toBe('cancelled')
    expect(ids()).toEqual([100])
  })

  it('后台只在即将播完时补货，重复歌曲不加进队列', async () => {
    const load = vi.spyOn(api, 'get').mockResolvedValue({ tracks: [song(5), song(6), song(6), song(7)] })
    stop = initNeteaseListeningModes()
    usePlayerStore.setState({ status: 'playing' })
    setQueue([1, 2, 3, 4, 5], 0)
    expect(load).not.toHaveBeenCalled()
    usePlaylistStore.setState({ queueIndex: 2 })
    usePlaylistStore.setState({ queueIndex: 3 })
    expect(load).toHaveBeenCalledOnce()
    expect(load).toHaveBeenCalledWith('/api/netease/listening-modes/tracks', { mode: 'roam', exclude: '1,2,3,4,5' }, expect.anything())
    await flush()
    expect(ids()).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(usePlaylistStore.getState().queueIndex).toBe(3)
  })

  it('换账号会停止旧模式并丢弃在途结果', async () => {
    let resolve!: (value: { tracks: Track[] }) => void
    const load = vi.spyOn(api, 'get').mockImplementation(() => new Promise(done => { resolve = done }))
    stop = initNeteaseListeningModes()
    usePlayerStore.setState({ status: 'playing' })
    setQueue([1, 2], 0, context('heartbeat'))
    expect(load).toHaveBeenCalledOnce()
    advanceProviderAccountSession('netease')
    useProviderStore.setState({ byId: { ...useProviderStore.getState().byId } })
    resolve({ tracks: [song(3)] })
    await flush()
    expect(ids()).toEqual([1, 2])
    expect(usePlaylistStore.getState().queueContextId).toBeNull()
  })

  it('删除队尾后补货，切入刷歌时取消补货，回到原模式后恢复', async () => {
    let resolve!: (value: { tracks: Track[] }) => void
    const load = vi.spyOn(api, 'get')
      .mockImplementationOnce(() => new Promise(done => { resolve = done }))
      .mockResolvedValueOnce({ tracks: [song(6), song(7)] })
    stop = initNeteaseListeningModes()
    usePlayerStore.setState({ status: 'playing' })
    setQueue([1, 2, 3, 4], 0)
    expect(load).not.toHaveBeenCalled()
    usePlaylistStore.getState().removeQueueItem(3)
    expect(load).toHaveBeenCalledOnce()
    usePlayerStore.setState({ contextId: 'shuange:88' })
    resolve({ tracks: [song(5)] })
    await flush()
    expect(ids()).toEqual([1, 2, 3])
    usePlayerStore.setState({ contextId: context() })
    await flush()
    expect(ids()).toEqual([1, 2, 3, 6, 7])
  })

  it('暂时无新歌时保留单曲，播放中稍后自动重试', async () => {
    const load = vi.spyOn(api, 'get').mockResolvedValueOnce({ tracks: [] }).mockResolvedValueOnce({ tracks: [song(2)] })
    stop = initNeteaseListeningModes()
    usePlayerStore.setState({ status: 'playing' })
    setQueue([1], 0)
    await flush()
    expect(ids()).toEqual([1])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(load).toHaveBeenCalledTimes(2)
    expect(ids()).toEqual([1, 2])
  })
})
