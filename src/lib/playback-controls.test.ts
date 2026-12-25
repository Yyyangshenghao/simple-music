import { afterEach, expect, it, vi } from 'vitest'
import type { Track } from '../types/domain'

vi.mock('../stores/player', async () => {
  const { create } = await import('zustand')
  const usePlayerStore = create((set) => ({
    currentTrack: null, position: 0, volume: 0.8, quality: 'lossless', status: 'paused', contextId: null,
    pause: () => set({ status: 'paused' }),
    setVolume: (volume: number) => set({ volume }),
    seek: (position: number) => set({ position }),
    loadTrack: async (track: Track, opts?: { startAt?: number; contextId?: unknown; autoplay?: boolean }) => {
      set({ currentTrack: track, position: opts?.startAt ?? 0, contextId: opts?.contextId ?? null, status: opts?.autoplay === false ? 'paused' : 'playing' })
    },
  }))
  return { usePlayerStore, registerTrackEndedHandler: vi.fn(), registerPlayFromQueueHandler: vi.fn(), registerAutoNextPeek: vi.fn() }
})
vi.mock('./track-preload', () => ({
  preloadTracks: vi.fn(), preloadTrackUrl: vi.fn(async () => {}),
  releasePreloadWindow: vi.fn(), getPreloadedResolution: () => undefined,
}))
vi.mock('./service-registry', () => ({ serviceFor: () => ({
  getDailySongs: async () => ['feed-1', 'feed-2'].map(id => ({ provider: 'netease', source: 'netease', type: 'song', id, name: id, artist: '歌手', artists: [], duration: 180_000 })),
  getLyrics: async () => [],
  getRecommendPlaylists: async () => [],
}) }))

import { usePlayerStore } from '../stores/player'
import { usePlaylistStore } from '../stores/playlist'
import { useProviderStore } from '../stores/providers'
import { useShuangeStore } from '../stores/shuange'
import { __resetShuangeRecommendationProfile } from './shuange-recommendation'
import { playbackClip, seekPlayback, stepPlayback, subscribePlaybackClip } from './playback-controls'

afterEach(() => {
  if (useShuangeStore.getState().active) useShuangeStore.getState().leave()
  vi.restoreAllMocks()
})

it('外部上下首切换真实刷歌会话，保持原队列及退出恢复的断点', async () => {
  __resetShuangeRecommendationProfile()
  useProviderStore.setState({
    playbackOrder: ['netease'],
    byId: { netease: { enabled: true, auth: 'authenticated' }, qq: { enabled: false, auth: 'anonymous' }, apple: { enabled: false, auth: 'anonymous' }, qishui: { enabled: false, auth: 'anonymous' }, kugou: { enabled: false, auth: 'authenticated' }, bilibili: { enabled: false, auth: 'anonymous' } },
  })
  const queue: Track[] = [1, 2].map(id => ({ provider: 'netease', source: 'netease', type: 'song', id, name: String(id), artist: '歌手', artists: [], duration: 180_000 }))
  usePlaylistStore.getState().setQueue(queue, 1, 'original-playlist')
  usePlayerStore.setState({ position: 42, status: 'playing' })
  const originalOrder = usePlaylistStore.getState().shuffleOrder
  await useShuangeStore.getState().enter()
  const feed = useShuangeStore.getState().feed
  stepPlayback(1)
  await vi.waitFor(() => expect(usePlayerStore.getState().currentTrack).toBe(feed[1]))
  stepPlayback(-1)
  await vi.waitFor(() => expect(usePlayerStore.getState().currentTrack).toBe(feed[0]))
  expect(usePlaylistStore.getState()).toMatchObject({ queue, queueIndex: 1, queueContextId: 'original-playlist' })
  expect(usePlaylistStore.getState().shuffleOrder).toBe(originalOrder)
  useShuangeStore.getState().leave()
  expect(usePlayerStore.getState()).toMatchObject({ currentTrack: queue[1], position: 42, status: 'playing' })
  expect(usePlaylistStore.getState()).toMatchObject({ queue, queueIndex: 1, queueContextId: 'original-playlist' })
})

it('刷歌中的外部定位走刷歌入口：片段内保持片段，拖出转为听全曲，换歌途中不响应', () => {
  const offset = { startSec: 60, endSec: 90, kind: 'chorus' as const }
  const track = { provider: 'netease', source: 'netease', type: 'song', id: 'a', name: 'a', artist: '歌手', artists: [], duration: 180_000 } as Track
  usePlayerStore.setState({ currentTrack: track, contextId: 'shuange:a', position: 60, duration: 180 })
  useShuangeStore.setState({ active: true, feed: [track], index: 0, offset, full: false, loading: false })
  const changed = vi.fn()
  const stop = subscribePlaybackClip(changed)
  expect(playbackClip()).toEqual({ clipStart: 60, clipEnd: 90, clipFull: false, seekLocked: false })

  seekPlayback(70)
  expect(usePlayerStore.getState().position).toBe(70)
  expect(useShuangeStore.getState().full).toBe(false)
  expect(changed).not.toHaveBeenCalled()

  seekPlayback(150)
  expect(usePlayerStore.getState().position).toBe(150)
  expect(playbackClip()).toMatchObject({ clipStart: 60, clipFull: true })
  expect(changed).toHaveBeenCalledOnce()

  useShuangeStore.setState({ loading: true })
  seekPlayback(20)
  expect(usePlayerStore.getState().position).toBe(150)
  expect(playbackClip()).toEqual({ clipStart: 0, clipEnd: 0, clipFull: false, seekLocked: true })

  // 刚进入刷歌、旧歌还在播：仍是普通定位。
  usePlayerStore.setState({ contextId: null })
  seekPlayback(20)
  expect(usePlayerStore.getState().position).toBe(20)
  expect(playbackClip().seekLocked).toBe(false)
  stop()
  useShuangeStore.setState({ active: false, feed: [], index: -1, offset: null, loading: false })
})
