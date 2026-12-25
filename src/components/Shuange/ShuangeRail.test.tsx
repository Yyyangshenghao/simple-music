import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Track } from '../../types/domain'
import { ShuangeRail } from './ShuangeRail'

const h = vi.hoisted(() => ({ quickAdd: vi.fn(), like: vi.fn(), dismiss: vi.fn(), step: vi.fn() }))
const track: Track = { provider: 'netease', source: 'netease', type: 'song', id: 12, name: '刷到的歌曲', artist: '歌手', artists: [] }
vi.mock('../../hooks/useMotion', () => ({ useFeedback: () => <T,>(t: T) => t }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useEffect: () => {} }))
vi.mock('../../stores/shuange', () => ({ useShuangeStore: { getState: () => ({ toggleLike: h.like, notInterestedCurrent: h.dismiss }) } }))
vi.mock('../../stores/likes', () => ({ likeKeyOf: () => 'track', useLikesStore: (select: (state: unknown) => unknown) => select({ likedByKey: {}, revision: 0, supports: () => true }) }))
vi.mock('../../stores/track-actions', () => ({ useTrackActionsStore: { getState: () => ({ toggleQuickAdd: h.quickAdd }) }, anchorOf: () => ({ x: 1, y: 2, width: 42, height: 42 }) }))

type NodeElement = ReactElement<{ children?: ReactNode; 'aria-label'?: string; onClick?: (event: unknown) => void }>
function nodes(node: ReactNode): NodeElement[] {
  return Children.toArray(node).flatMap(child => isValidElement<{ children?: ReactNode }>(child) ? [child as NodeElement, ...nodes(child.props.children)] : [])
}
beforeEach(() => vi.clearAllMocks())

it('每个操作只作用于展示中的歌曲，互不触发', () => {
  const buttons = nodes(ShuangeRail({ track, hasPrevious: true, onStep: h.step }))
  const click = (label: string) => buttons.find(node => node.props['aria-label'] === label)!.props.onClick!({ currentTarget: {} })
  click('加入歌单')
  expect(h.quickAdd).toHaveBeenCalledWith(track, { x: 1, y: 2, width: 42, height: 42 })
  expect(h.like).not.toHaveBeenCalled()
  expect(h.step).not.toHaveBeenCalled()
  click('喜欢')
  expect(h.like).toHaveBeenCalledWith(track)
  click('不感兴趣')
  expect(h.dismiss).toHaveBeenCalledOnce()
  click('上一首')
  click('下一首')
  expect(h.step.mock.calls).toEqual([[-1], [1]])
})
