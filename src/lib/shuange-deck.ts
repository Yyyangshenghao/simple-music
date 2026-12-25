import type { Track } from '../types/domain'

export function shuangeTrackKey(track: Track): string {
  return `${track.source}:${String(track.id)}`
}

export interface DeckOrder {
  keys: string[]
  /** 清单第一首对应的序号。历史超过上限会从头裁掉，序号随之前移，画面上的歌不会跳位。 */
  base: number
}

/** 清单变化后让仍在的歌保持原序号；整份清单换新时从 0 重新开始。 */
export function alignDeck(previous: DeckOrder, feed: Track[]): DeckOrder {
  const keys = feed.map(shuangeTrackKey)
  if (!keys.length) return { keys, base: 0 }
  const shift = previous.keys.indexOf(keys[0])
  return { keys, base: shift < 0 ? 0 : previous.base + shift }
}
