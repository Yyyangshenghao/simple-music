import { memo, useCallback, useState } from 'react'
import { motion } from 'motion/react'
import { useFeedback, usePageTransition } from '../../hooks/useMotion'
import { sizedImage } from '../../lib/image-size'
import { springBouncy, springSnappy, tapScale } from '../../lib/motion-presets'
import type { PickerNode } from '../../lib/artist-picker-graph'
import { CheckIcon } from '../ui/CheckIcon'
import { SourceBadge } from '../ui/SourceBadge'
import styles from './ArtistNode.module.css'

interface ArtistNodeProps {
  node: PickerNode
  selected: boolean
  expanding: boolean
  disabled: boolean
  register(id: string, el: HTMLElement | null): void
  onToggle(id: string): void
  onHover(id: string | null, x?: number, y?: number): void
}

/** 画布上的一位歌手。外层位置由 ArtistField 逐帧写入，这里只管外观与出入场缩放。 */
export const ArtistNode = memo(function ArtistNode({ node, selected, expanding, disabled, register, onToggle, onHover }: ArtistNodeProps) {
  const pageTransition = usePageTransition()
  const tap = useFeedback('tapFeedbackMotion')
  const [loaded, setLoaded] = useState(false)
  const [broken, setBroken] = useState(false)
  const { artist, radius, parentId, spawnIndex } = node
  const size = radius * 2
  // 引用保持稳定：收回途中重渲染若重新挂引用，运动层会误以为节点已卸载。
  const attach = useCallback((el: HTMLElement | null) => { register(node.id, el); return () => register(node.id, null) }, [node.id, register])
  return (
    <div
      ref={attach}
      className={styles.node}
      data-node={node.id}
      data-selected={selected || undefined}
    >
      <motion.div
        className={styles.birth}
        initial={{ opacity: 0, scale: parentId ? 0.1 : 0.4 }}
        animate={{ opacity: 1, scale: 1, transition: pageTransition({ ...(parentId ? springBouncy : springSnappy), delay: spawnIndex * (parentId ? 0.06 : 0.03) }) }}
        exit={{ opacity: 0, scale: 0.1, transition: pageTransition({ duration: 0.24, ease: [0.4, 0, 1, 1] }) }}
      >
        <motion.button
          type="button"
          className={`${styles.button} no-drag`}
          style={{ width: size + 28, marginTop: -radius }}
          disabled={disabled}
          aria-pressed={selected}
          aria-label={artist.name}
          whileTap={tap(disabled ? undefined : tapScale)}
          transition={springSnappy}
          onClick={() => onToggle(node.id)}
          onPointerEnter={event => onHover(node.id, event.clientX, event.clientY)}
          onPointerLeave={() => onHover(null)}
        >
          <span className={styles.face} style={{ width: size, height: size }} data-face>
            <span className={styles.letter} aria-hidden="true">{artist.name.slice(0, 1)}</span>
            {artist.avatar && !broken && (
              <img
                src={sizedImage(artist.avatar, 184)}
                alt=""
                decoding="async"
                draggable={false}
                data-loaded={loaded || undefined}
                onLoad={() => setLoaded(true)}
                onError={() => setBroken(true)}
              />
            )}
            {selected && <span className={styles.ripple} aria-hidden="true" />}
            {expanding && <span className={styles.searching} aria-hidden="true" />}
            <span className={styles.check} aria-hidden="true"><CheckIcon size={11} /></span>
            <SourceBadge source={artist.source} compact className={styles.source} />
          </span>
          <span className={styles.name}>{artist.name}</span>
        </motion.button>
      </motion.div>
    </div>
  )
})
