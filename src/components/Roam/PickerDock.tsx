import { AnimatePresence, motion } from 'motion/react'
import { useFeedback, usePageTransition } from '../../hooks/useMotion'
import { sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { springBouncy, springGentle, springSnappy, tapScale } from '../../lib/motion-presets'
import type { PickerNode } from '../../lib/artist-picker-graph'
import { CloseIcon } from '../ui/CloseIcon'
import { RollingNumber } from '../ui/RollingNumber'
import styles from './PickerDock.module.css'

interface PickerDockProps {
  selected: PickerNode[]
  /** 头像还在飞来的路上，位置先留好。 */
  landing: ReadonlySet<string>
  limit: number
  confirmLabel: string
  onRemove(id: string): void
  onLocate(id: string): void
  onConfirm(): void
}

/** 已选栏：头像叠放，指向时让开并露出移除按钮；宽度固定，选人时不左右晃。 */
export function PickerDock({ selected, landing, limit, confirmLabel, onRemove, onLocate, onConfirm }: PickerDockProps) {
  const pageTransition = usePageTransition()
  const tap = useFeedback('tapFeedbackMotion')
  const full = selected.length >= limit
  return (
    <div data-lg="" className={styles.dock}>
      <div className={styles.slots}>
        <AnimatePresence initial={false}>
          {selected.length === 0 && (
            <motion.span key="hint" className={styles.hint} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={pageTransition({ duration: 0.16 })}>
              点头像选歌手，拖动画布看更多
            </motion.span>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false} mode="popLayout">
          {selected.map(({ id, artist }) => (
            <motion.div
              key={id}
              layout="position"
              className={styles.slot}
              data-slot={id}
              data-landing={landing.has(id) || undefined}
              exit={{ opacity: 0, scale: 0.2 }}
              transition={pageTransition(springGentle)}
            >
              <motion.div className={styles.pop} initial={false} animate={{ scale: landing.has(id) ? 0.6 : 1 }} transition={pageTransition(springBouncy)}>
                <button type="button" className={`${styles.avatar} no-drag`} onClick={() => onLocate(id)} title={artist.name} aria-label={`在画布上找到 ${artist.name}`}>
                  {artist.name.slice(0, 1)}
                  {artist.avatar && <CoverImage src={sizedImage(artist.avatar, 184)} alt="" decoding="async" draggable={false} />}
                </button>
                <button type="button" className={`${styles.remove} no-drag`} onClick={() => onRemove(id)} aria-label={`移除 ${artist.name}`}>
                  <CloseIcon size={9} />
                </button>
              </motion.div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <span className={styles.count} data-full={full || undefined} aria-live="polite" aria-label={`已选 ${selected.length} 位，最多 ${limit} 位`}>
        <RollingNumber value={selected.length} />
        <span aria-hidden="true">&nbsp;/ {limit}</span>
      </span>
      <motion.button
        type="button"
        className={`${styles.confirm} no-drag`}
        disabled={selected.length === 0}
        onClick={onConfirm}
        whileTap={tap(tapScale)}
        transition={springSnappy}
      >
        {confirmLabel}
      </motion.button>
    </div>
  )
}
