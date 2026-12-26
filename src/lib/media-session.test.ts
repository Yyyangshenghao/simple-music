import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../types/domain'

const h = vi.hoisted(() => ({
  stopSettings: vi.fn(), stopPlayer: vi.fn(), enabled: true, play: vi.fn(), pause: vi.fn(), seek: vi.fn(), next: vi.fn(), prev: vi.fn(),
  shuangeActive: false, feedNext: vi.fn(), feedPrev: vi.fn(),
  player: { currentTrack: null as Track | null, duration: 0, position: 0, status: 'idle', rate: 1 },
  onSettings: undefined as ((state: { mediaKeysEnabled: boolean }, previous: { mediaKeysEnabled: boolean }) => void) | undefined,
  onPlayer: undefined as ((state: unknown, prev: unknown) => void) | undefined
}))
vi.mock('../stores/settings', () => ({ SETTINGS_STORAGE_KEY: 'test-settings', useSettingsStore: {
  getState: () => ({ mediaKeysEnabled: h.enabled }), subscribe: (cb: typeof h.onSettings) => { h.onSettings = cb; return h.stopSettings }
} }))
vi.mock('../stores/player', () => ({ usePlayerStore: {
  getState: () => ({ ...h.player, play: h.play, pause: h.pause, seek: h.seek }),
  subscribe: (cb: typeof h.onPlayer) => { h.onPlayer = cb; return h.stopPlayer }
} }))
vi.mock('../stores/playlist', () => ({ usePlaylistStore: { getState: () => ({ next: h.next, prev: h.prev }) } }))
vi.mock('../stores/shuange', () => ({ useShuangeStore: { getState: () => ({ active: h.shuangeActive, next: h.feedNext, prev: h.feedPrev }) } }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  h.enabled = true
  h.shuangeActive = false
  h.player = { currentTrack: null, duration: 0, position: 0, status: 'idle', rate: 1 }
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('系统媒体键开关', () => {
  it('媒体键在刷歌会话中切换 feed，退出后恢复普通队列控制', async () => {
    const handlers = new Map<string, MediaSessionActionHandler>()
    vi.stubGlobal('navigator', { mediaSession: { setPositionState: vi.fn(), setActionHandler: (action: string, handler: MediaSessionActionHandler) => handlers.set(action, handler) } })
    const { initMediaSession } = await import('./media-session')
    initMediaSession()
    h.shuangeActive = true
    handlers.get('nexttrack')?.({ action: 'nexttrack' })
    handlers.get('previoustrack')?.({ action: 'previoustrack' })
    expect(h.feedNext).toHaveBeenCalledOnce()
    expect(h.feedPrev).toHaveBeenCalledOnce()
    expect(h.next).not.toHaveBeenCalled()
    expect(h.prev).not.toHaveBeenCalled()
    h.shuangeActive = false
    handlers.get('nexttrack')?.({ action: 'nexttrack' })
    expect(h.next).toHaveBeenCalledOnce()
  })
  it('播放/切歌/定位/停止沿用播放器动作，关闭后阻止媒体键和默认 HTML audio 控制', async () => {
    const handlers = new Map<string, MediaSessionActionHandler>()
    const ms = { metadata: null, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: vi.fn((action, handler) => handlers.set(action, handler)) }
    vi.stubGlobal('navigator', { mediaSession: ms })
    const { initMediaSession } = await import('./media-session')
    initMediaSession()
    handlers.get('play')?.({ action: 'play' })
    handlers.get('nexttrack')?.({ action: 'nexttrack' })
    handlers.get('seekto')?.({ action: 'seekto', seekTime: 42 })
    handlers.get('stop')?.({ action: 'stop' })
    expect(h.play).toHaveBeenCalledOnce()
    expect(h.next).toHaveBeenCalledOnce()
    expect(h.seek.mock.calls).toEqual([[42], [0]])
    expect(h.pause).toHaveBeenCalledOnce()
    h.enabled = false
    h.onSettings?.({ mediaKeysEnabled: false }, { mediaKeysEnabled: true })
    handlers.get('play')?.({ action: 'play' })
    expect(h.play).toHaveBeenCalledOnce()
    expect(ms.playbackState).toBe('none')
    expect(handlers.get('play')).toBeTypeOf('function')
    h.enabled = true
    h.onSettings?.({ mediaKeysEnabled: true }, { mediaKeysEnabled: false })
    handlers.get('play')?.({ action: 'play' })
    expect(h.play).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })

  it('重复初始化只注册一组媒体动作；释放解除监听，迟到动作不能操作播放器', async () => {
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>()
    const ms = { metadata: null, playbackState: 'none', setPositionState: vi.fn(),
      setActionHandler: vi.fn((action, handler) => handlers.set(action, handler)) }
    vi.stubGlobal('navigator', { mediaSession: ms })
    const { initMediaSession } = await import('./media-session')
    const stop = initMediaSession()
    expect(initMediaSession()).toBe(stop)
    const registrations = ms.setActionHandler.mock.calls.length
    const stalePlay = handlers.get('play')!
    stop()
    stop()
    expect(h.stopSettings).toHaveBeenCalledOnce()
    expect(h.stopPlayer).toHaveBeenCalledOnce()
    expect(ms.setActionHandler).toHaveBeenCalledTimes(registrations * 2)
    expect(handlers.get('play')).toBeNull()
    stalePlay({ action: 'play' })
    expect(h.play).not.toHaveBeenCalled()
  })

  it('刚暂停后连续定位立即更新系统进度，不被播放进度的一秒节流丢弃', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
    h.player = { currentTrack: { id: 1, name: '歌曲', artist: '歌手' } as Track, duration: 180, position: 30, status: 'playing', rate: 1 }
    const ms = { metadata: null, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: ms })
    vi.stubGlobal('MediaMetadata', class { constructor(public data: unknown) {} })
    const { initMediaSession } = await import('./media-session')
    const stop = initMediaSession()
    let previous = h.player
    h.player = { ...h.player, status: 'paused' }
    h.onPlayer?.(h.player, previous)
    for (const position of [42, 55]) {
      previous = h.player
      h.player = { ...h.player, position }
      h.onPlayer?.(h.player, previous)
      expect(ms.setPositionState).toHaveBeenLastCalledWith({ duration: 180, position, playbackRate: 1 })
    }
    expect(ms.playbackState).toBe('paused')
    stop()
  })

  it('暂停时修改倍速立即更新系统时钟，正常播放进度仍按一秒同步', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
    h.player = { currentTrack: { id: 1, name: '歌曲', artist: '歌手' } as Track, duration: 180, position: 30, status: 'paused', rate: 1 }
    const ms = { metadata: null, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: ms })
    vi.stubGlobal('MediaMetadata', class { constructor(public data: unknown) {} })
    const { initMediaSession } = await import('./media-session')
    const stop = initMediaSession()
    let previous = h.player
    h.player = { ...h.player, rate: 2 }
    h.onPlayer?.(h.player, previous)
    expect(ms.setPositionState).toHaveBeenLastCalledWith({ duration: 180, position: 30, playbackRate: 2 })
    previous = h.player
    h.player = { ...h.player, status: 'playing' }
    h.onPlayer?.(h.player, previous)
    ms.setPositionState.mockClear()
    previous = h.player
    h.player = { ...h.player, position: 31 }
    h.onPlayer?.(h.player, previous)
    expect(ms.setPositionState).not.toHaveBeenCalled()
    vi.setSystemTime(11000)
    previous = h.player
    h.player = { ...h.player, position: 32 }
    h.onPlayer?.(h.player, previous)
    expect(ms.setPositionState).toHaveBeenLastCalledWith({ duration: 180, position: 32, playbackRate: 2 })
    stop()
  })

  it('播放后清空队列时清除系统曲目信息、播放状态与旧进度', async () => {
    const track = { provider: 'netease', source: 'netease', type: 'track', id: 1, name: '晴天', artist: '周杰伦', artists: [] } as Track
    h.player = { currentTrack: track, duration: 180, position: 30, status: 'playing', rate: 1 }
    const ms = { metadata: null, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: ms })
    vi.stubGlobal('MediaMetadata', class { constructor(public data: unknown) {} })
    const { initMediaSession } = await import('./media-session')
    initMediaSession()
    expect(ms.playbackState).toBe('playing')
    expect(ms.setPositionState).toHaveBeenLastCalledWith({ duration: 180, position: 30, playbackRate: 1 })

    const previous = h.player
    h.player = { ...h.player, currentTrack: null, duration: 0, position: 0, status: 'idle' }
    h.onPlayer?.(h.player, previous)

    expect(ms.metadata).toBeNull()
    expect(ms.playbackState).toBe('none')
    expect(ms.setPositionState).toHaveBeenLastCalledWith()
  })

  it('新曲目时长尚未到达时也同步播放状态并清除旧进度', async () => {
    h.player = { currentTrack: { id: 1, name: '歌曲', artist: '歌手' } as Track, duration: 180, position: 30, status: 'playing', rate: 1 }
    const ms = { metadata: null, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: ms })
    vi.stubGlobal('MediaMetadata', class { constructor(public data: unknown) {} })
    const { initMediaSession } = await import('./media-session')
    initMediaSession()
    const previous = h.player
    h.player = { ...h.player, duration: 0, position: 0, status: 'paused' }
    h.onPlayer?.(h.player, previous)
    expect(ms.playbackState).toBe('paused')
    expect(ms.setPositionState).toHaveBeenLastCalledWith()
  })

  it('识别结果更新系统歌名歌手，即使视频和专辑封面相同', async () => {
    const video: Track = { provider: 'bilibili', source: 'bilibili', type: 'song', id: 'BV1BZbSzZEGT',
      name: '周杰伦 - 晴天', artist: '上传账号', artists: [], duration: 240_000, cover: 'https://example.com/same.jpg' }
    const matched: Track = { ...video, provider: 'netease', source: 'netease', id: 186016,
      name: '晴天', artist: '周杰伦', album: '叶惠美' }
    h.player = { currentTrack: video, duration: 240, position: 30, status: 'playing', rate: 1 }
    const ms = { metadata: null as { data: unknown } | null, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: ms })
    vi.stubGlobal('MediaMetadata', class { constructor(public data: unknown) {} })
    const { useBilibiliCoverStore } = await import('../stores/bilibili-covers')
    useBilibiliCoverStore.setState({ entries: {} })
    const { initMediaSession } = await import('./media-session')
    const stop = initMediaSession()
    useBilibiliCoverStore.getState().rememberIdentity(video, matched)
    expect(ms.metadata?.data).toMatchObject({ title: '晴天', artist: '周杰伦', album: '叶惠美' })
    expect(h.player.currentTrack).toBe(video)
    stop()
  })
  it('系统媒体封面按小图请求，不让播放宿主解码原图', async () => {
    const track: Track = { provider: 'netease', source: 'netease', type: 'song', id: 1, name: '晴天', artist: '周杰伦', artists: [],
      duration: 240_000, cover: 'https://p1.music.126.net/a/1.jpg' }
    h.player = { currentTrack: track, duration: 240, position: 0, status: 'playing', rate: 1 }
    const ms = { metadata: null as { data: { artwork: Array<{ src: string; sizes: string }> } } | null, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: ms })
    vi.stubGlobal('MediaMetadata', class { constructor(public data: unknown) {} })
    const { initMediaSession } = await import('./media-session')
    const stop = initMediaSession()
    expect(ms.metadata?.data.artwork).toEqual([{ src: 'https://p1.music.126.net/a/1.jpg?param=512y512', sizes: '512x512' }])
    stop()
  })
  it('系统媒体封面取不到时换备用地址；切歌后旧封面的结果不再生效', async () => {
    const song = (id: number): Track => ({ provider: 'netease', source: 'netease', type: 'song', id, name: `歌${id}`, artist: '', artists: [], cover: `https://p4.music.126.net/a/${id}.jpg` })
    h.player = { currentTrack: song(1), duration: 240, position: 0, status: 'playing', rate: 1 }
    const images: Array<{ src: string; onload: (() => void) | null; onerror: (() => void) | null }> = []
    vi.stubGlobal('Image', class { src = ''; onload = null; onerror = null; constructor() { images.push(this) } })
    const ms = { metadata: null as { data: { title: string; artwork: Array<{ src: string }> } } | null, playbackState: 'none', setPositionState: vi.fn(), setActionHandler: vi.fn() }
    vi.stubGlobal('navigator', { mediaSession: ms })
    vi.stubGlobal('MediaMetadata', class { constructor(public data: unknown) {} })
    const { initMediaSession } = await import('./media-session')
    const stop = initMediaSession()
    images[0].onerror!()
    images[0].onload!()
    expect(ms.metadata?.data).toMatchObject({ title: '歌1', artwork: [{ src: 'https://p1.music.126.net/a/1.jpg?param=512y512' }] })
    const previous = { ...h.player }
    h.player = { ...h.player, currentTrack: song(2) }
    h.onPlayer!(h.player, previous)
    expect(images[0].onload).toBeNull()
    expect(ms.metadata?.data.title).toBe('歌2')
    stop()
    expect(images[1].onload).toBeNull()
  })
})

it('系统快进和快退遵守歌曲时长与系统指定的步长', async () => {
  const handlers = new Map<string, MediaSessionActionHandler>()
  vi.stubGlobal('navigator', { mediaSession: {
    setPositionState: vi.fn(),
    setActionHandler: (action: string, handler: MediaSessionActionHandler) => handlers.set(action, handler)
  } })
  const { initMediaSession } = await import('./media-session')
  const stop = initMediaSession()
  Object.assign(h.player, { currentTrack: { name: 'Test' }, position: 4, duration: 12 })
  handlers.get('seekbackward')?.({ action: 'seekbackward' })
  handlers.get('seekforward')?.({ action: 'seekforward', seekOffset: 3 })
  handlers.get('seekforward')?.({ action: 'seekforward' })
  expect(h.seek.mock.calls).toEqual([[0], [7], [12]])
  stop()
})
