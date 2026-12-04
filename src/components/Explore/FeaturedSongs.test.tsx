import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearProviderRequestCache, requestProviderData } from '../../lib/provider-request-cache'
import { advanceProviderAccountSession, providerAccountSession } from '../../lib/provider-account-session'
import type { Track } from '../../types/domain'

const h = vi.hoisted(() => ({
  effects: [] as (() => void | (() => void))[],
  setters: [] as ReturnType<typeof vi.fn>[],
  nextState: [] as unknown[],
  state: { byId: { netease: { enabled: true, auth: 'authenticated' } } },
  get: vi.fn(), queue: vi.fn(),
}))

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useEffect: (effect: () => void | (() => void)) => { h.effects.push(effect) },
  useState: (value: unknown) => {
    const setter = vi.fn()
    h.setters.push(setter)
    if (h.nextState.length) return [h.nextState.shift(), setter]
    return [typeof value === 'function' ? value() : value, setter]
  },
}))
vi.mock('../../lib/api', () => ({ api: { get: h.get } }))
vi.mock('../../stores/providers', () => ({ useProviderStore: Object.assign(
  (select: (state: typeof h.state) => unknown) => select(h.state), { getState: () => h.state }
) }))
vi.mock('../../stores/playlist', () => ({ usePlaylistStore: { getState: () => ({ setQueue: h.queue }) } }))
vi.mock('../ui/ActionButton', () => ({ ActionButton: ({ label }: { label: string }) => <button>{label}</button> }))
vi.mock('./TrackRow', () => ({ TrackRow: ({ track }: { track: Track }) => <span>{track.name}</span> }))

import { FeaturedSongs } from './FeaturedSongs'
import { TrackRow } from './TrackRow'
import { ActionButton } from '../ui/ActionButton'

const song = (id: number): Track => ({ id, provider: 'netease', source: 'netease', type: 'song', name: `歌曲${id}`, artist: '歌手', artists: [] })
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

function findElements<Props extends object>(node: ReactNode, type: (props: Props) => ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(item => findElements(item, type))
  if (!isValidElement(node)) return []
  const element = node as ReactElement<Props & { children?: ReactNode }>
  return [...(element.type === type ? [element] : []), ...findElements(element.props.children, type)]
}

beforeEach(() => {
  clearProviderRequestCache()
  vi.clearAllMocks()
  h.effects = []
  h.setters = []
  h.nextState = []
  h.state.byId.netease = { enabled: true, auth: 'authenticated' }
})

describe('网易歌曲精选', () => {
  it('复用缓存并去重歌曲，单曲播放使用同一完整集合', async () => {
    const tracks = [song(1), song(2)]
    await requestProviderData('netease', `discovery:featured-songs:${providerAccountSession('netease')}`,
      async () => ({ tracks: [tracks[0], tracks[0], tracks[1]] }))
    const element = FeaturedSongs()
    const rows = findElements(element, TrackRow)
    expect(rows).toHaveLength(2)
    rows[1].props.onPlay?.()
    expect(h.queue).toHaveBeenCalledWith(tracks, 1)
    expect(renderToStaticMarkup(element)).toContain('歌曲精选')
  })

  it('无歌曲类推荐时不显示空栏目，缺详情则提供恢复入口', async () => {
    const scope = `discovery:featured-songs:${providerAccountSession('netease')}`
    await requestProviderData('netease', scope, async () => ({ tracks: [] }))
    expect(FeaturedSongs()).toBeNull()
    await requestProviderData('netease', scope, async () => ({ tracks: [], partial: true }), { force: true })
    expect(renderToStaticMarkup(<FeaturedSongs />)).toContain('歌曲精选暂时无法加载')
  })

  it.each(['empty', 'failed'])('Banner 首批不可用时从探索推荐补首批（%s）', async (mode) => {
    if (mode === 'empty') h.get.mockResolvedValueOnce({ banners: [] })
    else h.get.mockRejectedValueOnce(new Error('offline'))
    h.get.mockResolvedValueOnce({ tracks: [song(1)] })

    FeaturedSongs()
    h.effects[0]()
    await flush()

    expect(h.get).toHaveBeenLastCalledWith('/api/netease/featured-songs', { exclude: undefined })
    expect(h.setters[1]).toHaveBeenLastCalledWith(expect.objectContaining({ data: { tracks: [song(1)] }, failed: false }))
  })

  it('每次换批都绕过缓存，替换展示和播放集合，空响应保留当前歌曲', async () => {
    const scope = `discovery:featured-songs:${providerAccountSession('netease')}`
    let result = { scope, data: { tracks: [song(1)] }, failed: false }
    h.get.mockResolvedValueOnce({ tracks: [song(2)] }).mockResolvedValueOnce({ tracks: [song(3)] })
      .mockResolvedValueOnce({ tracks: [] })
    await requestProviderData('netease', scope, async () => result.data)

    for (const id of [1, 2, 3]) {
      h.nextState = [undefined, result, false]
      const button = findElements(FeaturedSongs(), ActionButton).find(item => item.props.label === '换一批')!
      button.props.onClick?.({} as Parameters<NonNullable<typeof button.props.onClick>>[0])
      const action = h.setters.at(-3)?.mock.calls[0][0]
      expect(action).toEqual({ scope, exclude: String(id) })

      h.nextState = [action, result, false]
      FeaturedSongs()
      const setResult = h.setters.at(-2)!
      h.effects.at(-1)?.()
      await flush()
      expect(h.get).toHaveBeenLastCalledWith('/api/netease/featured-songs', { exclude: String(id) })
      const update = setResult.mock.calls.at(-1)?.[0]
      result = typeof update === 'function' ? update(result) : update
      expect(result.data.tracks).toEqual([song(Math.min(id + 1, 3))])
      expect(result.failed).toBe(id === 3)
    }

    h.nextState = [{ scope, exclude: '3' }, result, false]
    const element = FeaturedSongs()
    expect(renderToStaticMarkup(element)).toContain('暂时未能换一批')
    findElements(element, TrackRow)[0].props.onPlay?.()
    expect(h.queue).toHaveBeenCalledWith([song(3)], 0)
    expect(h.get).toHaveBeenCalledTimes(3)
  })

  it('换号或关闭组件后，迟到响应不更新栏目', async () => {
    let resolve!: (value: { banners: { track: Track }[] }) => void
    h.get.mockImplementation(() => new Promise(done => { resolve = done }))
    FeaturedSongs()
    const close = h.effects[0]()
    h.setters[1].mockClear()
    if (typeof close === 'function') close()
    advanceProviderAccountSession('netease')
    resolve({ banners: [{ track: song(1) }] })
    await flush()
    expect(h.setters[1]).not.toHaveBeenCalled()
  })

  it('禁用来源后隐藏栏目且不再请求', () => {
    h.state.byId.netease.enabled = false
    expect(FeaturedSongs()).toBeNull()
    h.effects.forEach(effect => effect())
    expect(h.get).not.toHaveBeenCalled()
  })
})
