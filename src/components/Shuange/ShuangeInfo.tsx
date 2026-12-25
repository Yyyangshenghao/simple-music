import { useRef } from 'react'
import type { MotionValue } from 'motion/react'
import type { Track } from '../../types/domain'
import { ArtistLinks } from '../ui/ArtistLinks'
import { SourceName } from '../ui/SourceName'
import { ShuangeLyrics } from './ShuangeLyrics'
import { useSlideDistance } from './useShuangeDeck'
import styles from './ShuangeInfo.module.css'

/** 歌名、歌手与歌词，随封面一起上下移动并交叉淡化。 */
export function ShuangeInfo({ track, ordinal, position, current }: { track: Track; ordinal: number; position: MotionValue<number>; current: boolean }) {
  const ref = useRef<HTMLElement>(null)
  useSlideDistance(ref, position, ordinal)
  return (
    <article ref={ref} className={styles.info} aria-hidden={!current || undefined} {...(!current ? { inert: true } : {})}>
      <header className={styles.head}>
        <h1 className={styles.title} title={track.name}>{track.name}</h1>
        <p className={styles.meta}>
          <ArtistLinks artists={track.artists} fallback={track.artist || '未知歌手'} source={track.source} className={styles.artist} />
          <i aria-hidden="true" />
          <SourceName source={track.source} />
        </p>
      </header>
      {current && <ShuangeLyrics track={track} />}
    </article>
  )
}
