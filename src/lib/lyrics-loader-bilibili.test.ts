import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useBilibiliCoverStore } from '../stores/bilibili-covers'
import { usePlayerStore } from '../stores/player'
import { useLyricsSourceStore } from '../stores/lyrics-source'
import { useLyricsStore } from '../stores/lyrics'
import { useSettingsStore } from '../stores/settings'
import { useProviderStore } from '../stores/providers'
import { useGameModeStore } from '../stores/game-mode'
import { advanceProviderAccountSession } from './provider-account-session'
import { initLyricsLoader } from './lyrics-loader'
import type { Track } from '../types/domain'

const h = vi.hoisted(() => ({ query: vi.fn(), identify: vi.fn() }))
vi.mock('./lyrics-source-query', () => ({ queryLyricsSource: h.query, candidateAvailability: () => ({ status: 'idle' }) }))
vi.mock('./bilibili-song-identity', () => ({ resolveBilibiliSongIdentity: h.identify }))

const result = { source: 'netease', main: [{ time: 1, text: '甲乙' }], aligned: [], roma: [], wordLines: [] }
const flush = async () => { for (let index = 0; index < 20; index++) await Promise.resolve() }
const ALL = ['netease', 'qq', 'amll', 'kugou']
const origins = () => h.query.mock.calls.map(call => call[1])
let stop: (() => void) | undefined
beforeEach(() => {
  vi.resetAllMocks()
  h.identify.mockResolvedValue(null)
  useBilibiliCoverStore.setState({ entries: {} })
  usePlayerStore.setState({ currentTrack: {
    id: 'BVtest', source: 'bilibili', provider: 'bilibili', type: 'song',
    name: '周杰伦《晴天》', artist: 'UP', artists: [], duration: 269_000,
  }, resolvedTrack: null })
  useGameModeStore.setState({ enabled: false })
  useLyricsSourceStore.setState({ sourceOrder: ['netease', 'qq', 'amll', 'kugou', 'apple', 'qishui'], remembered: {} })
})
afterEach(() => { stop?.(); stop = undefined })

it('B 站各平台同时查询，首选命中即落定并取消其余', async () => {
  let resolve!: (value: unknown) => void
  h.query.mockImplementation((_track, origin) => origin === 'netease' ? new Promise(done => { resolve = done }) : new Promise(() => {}))
  stop = initLyricsLoader()
  await flush()
  expect(origins()).toEqual(ALL)
  resolve({ status: 'ready', result })
  await flush()
  expect(h.query).toHaveBeenCalledTimes(4)
  expect(h.query.mock.calls.slice(1).every(call => (call[3] as AbortSignal).aborted)).toBe(true)
  expect(useLyricsStore.getState().lines).toBe(result.main)
})

it('首选未命中时按优先级采用下一个来源，不因后面的来源先到而越级', async () => {
  let netease!: (value: unknown) => void
  h.query.mockImplementation((_track, origin) => origin === 'netease' ? new Promise(done => { netease = done })
    : Promise.resolve({ status: 'ready', result: { ...result, source: origin === 'amll' ? 'netease' : origin, main: [{ time: 1, text: origin }] } }))
  stop = initLyricsLoader()
  await flush()
  expect(useLyricsStore.getState().lines).toEqual([])
  netease({ status: 'empty' })
  await flush()
  expect(useLyricsStore.getState().lines[0].text).toBe('qq')
})


it('人工确认歌曲后宿主重新取词，旧歌词不会继续保留', async () => {
  h.query.mockResolvedValueOnce({ status: 'ready', result }).mockResolvedValue({ status: 'ready', result: { ...result, main: [{ time: 1, text: '已确认歌曲的歌词' }] } })
  stop = initLyricsLoader()
  await flush()
  expect(useLyricsStore.getState().lines).toBe(result.main)
  const track = usePlayerStore.getState().currentTrack!
  useBilibiliCoverStore.getState().rememberIdentity(track, {
    id: 'confirmed', source: 'netease', provider: 'netease', type: 'song', name: '晴天',
    artist: '周杰伦', artists: [{ id: 1, name: '周杰伦' }], duration: 269_000,
  }, true)
  await flush()
  expect(origins().filter(origin => origin === 'netease')).toHaveLength(2)
  expect(useLyricsStore.getState().lines[0].text).toBe('已确认歌曲的歌词')
})


it('没有歌词来源顺序且全部平台停用时，B 站仍按系统游客来源查词', async () => {
  useLyricsSourceStore.setState({ sourceOrder: null })
  useSettingsStore.setState({ lyricsGuestSources: { netease: false, qq: false }, lyricsPlatformSources: { netease: false, qq: false, apple: false, qishui: false } })
  const byId = useProviderStore.getState().byId
  useProviderStore.setState({ byId: Object.fromEntries(Object.entries(byId).map(([source, state]) => [source, { ...state, enabled: false, auth: 'anonymous' }])) as typeof byId })
  h.query.mockResolvedValue({ status: 'ready', result })
  stop = initLyricsLoader()
  await flush()
  expect(origins()).toEqual(ALL)
  expect(useLyricsStore.getState().lines).toBe(result.main)
})


