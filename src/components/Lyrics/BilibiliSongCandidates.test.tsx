import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../../types/domain'
import type { TrackMatchResult } from '../../lib/track-match'

const h = vi.hoisted(() => ({
  values: [] as unknown[], stateIndex: 0, refs: [] as Array<{ current: any }>, refIndex: 0,
  effects: [] as Array<() => void | (() => void)>,
  querySongCandidates: vi.fn(), confirmSongCandidate: vi.fn(), currentLyricIdentity: vi.fn(), confirmed: vi.fn(), busy: vi.fn(), fetchCandidateLyrics: vi.fn(),
}))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = h.stateIndex++
    if (!(index in h.values)) h.values[index] = typeof initial === 'function' ? initial() : initial
    return [h.values[index], (next: unknown) => { h.values[index] = typeof next === 'function' ? next(h.values[index]) : next }]
  },
  useRef: (initial: unknown) => {
    const index = h.refIndex++
    return h.refs[index] ?? (h.refs[index] = { current: initial })
  },
  useEffect: (effect: typeof h.effects[number]) => h.effects.push(effect),
}))
vi.mock('../../stores/bilibili-covers', () => ({ useBilibiliCoverStore: { getState: () => h } }))
vi.mock('../../stores/player', () => ({ usePlayerStore: { getState: () => ({ position: 42 }) } }))
vi.mock('../../lib/bilibili-candidate-lyrics', () => ({ fetchCandidateLyrics: h.fetchCandidateLyrics }))

import { BilibiliSongCandidates } from './BilibiliSongCandidates'

const track: Track = { id: 'BV1', source: 'bilibili', provider: 'bilibili', type: 'song', name: '晴天', artist: 'UP', artists: [], duration: 269000 }
const song = (id: string, score: number): TrackMatchResult => ({ score, track: {
  id, source: 'netease', provider: 'netease', type: 'song', name: `晴天${id}`, artist: '周杰伦', artists: [], album: '叶惠美', cover: 'https://example.com/cover.jpg', duration: 269000,
} })
function elements(node: unknown, type: string): ReactElement<any>[] {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(child => elements(child, type))
  const element = node as ReactElement<any>
  return element.type === type ? [element, ...elements(element.props.children, type)] : elements(element.props?.children, type)
}
function render() {
  h.stateIndex = 0
  h.refIndex = 0
  h.effects = []
  return BilibiliSongCandidates({ track, disabled: false, onBusyChange: h.busy, onConfirmed: h.confirmed })
}
const confirmButtons = (view: unknown) => elements(view, 'button').filter(item => String(item.props['aria-label'] ?? '').startsWith('使用此歌曲'))
const previewToggles = (view: unknown) => elements(view, 'button').filter(item => 'aria-expanded' in item.props)
const texts = (view: unknown) => elements(view, 'p').map(item => [item.props.children].flat().filter(child => typeof child === 'string').join(''))
const flush = async () => { for (let count = 0; count < 8; count++) await Promise.resolve() }

beforeEach(() => {
  vi.resetAllMocks()
  h.values = []
  h.refs = []
  h.querySongCandidates.mockResolvedValue([song('1', 87), song('2', 85), song('3', 83), song('4', 80)])
  h.confirmSongCandidate.mockResolvedValue(undefined)
  h.currentLyricIdentity.mockResolvedValue(undefined)
  h.confirmed.mockResolvedValue(undefined)
})

