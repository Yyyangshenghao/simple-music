import { afterEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ cleanup: undefined as (() => void) | undefined }))
vi.mock('../stores/player', async () => {
  const { create } = await import('zustand')
  return { usePlayerStore: create(() => ({ currentTrack: null, status: 'idle', volume: 0.5, position: 0, rate: 1 })) }
})
vi.mock('../stores/playlist', async () => {
  const { create } = await import('zustand')
  return { usePlaylistStore: create(() => ({ queue: [] })) }
})
vi.mock('../stores/likes', async () => {
  const { create } = await import('zustand')
  const store = create(() => ({
    likedByKey: {} as Record<string, boolean>, revision: 0,
    supports: (track: { source: string } | null) => track?.source === 'qq',
    ensureChecked: vi.fn(async () => {}),
  }))
  return { useLikesStore: store, likeKeyOf: (track: { source: string; id: unknown }) => `${track.source}:${String(track.id)}` }
})
import { usePlayerStore } from '../stores/player'
import { useVisualStore } from '../stores/visual'
import { useLikesStore } from '../stores/likes'
import { initTraySync } from './tray-sync'

afterEach(() => { h.cleanup?.(); vi.unstubAllGlobals() })

it('后台托盘只同步控制状态，高频播放进度不产生推送，卸载释放订阅', () => {
  const update = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('window', { desktop: { updateTrayPlayback: update } })
  h.cleanup = initTraySync()
  expect(initTraySync()).toBe(h.cleanup)
  expect(update).toHaveBeenCalledOnce()
  for (let position = 1; position <= 100; position++) usePlayerStore.setState({ position })
  expect(update).toHaveBeenCalledOnce()
  usePlayerStore.setState({ status: 'playing' })
  usePlayerStore.setState({ volume: 0.7 })
  const visual = useVisualStore.getState().fx
  useVisualStore.setState({ fx: { ...visual, desktopLyrics: !visual.desktopLyrics } })
  expect(update).toHaveBeenCalledTimes(4)
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ volume: 0.7, playing: true }))
  h.cleanup?.()
  usePlayerStore.setState({ volume: 0.8 })
  expect(update).toHaveBeenCalledTimes(4)
  useVisualStore.setState({ fx: visual })
})

it('托盘小播放器：跳转进度立即推送快照，播放中按真实时间前进的进度不推送', () => {
  vi.useFakeTimers()
  const update = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('window', { desktop: { updateTrayPlayback: update } })
  usePlayerStore.setState({ status: 'playing', position: 0, volume: 0.5 })
  h.cleanup = initTraySync()
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ position: 0, trayPlayer: true }))
  for (let step = 1; step <= 40; step++) {
    vi.advanceTimersByTime(250)
    usePlayerStore.setState({ position: step / 4 })
  }
  expect(update).toHaveBeenCalledOnce()
  usePlayerStore.setState({ position: 60 })
  expect(update).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ position: 60, positionAt: Date.now() }))
  vi.useRealTimers()
})

it('倍速播放：快照带上倍速，按倍速正常前进的进度不推送', () => {
  vi.useFakeTimers()
  const update = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('window', { desktop: { updateTrayPlayback: update } })
  usePlayerStore.setState({ status: 'playing', position: 0, rate: 1 })
  h.cleanup = initTraySync()
  usePlayerStore.setState({ rate: 2 })
  expect(update).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ rate: 2 }))
  for (let step = 1; step <= 40; step++) {
    vi.advanceTimersByTime(250)
    usePlayerStore.setState({ position: step / 2 })
  }
  expect(update).toHaveBeenCalledTimes(2)
  usePlayerStore.setState({ rate: 1 })
  vi.useRealTimers()
})

it('托盘小播放器：红心状态跟随当前曲目，首次遇到时补查', () => {
  const update = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('window', { desktop: { updateTrayPlayback: update } })
  const track = { source: 'qq', id: 7, name: '歌曲', artist: '歌手' }
  usePlayerStore.setState({ currentTrack: track as never, status: 'paused', position: 0 })
  h.cleanup = initTraySync()
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ likeable: true, liked: false }))
  expect(useLikesStore.getState().ensureChecked).toHaveBeenCalledWith(track)
  useLikesStore.setState({ likedByKey: { 'qq:7': true } })
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ liked: true }))
  usePlayerStore.setState({ currentTrack: { ...track, source: 'local' } as never })
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ likeable: false, liked: false }))
  usePlayerStore.setState({ currentTrack: null, status: 'idle' })
})

it('小幅拖动进度也立即推送，不等累计偏差', () => {
  const update = vi.fn(async () => ({ ok: true }))
  vi.stubGlobal('window', { desktop: { updateTrayPlayback: update } })
  usePlayerStore.setState({ status: 'paused', position: 10, seekRevision: 0 })
  h.cleanup = initTraySync()
  usePlayerStore.setState({ position: 11, seekRevision: 1 })
  expect(update).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ position: 11, seekLocked: false, clipEnd: 0 }))
})
