import type { PlaybackStatus } from './audio-engine'
import type { HighlightRange } from './highlight-offset'

/** 片段接近结束时只负责触发下一首，不再把进度跳回片段起点循环播放。 */
export function shouldAdvanceShuangeClip(
  position: number,
  status: PlaybackStatus,
  range: HighlightRange | null
): boolean {
  if (!range || range.endSec <= range.startSec || status !== 'playing') return false
  return position >= range.endSec - ADVANCE_LEAD_SEC
}

/** 片段结尾渐出的时长，与切歌提前量首尾相接。 */
export const CLIP_FADE_OUT_SEC = 1.4
const ADVANCE_LEAD_SEC = 0.3

/** 片段快结束时返回应在多少秒内渐出到静音（已按倍速换算）；不需要渐出时返回 null。 */
export function clipFadeOutSeconds(position: number, status: PlaybackStatus, range: HighlightRange | null, rate = 1): number | null {
  if (!range || status !== 'playing' || range.endSec - range.startSec < CLIP_FADE_OUT_SEC * 3) return null
  const left = range.endSec - ADVANCE_LEAD_SEC - position
  return left > CLIP_FADE_OUT_SEC ? null : Math.max(0.15, left / (rate || 1))
}

/** 补货失败或去重后仍停在原卡片时释放防重入锁，允许下一次 ended/进度事件重试。 */
export function shouldReleaseShuangeAdvanceLock(
  beforeIndex: number,
  afterIndex: number,
  active: boolean
): boolean {
  return active && afterIndex === beforeIndex
}