it('B 站系统游客查询不会因无关账号或平台开关变化取消重发', async () => {
  let resolve!: (value: unknown) => void
  h.query.mockReturnValue(new Promise(done => { resolve = done }))
  stop = initLyricsLoader()
  await flush()
  const signal = h.query.mock.calls[0][3] as AbortSignal
  advanceProviderAccountSession('netease')
  advanceProviderAccountSession('apple')
  const byId = useProviderStore.getState().byId
  useProviderStore.setState({ byId: { ...byId, netease: { enabled: !byId.netease.enabled, auth: 'anonymous' }, apple: { enabled: !byId.apple.enabled, auth: 'anonymous' } } })
  useSettingsStore.setState({ lyricsGuestSources: { netease: true, qq: true }, lyricsPlatformSources: { netease: true, qq: true, apple: true, qishui: true } })
  expect(signal.aborted).toBe(false)
  resolve({ status: 'ready', result })
  await flush()
  expect(h.query).toHaveBeenCalledTimes(4)
  expect(useLyricsStore.getState().lines).toBe(result.main)
})

it('B 站自动游客来源不会采用全局顺序中的 Apple 和汽水账号来源', async () => {
  useLyricsSourceStore.setState({ sourceOrder: ['apple', 'qishui', 'qq', 'netease', 'amll', 'kugou'] })
  h.query.mockResolvedValue({ status: 'ready', result: { ...result, source: 'qq' } })
  stop = initLyricsLoader()
  await flush()
  expect(origins()).toEqual(['qq', 'netease', 'amll', 'kugou'])
  expect(useLyricsSourceStore.getState().appliedOrigin).toBe('qq')
})

it('B 站手选 Apple 暂不可用后重新登录时恢复记住的来源', async () => {
  useSettingsStore.setState({ lyricsPlatformSources: { netease: false, qq: false, apple: true, qishui: false } })
  useProviderStore.setState({ playbackOrder: ['apple', 'netease', 'qq'], byId: { ...useProviderStore.getState().byId, apple: { enabled: true, auth: 'authenticated' } } })
  useLyricsSourceStore.setState({ remembered: { 'bilibili:BVtest': { origin: 'apple', name: '晴天', artist: '周杰伦' } } })
  h.query.mockImplementation(async (_track, origin) => {
    if (origin !== 'apple') return { status: 'ready', result }
    const state = useProviderStore.getState().byId.apple
    return state.enabled && state.auth === 'authenticated'
      ? { status: 'ready', result: { ...result, source: 'apple' } }
      : { status: 'unavailable', message: 'Apple Music 未启用' }
  })
  stop = initLyricsLoader()
  await flush()
  expect(useLyricsSourceStore.getState().appliedOrigin).toBe('apple')
  useProviderStore.setState({ byId: { ...useProviderStore.getState().byId, apple: { enabled: false, auth: 'anonymous' } } })
  await flush()
  expect(useLyricsSourceStore.getState().appliedOrigin).toBe('netease')
  advanceProviderAccountSession('apple')
  useProviderStore.setState({ byId: { ...useProviderStore.getState().byId, apple: { enabled: true, auth: 'authenticated' } } })
  await flush()
  expect(useLyricsSourceStore.getState().appliedOrigin).toBe('apple')
  expect(origins().filter(origin => origin === 'apple')).toHaveLength(3)
  expect(origins()).not.toContain('qishui')
})

const identity: Track = {
  id: 'auto', source: 'netease', provider: 'netease', type: 'song', name: '晴天',
  artist: '周杰伦', artists: [{ id: 1, name: '周杰伦' }], duration: 269_000,
}

it('B 站先完成歌曲识别再并发查询各平台，识别不占用单个来源的查询', async () => {
  let identified!: (value: unknown) => void
  h.identify.mockReturnValue(new Promise(done => { identified = done }))
  h.query.mockResolvedValue({ status: 'ready', result })
  stop = initLyricsLoader()
  await flush()
  expect(h.identify).toHaveBeenCalledOnce()
  expect(h.query).not.toHaveBeenCalled()
  identified(null)
  await flush()
  expect(origins()).toEqual(ALL)
})

it('识别失败也继续按来源取词', async () => {
  h.identify.mockRejectedValue(new Error('歌曲探测超时'))
  h.query.mockResolvedValue({ status: 'ready', result })
  stop = initLyricsLoader()
  await flush()
  expect(origins()).toEqual(ALL)
  expect(useLyricsStore.getState().lines).toBe(result.main)
})

it('取词落空后后台才识别出歌曲时自动重取一次', async () => {
  h.query.mockResolvedValue({ status: 'mismatch' })
  stop = initLyricsLoader()
  await flush()
  await flush()
  expect(useLyricsStore.getState().loading).toBe(false)
  expect(useLyricsStore.getState().lines).toEqual([])
  const calls = h.query.mock.calls.length
  h.query.mockResolvedValue({ status: 'ready', result })
  useBilibiliCoverStore.getState().rememberIdentity(usePlayerStore.getState().currentTrack!, identity)
  await flush()
  await flush()
  expect(h.query.mock.calls.length).toBe(calls + 4)
  expect(useLyricsStore.getState().lines).toBe(result.main)
})

it('已有歌词时后台识别出歌曲不重新取词', async () => {
  h.query.mockResolvedValue({ status: 'ready', result })
  stop = initLyricsLoader()
  await flush()
  useBilibiliCoverStore.getState().rememberIdentity(usePlayerStore.getState().currentTrack!, identity)
  await flush()
  expect(h.query).toHaveBeenCalledTimes(4)
})
