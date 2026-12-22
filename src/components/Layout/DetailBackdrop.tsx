import { AnimatePresence, motion } from 'motion/react'
import { useBackdropStore } from '../../stores/backdrop'
import styles from './DetailBackdrop.module.css'
import { usePageTransition } from '../../hooks/useMotion'
import { useLightTheme } from '../../hooks/useLightTheme'
import { sizedImage } from '../../lib/image-size'
import { BakedBlurImage } from './BakedBlurImage'

/** 背景整体重度模糊，小图放大与原图看不出差别；与详情页头部封面同档，共用缓存。 */
const DETAIL_BACKDROP_PX = 512

/** 歌单/歌手详情页的全局模糊封面背景:渲染在 App 根部,铺满整个应用(含 TopBar 区域)。
 * 仅当某个详情页写入 cover 时才显示,列表/探索等页面沿用原本的氛围背景。 */
export function DetailBackdrop() {
  const pageTransition = usePageTransition()
  const cover = useBackdropStore((s) => s.cover)
  const variant = useBackdropStore((s) => s.variant)
  const light = useLightTheme()

  return (
    <div className={styles.root} aria-hidden="true">
      <AnimatePresence>
        {cover && (
          <motion.div
            key={`${variant}:${cover}`}
            className={`${styles.scene} ${variant === 'artist' ? styles.artist : ''}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={pageTransition({ duration: 0.5 })}
          >
            <BakedBlurImage
              className={styles.layer}
              src={sizedImage(cover, DETAIL_BACKDROP_PX)}
              filter="--detail-cover-filter"
              extraFilter={variant === 'artist' ? 'blur(16px) saturate(0.8)' : undefined}
              revision={light}
            />
            <div className={styles.scrim} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
