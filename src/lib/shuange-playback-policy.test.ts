import { describe, expect, it } from 'vitest'
import {
  clipFadeOutSeconds, shouldAdvanceShuangeClip,
  shouldReleaseShuangeAdvanceLock,
} from './shuange-playback-policy'

const range = { startSec: 30, endSec: 50, kind: 'refrain' as const }

describe('shouldAdvanceShuangeClip', () => {
  it('播放到片段末尾时进入下一首', () => {
    expect(shouldAdvanceShuangeClip(49.7, 'playing', range)).toBe(true)
    expect(shouldAdvanceShuangeClip(49.6, 'playing', range)).toBe(false)
  })

  it('暂停、加载或无有效片段时不推进', () => {
    expect(shouldAdvanceShuangeClip(50, 'paused', range)).toBe(false)
    expect(shouldAdvanceShuangeClip(50, 'loading', range)).toBe(false)
    expect(shouldAdvanceShuangeClip(50, 'playing', null)).toBe(false)
  })

  it('补货后仍停在原卡片时释放推进锁', () => {
    expect(shouldReleaseShuangeAdvanceLock(3, 3, true)).toBe(true)
    expect(shouldReleaseShuangeAdvanceLock(3, 4, true)).toBe(false)
    expect(shouldReleaseShuangeAdvanceLock(3, 3, false)).toBe(false)
  })
})

describe('片段结尾渐出', () => {
  const range = { startSec: 60, endSec: 90, kind: 'refrain' as const }
  it('只在临近切歌时渐出，并按倍速换算', () => {
    expect(clipFadeOutSeconds(80, 'playing', range)).toBeNull()
    expect(clipFadeOutSeconds(88.7, 'playing', range)).toBeCloseTo(1)
    expect(clipFadeOutSeconds(88.7, 'playing', range, 2)).toBeCloseTo(0.5)
    expect(clipFadeOutSeconds(95, 'playing', range)).toBe(0.15)
  })
  it('暂停、没有片段或片段太短时不渐出', () => {
    expect(clipFadeOutSeconds(89, 'paused', range)).toBeNull()
    expect(clipFadeOutSeconds(89, 'playing', null)).toBeNull()
    expect(clipFadeOutSeconds(3, 'playing', { ...range, startSec: 0, endSec: 4 })).toBeNull()
  })
})
