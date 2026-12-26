import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { motion } from 'motion/react'
import { BorderGlow } from '../BorderGlow/BorderGlow'
import { TiltCard } from '../ui/TiltCard'
import { coverReturnTransition, springGentle } from '../../lib/motion-presets'
import { useNavigationStore } from '../../stores/navigation'
import styles from './HeroCard.module.css'
import { sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { usePageTransition } from '../../hooks/useMotion'

interface HeroCardProps {
  title: string
  subtitle: string
  cover?: string
  /** 没有封面时的底图（如听歌模式的渐变插画），盖在封面位置。 */
  art?: ReactNode
  /** 左上角徽标（每日推荐的日历数字、听歌模式的状态图标）。 */
  badge?: ReactNode
  /** 传入时封面参与共享元素转场（与详情页头部封面同 ID）。 */
  layoutId?: string
  /** 透传到按钮上的状态属性（aria-pressed、data-tip 等）。 */
  buttonProps?: ButtonHTMLAttributes<HTMLButtonElement> & Record<`data-${string}`, string | undefined>
  /** 文字区额外属性，如出错提示要 role="status"。 */
  subtitleRole?: string
  onClick(): void
}

// 探索页按音源分区，卡片不再重复标注来源平台。
export function HeroCard({ title, subtitle, cover, art, badge, layoutId, buttonProps, subtitleRole, onClick }: HeroCardProps) {
  const pageTransition = usePageTransition()
  const returning = useNavigationStore((state) => state.lastAction === 'pop')
  return (
    <TiltCard className={styles.wrap}>
      <BorderGlow borderRadius={16}>
        <button type="button" {...buttonProps} className={`${styles.card} no-drag`} onClick={onClick}>
          <motion.div className={styles.coverWrap} layoutId={layoutId} layoutCrossfade={false} transition={pageTransition(returning ? coverReturnTransition : springGentle)} style={{ borderRadius: 16 }}>
            <CoverImage className={styles.cover} src={sizedImage(cover ?? '', 320)} loading="lazy"
              fallback={art ?? <div className={styles.coverFallback} />} />
          </motion.div>
          <div className={styles.scrim} />
          {badge && <div className={styles.badge}>{badge}</div>}
          <div className={styles.text}>
            <p className={styles.title}>{title}</p>
            <p className={styles.subtitle} role={subtitleRole}>{subtitle}</p>
          </div>
        </button>
      </BorderGlow>
    </TiltCard>
  )
}
