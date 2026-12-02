import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  tick: vi.fn(),
  lyricPosition: 0,
}))

vi.mock('../stores/player', async () => {
  const { create } = await import('zustand')
  return { usePlayerStore: create(() => ({
    status: 'idle',
    position: 0,
    currentTrack: null,
    playbackTransport: null,
    _lyricPosition: () => harness.lyricPosition,
  })) }
})
vi.mock('../stores/lyrics', async () => {
  const { useLyricsStore } = await vi.importActual<typeof import('../stores/lyrics')>('../stores/lyrics')
  harness.tick.mockImplementation(useLyricsStore.getState().tick)
  useLyricsStore.setState({ tick: harness.tick })
  return { useLyricsStore }
})

import { usePlayerStore } from '../stores/player'
import { useLyricsStore } from '../stores/lyrics'
import { initLyricsClock } from './lyrics-clock'
import { useGameModeStore } from '../stores/game-mode'
import { useSettingsStore } from '../stores/settings'
import { useVisualStore } from '../stores/visual'

let stopClock: (() => void) | undefined

describe('歌词时钟调度', () => {
  it('运行中切换游戏/桌面歌词会替换频率，重复启动不增加订阅或时钟', () => {
    usePlayerStore.setState({ playbackTransport: 'musickit', status: 'playing' })
    stopClock = initLyricsClock()
    expect(initLyricsClock()).toBe(stopClock)
    harness.tick.mockClear()
    vi.advanceTimersByTime(1000)
    expect(harness.tick).toHaveBeenCalledTimes(20)
    useGameModeStore.setState({ enabled: true })
    expect(vi.getTimerCount()).toBe(0)
    harness.tick.mockClear()
    usePlayerStore.setState({ position: 8 })
    expect(harness.tick).not.toHaveBeenCalled()
    useVisualStore.getState().updateFx({ desktopLyrics: true })
    expect(vi.getTimerCount()).toBe(1)
    harness.tick.mockClear()
    vi.advanceTimersByTime(1000)
    expect(harness.tick).toHaveBeenCalledTimes(20)
    useGameModeStore.setState({ enabled: false })
    expect(vi.getTimerCount()).toBe(1)
    harness.tick.mockClear()
    vi.advanceTimersByTime(1000)
    expect(harness.tick).toHaveBeenCalledTimes(20)
    stopClock()
    stopClock()
    useVisualStore.getState().updateFx({ desktopLyrics: false })
    useGameModeStore.setState({ enabled: true })
    expect(vi.getTimerCount()).toBe(0)
  })
  it('纯播放模式不运行歌词时钟，也不订阅播放位置', () => {
    usePlayerStore.setState({ playbackTransport: 'musickit', status: 'playing' })
    useGameModeStore.setState({ enabled: true })
    stopClock = initLyricsClock()
    usePlayerStore.setState({ position: 8 })
    vi.advanceTimersByTime(1000)
    expect(harness.tick).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('游戏模式开着桌面歌词或迷你条时按正常频率走时', () => {
    usePlayerStore.setState({ playbackTransport: 'musickit', status: 'playing' })
    useGameModeStore.setState({ enabled: true })
    useVisualStore.getState().updateFx({ desktopLyrics: true })
    stopClock = initLyricsClock()
    harness.tick.mockClear()
    harness.lyricPosition = 5
    vi.advanceTimersByTime(1000)
    expect(harness.tick).toHaveBeenCalledTimes(20)
    expect(harness.tick).toHaveBeenLastCalledWith(5)
    useVisualStore.getState().updateFx({ desktopLyrics: false })
    expect(vi.getTimerCount()).toBe(0)
    useSettingsStore.setState({ miniPlayerEnabled: true })
    expect(vi.getTimerCount()).toBe(1)
    useSettingsStore.setState({ miniPlayerEnabled: false })
  })
  beforeEach(() => {
    vi.useFakeTimers()
    useGameModeStore.setState({ enabled: false })
    useVisualStore.getState().updateFx({ desktopLyrics: false })
    harness.lyricPosition = 0
    useLyricsStore.getState().setLines([])
    useLyricsStore.getState().setWordLines([])
    harness.tick.mockClear()
    usePlayerStore.setState({ status: 'idle', position: 0, playbackTransport: null, currentTrack: null })
  })

  afterEach(() => {
    stopClock?.()
    stopClock = undefined
    vi.useRealTimers()
  })

  it('普通播放和空闲状态不创建定时器，位置变化仍更新歌词', () => {
    stopClock = initLyricsClock()
    expect(vi.getTimerCount()).toBe(0)
    usePlayerStore.setState({ playbackTransport: 'online', status: 'playing', position: 3 })
    expect(harness.tick).toHaveBeenLastCalledWith(3)
    expect(vi.getTimerCount()).toBe(0)
    usePlayerStore.setState({ position: 1 })
    expect(harness.tick).toHaveBeenLastCalledWith(1)
  })

  it('MusicKit 播放才运行连续时钟，暂停后停止，恢复时只有一个时钟', () => {
    usePlayerStore.setState({ playbackTransport: 'musickit', status: 'playing' })
    stopClock = initLyricsClock()
    expect(vi.getTimerCount()).toBe(1)
    harness.lyricPosition = 3.25
    vi.advanceTimersByTime(50)
    expect(harness.tick).toHaveBeenLastCalledWith(3.25)

    usePlayerStore.setState({ status: 'paused' })
    expect(vi.getTimerCount()).toBe(0)
    const calls = harness.tick.mock.calls.length
    vi.advanceTimersByTime(500)
    expect(harness.tick).toHaveBeenCalledTimes(calls)

    usePlayerStore.setState({ status: 'playing' })
    usePlayerStore.setState({ volume: 0.5 })
    expect(vi.getTimerCount()).toBe(1)
    harness.lyricPosition = 4.5
    vi.advanceTimersByTime(50)
    expect(harness.tick).toHaveBeenLastCalledWith(4.5)
  })

  it('暂停时前后拖动立即更新歌词，无需等待时钟', () => {
    usePlayerStore.setState({ playbackTransport: 'musickit', status: 'paused' })
    stopClock = initLyricsClock()
    harness.lyricPosition = 80
    usePlayerStore.setState({ position: 80 })
    expect(harness.tick).toHaveBeenLastCalledWith(80)
    harness.lyricPosition = 2
    usePlayerStore.setState({ position: 2 })
    expect(harness.tick).toHaveBeenLastCalledWith(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['idle', 'loading'] as const)('MusicKit 进入 %s 时停止连续时钟', status => {
    usePlayerStore.setState({ playbackTransport: 'musickit', status: 'playing' })
    stopClock = initLyricsClock()
    expect(vi.getTimerCount()).toBe(1)
    usePlayerStore.setState({ status })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('暂停时调整同步偏移立即更新行索引和进度，同值与卸载后不更新', () => {
    useLyricsStore.getState().setLines([{ time: 1, text: '第一行' }, { time: 3, text: '第二行' }])
    useLyricsStore.getState().setWordLines([
      { time: 1, durationMs: 2000, words: [{ text: '第一行', startMs: 0 }] },
      { time: 3, durationMs: 2000, words: [{ text: '第二行', startMs: 0 }] },
    ])
    harness.lyricPosition = 2.5
    usePlayerStore.setState({ playbackTransport: 'musickit', status: 'paused', position: 2.5 })
    stopClock = initLyricsClock()
    expect(useLyricsStore.getState()).toMatchObject({ currentIndex: 0, currentCharProgress: 0.75 })
    harness.tick.mockClear()
    useLyricsStore.getState().setOffsetSec(1)
    expect(useLyricsStore.getState()).toMatchObject({ currentIndex: 1, currentCharProgress: 0.25 })
    expect(harness.tick).toHaveBeenCalledTimes(1)
    useLyricsStore.getState().setOffsetSec(1)
    expect(harness.tick).toHaveBeenCalledTimes(1)
    useLyricsStore.getState().setOffsetSec(-1)
    expect(useLyricsStore.getState()).toMatchObject({ currentIndex: 0, currentCharProgress: 0.25 })
    expect(harness.tick).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    stopClock?.()
    useLyricsStore.getState().setOffsetSec(0)
    expect(harness.tick).toHaveBeenCalledTimes(2)
  })

  it('切换传输立即采用对应位置，退出 MusicKit 或卸载时释放时钟', () => {
    usePlayerStore.setState({ playbackTransport: 'online', status: 'playing', position: 8 })
    stopClock = initLyricsClock()
    harness.lyricPosition = 11.5
    usePlayerStore.setState({ playbackTransport: 'musickit' })
    expect(harness.tick).toHaveBeenLastCalledWith(11.5)
    expect(vi.getTimerCount()).toBe(1)
    usePlayerStore.setState({ playbackTransport: 'offline' })
    expect(harness.tick).toHaveBeenLastCalledWith(8)
    expect(vi.getTimerCount()).toBe(0)
    usePlayerStore.setState({ playbackTransport: 'musickit' })
    stopClock?.()
    expect(vi.getTimerCount()).toBe(0)
    const calls = harness.tick.mock.calls.length
    usePlayerStore.setState({ position: 30 })
    vi.advanceTimersByTime(100)
    expect(harness.tick).toHaveBeenCalledTimes(calls)
  })

  it('普通音频在下一句开始时立即换句，不等 timeupdate；暂停后不再定时', () => {
    let engineTime = 9.6
    useLyricsStore.getState().setLines([{ time: 5, text: '第一行' }, { time: 10, text: '第二行' }, { time: 20, text: '第三行' }])
    usePlayerStore.setState({ playbackTransport: 'online', status: 'playing', position: 9.5, _engine: () => ({ get position() { return engineTime } }) } as never)
    stopClock = initLyricsClock()
    expect(useLyricsStore.getState().currentIndex).toBe(0)
    expect(vi.getTimerCount()).toBe(1)
    engineTime = 10.001
    vi.advanceTimersByTime(401)
    expect(useLyricsStore.getState().currentIndex).toBe(1)
    // 下一句还远，交给后续 timeupdate 再排。
    expect(vi.getTimerCount()).toBe(0)
    engineTime = 19.2
    usePlayerStore.setState({ position: 19.2 })
    expect(vi.getTimerCount()).toBe(1)
    usePlayerStore.setState({ status: 'paused' })
    expect(vi.getTimerCount()).toBe(0)
    usePlayerStore.setState({ _engine: undefined } as never)
  })
})
