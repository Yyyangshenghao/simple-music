import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArtistInfo, Track } from '../types/domain'

const h = vi.hoisted(() => ({ page: vi.fn(), related: vi.fn(), resolve: vi.fn() }))
vi.mock('./service-registry', async importOriginal => ({
  ...await importOriginal<typeof import('./service-registry')>(),
  serviceFor: () => ({ getArtistSongsPage: h.page }),
}))
vi.mock('./artist-discovery', async importOriginal => ({
  ...await importOriginal<typeof import('./artist-discovery')>(),
  relatedArtists: h.related, resolveArtist: h.resolve,
}))
vi.mock('../stores/providers', async importOriginal => ({
  ...await importOriginal<typeof import('../stores/providers')>(),
  isProviderParticipating: () => true,
}))

import { usePlayerStore } from '../stores/player'
import { usePlaylistStore } from '../stores/playlist'
import { useRoamRadioStore } from '../stores/roam-radio'
import { useSettingsStore } from '../stores/settings'
import { initRoamRadio } from './roam-radio'
import { isRoamContext } from './roam-radio-context'

const artist = (name: string) => ({ id: name, name, source: 'qq', avatar: 'x' }) as ArtistInfo
const song = (name: string, index: number) => ({ id: `${name}-${index}`, source: 'qq', provider: 'qq', type: 'song', name: `${name}的歌${index}`, artist: name, artists: [{ name }], duration: 200_000 }) as unknown as Track
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(resolve => setTimeout(resolve)) }
const queue = () => usePlaylistStore.getState().queue
const names = () => new Set(queue().map(track => track.artist))

describe('漫游连续播放', () => {
  let stop: () => void
  const loadTrack = vi.fn(async (track: Track) => { usePlayerStore.setState({ currentTrack: track, status: 'playing', position: 0 }) })
  const pause = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    h.page.mockImplementation(async (id: string, offset: number) => ({ songs: Array.from({ length: 50 }, (_, i) => song(id, offset + i)), nextOffset: offset + 50, hasMore: offset < 100 }))
    h.related.mockResolvedValue([{ name: '客人' }])
    h.resolve.mockResolvedValue(artist('客人'))
    usePlayerStore.setState({ currentTrack: null, status: 'idle', position: 0, loadTrack, pause } as never)
    usePlaylistStore.setState({ queue: [], queueIndex: -1, queueContextId: null, shuffleOrder: [] })
    useRoamRadioStore.setState({ artists: [], related: false, starting: false, error: null })
    useSettingsStore.setState({ playMode: 'order' } as never)
    stop = initRoamRadio()
  })
  afterEach(() => { stop(); useRoamRadioStore.getState().stop(); vi.useRealTimers() })

  it('选完歌手直接开播，只放选中的人', async () => {
    useRoamRadioStore.getState().start([artist('甲'), artist('乙')])
    expect(useRoamRadioStore.getState().starting).toBe(true)
    await flush()
    expect(queue()).toHaveLength(12)
    expect(names()).toEqual(new Set(['甲', '乙']))
    expect(isRoamContext(usePlaylistStore.getState().queueContextId)).toBe(true)
    expect(loadTrack).toHaveBeenCalledTimes(1)
    expect(useRoamRadioStore.getState().starting).toBe(false)
  })

  it('快播完时自动续上，不重复', async () => {
    useRoamRadioStore.getState().start([artist('甲'), artist('乙')])
    await flush()
    usePlaylistStore.getState().playAt(8)
    await flush()
    expect(queue()).toHaveLength(24)
    expect(new Set(queue().map(track => track.id)).size).toBe(24)
  })

  it('一位歌手取不到歌就用其他人的；全都取不到时说明原因', async () => {
    const normal = h.page.getMockImplementation()!
    h.page.mockImplementation(async (id: string, offset: number) => { if (id === '丙') throw new Error('x'); return normal(id, offset) })
    useRoamRadioStore.getState().start([artist('丙'), artist('丁')])
    await flush()
    expect(names()).toEqual(new Set(['丁']))
    h.page.mockRejectedValue(new Error('x'))
    useRoamRadioStore.getState().start([artist('戊')])
    await flush()
    expect(useRoamRadioStore.getState().error).toContain('暂时取不到')
    expect(names()).toEqual(new Set(['丁']))
  })

  it('等待期间用户放了别的歌，不抢播放', async () => {
    useRoamRadioStore.getState().start([artist('己')])
    usePlaylistStore.getState().setQueue([song('别人', 1)], 0, 'playlist')
    await flush()
    expect(names()).toEqual(new Set(['别人']))
    expect(useRoamRadioStore.getState().starting).toBe(false)
  })

  it('相近歌手开关立即作用于还没放的歌，保留用户自己加的歌', async () => {
    useRoamRadioStore.getState().start([artist('甲'), artist('乙')])
    await flush()
    usePlaylistStore.getState().addToQueue(song('自选', 1))
    useRoamRadioStore.getState().setRelated(true)
    await flush()
    expect(names()).toEqual(new Set(['甲', '乙', '自选', '客人']))
    useRoamRadioStore.getState().setRelated(false)
    await flush()
    expect(names()).toEqual(new Set(['甲', '乙', '自选']))
    expect(usePlaylistStore.getState().queueIndex).toBe(0)
  })

  it('停止后暂停、保留队列，不再续歌', async () => {
    useRoamRadioStore.getState().start([artist('甲')])
    await flush()
    useRoamRadioStore.getState().stop()
    expect(pause).toHaveBeenCalled()
    usePlaylistStore.getState().playAt(11)
    await flush()
    expect(queue()).toHaveLength(12)
  })

  it('放不了的歌自动换下一首；主动停止和普通队列不受影响', async () => {
    useRoamRadioStore.getState().start([artist('甲')])
    await flush()
    vi.useFakeTimers()
    usePlayerStore.setState({ status: 'loading' })
    usePlayerStore.setState({ status: 'idle' })
    vi.advanceTimersByTime(1600)
    expect(usePlaylistStore.getState().queueIndex).toBe(1)
    usePlaylistStore.setState({ queueContextId: 'playlist' })
    usePlayerStore.setState({ status: 'idle' })
    vi.advanceTimersByTime(1600)
    expect(usePlaylistStore.getState().queueIndex).toBe(1)
  })

  it('单曲循环时改为顺序播放', async () => {
    useSettingsStore.setState({ playMode: 'one' } as never)
    useRoamRadioStore.getState().start([artist('甲')])
    await flush()
    expect(useSettingsStore.getState().playMode).toBe('order')
  })
})
