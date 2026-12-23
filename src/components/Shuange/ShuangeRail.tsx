import { useEffect } from 'react'
import { motion } from 'motion/react'
import { useFeedback } from '../../hooks/useMotion'
import { springSnappy, tapScale } from '../../lib/motion-presets'
import { likeKeyOf, useLikesStore } from '../../stores/likes'
import { useShuangeStore } from '../../stores/shuange'
import { anchorOf, useTrackActionsStore } from '../../stores/track-actions'
import type { Track } from '../../types/domain'
import { HeartIcon } from '../ui/HeartIcon'
import styles from './ShuangeRail.module.css'

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** 对当前这首的操作与上下切歌，竖排在右侧。 */
export function ShuangeRail({ track, hasPrevious, onStep }: { track: Track; hasPrevious: boolean; onStep(direction: 1 | -1): void }) {
  const tap = useFeedback('tapFeedbackMotion')
  const liked = useLikesStore(state => state.likedByKey[likeKeyOf(track)] ?? false)
  const revision = useLikesStore(state => state.revision)
  const supported = useLikesStore(state => state.supports)(track)
  const press = { whileTap: tap(tapScale), transition: springSnappy }

  useEffect(() => { void useLikesStore.getState().ensureChecked(track) }, [track, revision])

  return (
    <div className={styles.rail}>
      <motion.button data-lg="" type="button" className={`${styles.button} no-drag`} data-liked={liked || undefined} disabled={!supported}
        data-tip={!supported ? '这个平台不支持喜欢' : liked ? '取消喜欢' : '喜欢'} aria-label={liked ? '取消喜欢' : '喜欢'}
        onClick={() => void useShuangeStore.getState().toggleLike(track)} {...press}>
        <HeartIcon filled={liked} size={20} />
      </motion.button>
      <motion.button data-lg="" type="button" className={`${styles.button} no-drag`} data-track-action-trigger data-tip="加入歌单" aria-label="加入歌单" aria-haspopup="dialog"
        onClick={event => useTrackActionsStore.getState().toggleQuickAdd(track, anchorOf(event.currentTarget))} {...press}>
        <svg viewBox="0 0 24 24" width="20" height="20" {...stroke} aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </motion.button>
      <motion.button data-lg="" type="button" className={`${styles.button} no-drag`} data-tip="不感兴趣，换下一首" aria-label="不感兴趣"
        onClick={() => void useShuangeStore.getState().notInterestedCurrent()} {...press}>
        <svg viewBox="0 0 24 24" width="19" height="19" {...stroke} aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" /></svg>
      </motion.button>
      <span className={styles.gap} />
      <motion.button data-lg="" type="button" className={`${styles.button} no-drag`} data-tip="上一首" aria-label="上一首" disabled={!hasPrevious} onClick={() => onStep(-1)} {...press}>
        <svg viewBox="0 0 24 24" width="20" height="20" {...stroke} aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
      </motion.button>
      <motion.button data-lg="" type="button" className={`${styles.button} no-drag`} data-tip="下一首" aria-label="下一首" onClick={() => onStep(1)} {...press}>
        <svg viewBox="0 0 24 24" width="20" height="20" {...stroke} aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </motion.button>
    </div>
  )
}
