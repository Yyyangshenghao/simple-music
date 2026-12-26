import { useRef } from 'react'
import type { MotionValue } from 'motion/react'
import { sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { usePlayerStore } from '../../stores/player'
import { SHUANGE_COVER_PX, useShuangeStore } from '../../stores/shuange'
import { shuangeTrackKey } from '../../lib/shuange-deck'
import type { Track } from '../../types/domain'
import { PauseIcon, PlayIcon } from '../Player/TransportIcons'
import { useSlideDistance } from './useShuangeDeck'
import styles from './ShuangeCover.module.css'

interface ShuangeCoverProps {
  track: Track
  ordinal: number
  /** 与当前这首相差几首；0 为当前。 */
  offset: number
  position: MotionValue<number>
  onStep(direction: 1 | -1): void
}

/** 胶片上的一张封面：当前这张点按播放或暂停，露出边缘的那张点按切过去。 */
export function ShuangeCover({ track, ordinal, offset, position, onStep }: ShuangeCoverProps) {
  const ref = useRef<HTMLButtonElement>(null)
  useSlideDistance(ref, position, ordinal)
  const current = offset === 0
  const loaded = usePlayerStore(state => !!state.currentTrack && shuangeTrackKey(state.currentTrack) === shuangeTrackKey(track))
  const paused = usePlayerStore(state => state.status === 'paused') && loaded && current
  const switching = useShuangeStore(state => state.loading)
  const cover = track.cover ? sizedImage(track.cover, SHUANGE_COVER_PX) : ''
  const near = Math.abs(offset) === 1

  return (
    <button
      ref={ref}
      type="button"
      className={`${styles.cover} no-drag`}
      data-paused={paused || undefined}
      tabIndex={-1}
      disabled={!current && !near}
      aria-hidden={(!current && !near) || undefined}
      aria-label={current ? (paused ? '播放' : '暂停') : offset > 0 ? `下一首：${track.name}` : `上一首：${track.name}`}
      onClick={() => {
        if (near) onStep(offset > 0 ? 1 : -1)
        else if (current && loaded && !switching) usePlayerStore.getState().toggle()
      }}
    >
      <span className={styles.art}>
        {current && <CoverImage className={styles.glow} src={cover} draggable={false} decoding="async" />}
        <CoverImage className={styles.image} src={cover} draggable={false} decoding="async" fetchPriority={current ? 'high' : 'auto'}
          fallback={<span className={styles.fallback}>♪</span>} />
        {current && <span className={styles.badge} aria-hidden="true">{paused ? <PlayIcon /> : <PauseIcon />}</span>}
      </span>
    </button>
  )
}
