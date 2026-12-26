import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useFeedback } from '../../hooks/useMotion'
import { sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { springSnappy, tapScale } from '../../lib/motion-presets'
import { shuangeTrackKey } from '../../lib/shuange-deck'
import { likeKeyOf, useLikesStore } from '../../stores/likes'
import { usePlayerStore } from '../../stores/player'
import { useShuangeStore } from '../../stores/shuange'
import { anchorOf, useTrackActionsStore } from '../../stores/track-actions'
import type { Track } from '../../types/domain'
import { ActionButton } from '../ui/ActionButton'
import { CloseIcon } from '../ui/CloseIcon'
import { EqIndicator } from '../ui/EqIndicator'
import { HeartIcon } from '../ui/HeartIcon'
import { SproutBackdrop, SproutPanel } from '../ui/SproutPanel'
import styles from './ShuangeHeader.module.css'

function HistoryRow({ track, current, onPick }: { track: Track; current: boolean; onPick(): void }) {
  const liked = useLikesStore(state => state.likedByKey[likeKeyOf(track)] ?? false)
  const revision = useLikesStore(state => state.revision)
  const supported = useLikesStore(state => state.supports)(track)
  const paused = usePlayerStore(state => state.status !== 'playing')
  useEffect(() => { void useLikesStore.getState().ensureChecked(track) }, [track, revision])
  return (
    <li className={styles.row} data-current={current || undefined}>
      <button type="button" className={`${styles.pick} no-drag`} onClick={onPick} aria-label={`播放 ${track.name}`} aria-current={current || undefined}>
        <span className={styles.thumb}>
          {track.cover && <CoverImage src={sizedImage(track.cover, 96)} alt="" loading="lazy" decoding="async" draggable={false} />}
          {current && <span className={styles.playing}><EqIndicator paused={paused} /></span>}
        </span>
        <span className={styles.text}><strong title={track.name}>{track.name}</strong><small>{track.artist || '未知歌手'}</small></span>
      </button>
      {supported && <button type="button" className={`${styles.icon} no-drag`} data-liked={liked || undefined} data-tip={liked ? '取消喜欢' : '喜欢'} aria-label={liked ? '取消喜欢' : '喜欢'}
        onClick={() => void useShuangeStore.getState().toggleLike(track)}><HeartIcon filled={liked} size={16} /></button>}
      <button type="button" className={`${styles.icon} no-drag`} data-track-action-trigger data-tip="加入歌单" aria-label="加入歌单" aria-haspopup="dialog"
        onClick={event => useTrackActionsStore.getState().toggleQuickAdd(track, anchorOf(event.currentTarget))}>
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </button>
    </li>
  )
}

interface ShuangeHeaderProps {
  open: boolean
  onOpenChange(open: boolean): void
  onJump(index: number): void
  onExit(): void
}

/** 右上角：刷过的歌、换一批、退出。 */
export function ShuangeHeader({ open, onOpenChange, onJump, onExit }: ShuangeHeaderProps) {
  const tap = useFeedback('tapFeedbackMotion')
  const feed = useShuangeStore(state => state.feed)
  const index = useShuangeStore(state => state.index)
  const historyEnd = useShuangeStore(state => state.historyEnd)
  const [refreshing, setRefreshing] = useState(false)
  const historyButton = useRef<HTMLSpanElement>(null)
  // 最近刷到的在最上面。
  const heard = feed.slice(0, historyEnd + 1).map((track, i) => ({ track, i })).reverse()

  const refresh = () => {
    setRefreshing(true)
    const done = () => setRefreshing(false)
    void Promise.resolve(useShuangeStore.getState().refresh()).then(done, done)
  }

  return (
    <>
      <AnimatePresence>{open && <SproutBackdrop key="backdrop" className={styles.backdrop} onClick={() => onOpenChange(false)} />}</AnimatePresence>
      <div className={styles.header}>
        <span ref={historyButton}><ActionButton label="刷过的歌" compact aria-expanded={open} aria-haspopup="dialog" disabled={!heard.length} onClick={() => onOpenChange(!open)} /></span>
        <ActionButton label="换一批" compact busy={refreshing} title="跳过这一批还没刷到的歌" onClick={refresh} />
        <motion.button data-lg="" type="button" className={`${styles.close} no-drag`} data-tip="退出刷歌" aria-label="退出刷歌" onClick={onExit} whileTap={tap(tapScale)} transition={springSnappy}>
          <CloseIcon size={14} />
        </motion.button>
        <AnimatePresence>
          {open && (
            <SproutPanel key="panel" anchor={() => historyButton.current ? anchorOf(historyButton.current) : null} className={styles.panel} role="dialog" aria-label="刷过的歌">
              <ul className={styles.list}>
                {heard.map(({ track, i }) => <HistoryRow key={shuangeTrackKey(track)} track={track} current={i === index} onPick={() => { onOpenChange(false); if (i !== index) onJump(i) }} />)}
              </ul>
            </SproutPanel>
          )}
        </AnimatePresence>
      </div>
    </>
  )
}
