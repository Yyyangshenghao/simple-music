import type { CSSProperties, ReactNode } from 'react'
import styles from './GlassPanel.module.css'

type GlassLevel = 'base' | 'card' | 'modal'

interface GlassPanelProps {
  children?: ReactNode
  className?: string
  style?: CSSProperties
  level?: GlassLevel
  /** 流体玻璃风格下按自身尺寸折射背景（见 lib/liquid-glass）。 */
  refract?: boolean
}

export function GlassPanel({ children, className, style, level = 'base', refract }: GlassPanelProps) {
  const cls = [styles.panel, styles[level], className].filter(Boolean).join(' ')
  return (
    <div className={cls} style={style} data-lg={refract ? '' : undefined} data-lg-scale={refract ? 44 : undefined}>
      {children}
    </div>
  )
}