describe('B 站候选歌曲确认', () => {
  it('最多展示三首及匹配分，读取候选不确认歌曲', async () => {
    render()
    h.effects[0]()
    await flush()
    const view = render()
    expect(elements(view, 'strong').map(item => item.props.children)).toEqual(['晴天1', '晴天2', '晴天3'])
    expect(elements(view, 'span').some(item => item.props.children?.[0] === 87)).toBe(true)
    expect(h.confirmSongCandidate).not.toHaveBeenCalled()
    expect(h.querySongCandidates).toHaveBeenCalledWith(track, false)
  })

  it('确认成功后刷新歌词候选，期间禁用操作，完成后收起候选区', async () => {
    render()
    h.effects[0]()
    await flush()
    confirmButtons(render())[0].props.onClick()
    expect(h.busy).toHaveBeenCalledWith(true)
    expect(elements(render(), 'button').every(item => item.props.disabled)).toBe(true)
    await flush()
    expect(h.confirmSongCandidate).toHaveBeenCalledWith(track, song('1', 87).track)
    expect(h.confirmed).toHaveBeenCalledOnce()
    expect(h.busy).toHaveBeenLastCalledWith(false)
    expect(render()).toBeNull()
  })

  it('确认失败保留候选并提供重新查找，不误报成功', async () => {
    h.confirmSongCandidate.mockRejectedValue(new Error('候选已过期'))
    render()
    h.effects[0]()
    await flush()
    confirmButtons(render())[0].props.onClick()
    await flush()
    const view = render()
    expect(elements(view, 'p').some(item => item.props.role === 'alert')).toBe(true)
    expect(elements(view, 'button').some(item => item.props.children === '重新查找')).toBe(true)
    expect(h.confirmed).not.toHaveBeenCalled()
    expect(elements(view, 'strong')).toHaveLength(3)
  })

  it('关闭或切歌后迟到的候选查询不能更新界面', async () => {
    let resolve!: (value: TrackMatchResult[]) => void
    h.querySongCandidates.mockReturnValue(new Promise(done => { resolve = done }))
    render()
    const cleanup = h.effects[0]()
    cleanup?.()
    resolve([song('late', 90)])
    await flush()
    expect(elements(render(), 'strong')).toHaveLength(0)
  })

  it('关闭后迟到的确认结果不刷新已结束的歌词选择会话', async () => {
    let resolve!: () => void
    h.confirmSongCandidate.mockReturnValue(new Promise<void>(done => { resolve = done }))
    render()
    const cleanup = h.effects[0]()
    await flush()
    confirmButtons(render())[0].props.onClick()
    cleanup?.()
    resolve()
    await flush()
    expect(h.confirmed).not.toHaveBeenCalled()
  })

  it('点开候选按当前播放位置取歌词预览，不确认歌曲；再次点开复用结果', async () => {
    h.fetchCandidateLyrics.mockResolvedValue([{ time: 40, text: '故事的小黄花', translation: 'little flower' }, { time: 44, text: '从出生那年就飘着' }])
    render()
    h.effects[0]()
    await flush()
    previewToggles(render())[1].props.onClick()
    expect(previewToggles(render())[1].props['aria-expanded']).toBe(true)
    expect(texts(render())).toContain('正在获取歌词…')
    await flush()
    const view = render()
    expect(texts(view)).toEqual(expect.arrayContaining(['故事的小黄花', '从出生那年就飘着']))
    expect(h.fetchCandidateLyrics).toHaveBeenCalledWith(song('2', 85).track, 42, expect.any(AbortSignal))
    expect(h.confirmSongCandidate).not.toHaveBeenCalled()
    previewToggles(view)[1].props.onClick()
    expect(previewToggles(render())[1].props['aria-expanded']).toBe(false)
    previewToggles(render())[1].props.onClick()
    expect(h.fetchCandidateLyrics).toHaveBeenCalledOnce()
  })

  it('同一时间只展开一首；没有歌词或失败时如实提示', async () => {
    h.fetchCandidateLyrics.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('network'))
    render()
    h.effects[0]()
    await flush()
    previewToggles(render())[0].props.onClick()
    await flush()
    expect(texts(render())).toContain('这首歌没有收录歌词')
    previewToggles(render())[2].props.onClick()
    await flush()
    const view = render()
    expect(previewToggles(view).map(item => item.props['aria-expanded'])).toEqual([false, false, true])
    expect(texts(view)).toContain('歌词获取失败，收起后再点开可重试')
  })

  it('高置信度已自动识别时不显示额外确认区', async () => {
    h.querySongCandidates.mockResolvedValue([])
    render()
    h.effects[0]()
    await flush()
    expect(render()).toBeNull()
  })

  it('标出当前歌词所用的候选，跨平台副本按歌名歌手认同一首', async () => {
    h.currentLyricIdentity.mockResolvedValue({ ...song('2', 0).track, id: 'qq-2', source: 'qq', provider: 'qq' })
    render()
    h.effects[0]()
    await flush()
    const marks = elements(render(), 'small').map(item => item.props.children)
    expect(marks).toEqual(['当前歌词'])
    const items = elements(render(), 'strong').map(item => item.props.children)
    expect(items).toEqual(['晴天1', '晴天2', '晴天3'])
    expect(h.currentLyricIdentity).toHaveBeenCalledWith(track, expect.anything())
  })

  it('查不到当前歌词所用歌曲时不标记，也不影响候选', async () => {
    h.currentLyricIdentity.mockRejectedValue(new Error('offline'))
    render()
    h.effects[0]()
    await flush()
    expect(elements(render(), 'small')).toEqual([])
    expect(confirmButtons(render())).toHaveLength(3)
  })
})
