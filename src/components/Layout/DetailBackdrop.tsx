import { AnimatePresence, motion } from 'motion/react'
import { useBackdropStore } from '../../stores/backdrop'
import styles from './DetailBackdrop.module.css'
import { usePageTransition } from '../../hooks/useMotion'
import { useWorkingCover } from '../../hooks/useWorkingCover'
import { sizedImage } from '../../lib/image-size'

/** 背景整体重度模糊，小图放大与原图看不出差别；与详情页头部封面同档，共用缓存。 */
const DETAIL_BACKDROP_PX = 512

function BackdropLayer({ cover }: { cover: string }) {
  const url = useWorkingCover(sizedImage(cover, DETAIL_BACKDROP_PX))
  return <div className={styles.layer} style={{ backgroundImage: `url("${url}")` }} />
}

/** 歌单/歌手详情页的全局模糊封面背景:渲染在 App 根部,铺满整个应用(含 TopBar 区域)。
 * 仅当某个详情页写入 cover 时才显示,列表/探索等页面沿用原本的氛围背景。 */
export function DetailBackdrop() {
  const pageTransition = usePageTransition()
  const cover = useBackdropStore((s) => s.cover)
  const variant = useBackdropStore((s) => s.variant)

  return (
    <div className={styles.root} aria-hidden="true">
      <AnimatePresence>
        {cover && (
          <motion.div
            key={`${variant}:${cover}`}
            className={`${styles.scene} ${variant === 'default' ? '' : styles[variant]}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            // 换歌时等新封面铺满再撤旧的，中途不露出底下的背景。
            exit={{ opacity: 0, ...(variant === 'immersive' && { transition: pageTransition({ duration: 0.2, delay: 0.5 }) }) }}
            transition={pageTransition({ duration: 0.5 })}
          >
            <BackdropLayer cover={cover} />
            <div className={styles.scrim} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
