import { forwardRef, type MouseEvent } from 'react'
import { motion } from 'motion/react'
import { tapScale, springSnappy } from '../../lib/motion-presets'
import { sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { CheckIcon } from '../ui/CheckIcon'
import { SourceBadge } from '../ui/SourceBadge'
import type { ArtistInfo } from '../../types/domain'
import styles from './ArtistPill.module.css'
import { useFeedback } from '../../hooks/useMotion'

interface ArtistPillProps {
  artist: ArtistInfo
  selected?: boolean
  disabled?: boolean
  size?: 'sm' | 'md'
  onClick(e: MouseEvent<HTMLButtonElement>): void
}

/** 圆形头像 + 名字的歌手胶囊，漫游页猜歌手 rail 与相似歌手气泡共用。 */
export const ArtistPill = forwardRef<HTMLButtonElement, ArtistPillProps>(function ArtistPill(
  { artist, selected, disabled, size = 'md', onClick },
  ref
) {
  const tap = useFeedback('tapFeedbackMotion')
  return (
    <motion.button
      ref={ref}
      className={`${styles.pill} ${size === 'sm' ? styles.sm : ''} ${selected ? styles.selected : ''} no-drag`}
      onClick={onClick}
      disabled={disabled}
      whileTap={tap(disabled ? undefined : tapScale)}
      transition={springSnappy}
      title={artist.name}
    >
      <span className={styles.avatarWrap}>
        <CoverImage className={styles.avatar} src={sizedImage(artist.avatar, size === 'sm' ? 112 : 152)} loading="lazy" decoding="async" draggable={false}
          fallback={<div className={styles.avatarFallback}>{artist.name.slice(0, 1)}</div>} />
        {selected && (
          <span className={styles.selectedBadge} aria-hidden="true">
            <CheckIcon size={size === 'sm' ? 9 : 11} />
          </span>
        )}
        <SourceBadge source={artist.source} compact className={styles.sourceBadge} />
      </span>
      <span className={styles.name}>{artist.name}</span>
    </motion.button>
  )
})
