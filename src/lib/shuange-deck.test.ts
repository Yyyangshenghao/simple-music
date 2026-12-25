import { expect, it } from 'vitest'
import type { Track } from '../types/domain'
import { alignDeck } from './shuange-deck'

const feed = (...ids: number[]) => ids.map(id => ({ source: 'netease', id }) as unknown as Track)

it('历史从头裁掉时仍在的歌保持原序号，换成全新清单时重新计数', () => {
  const first = alignDeck({ keys: [], base: 0 }, feed(1, 2, 3, 4))
  expect(first.base).toBe(0)
  expect(alignDeck(first, feed(1, 2, 3, 4, 5)).base).toBe(0)
  const trimmed = alignDeck(first, feed(3, 4, 5))
  expect(trimmed.base).toBe(2)
  expect(alignDeck(trimmed, feed(4, 5, 6)).base).toBe(3)
  expect(alignDeck(trimmed, feed(8, 9)).base).toBe(0)
})
