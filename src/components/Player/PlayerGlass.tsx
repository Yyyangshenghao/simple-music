import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useAudioEnergy } from '../../hooks/useAudioEnergy'
import { settleGlass } from '../../lib/background-hold'
import { useNavigationStore } from '../../stores/navigation'
import { useSettingsStore } from '../../stores/settings'
import { useVisualStore } from '../../stores/visual'
import { GlassPanel } from '../ui/GlassPanel'
import styles from './PlayerGlass.module.css'

/** 切页时让出渲染的时长：覆盖新页挂载、淡入与首批图片上屏。 */
const PAGE_SETTLE_MS = 400

interface PlayerGlassProps {
  children?: ReactNode
  /** 沉浸模式:整体淡出并禁用交互，页面视口保持不变 */
  hidden?: boolean
  /** 歌词展开时保留当前主题，玻璃底色融入封面氛围色 */
  lyricsOpen?: boolean
  /** 交给歌词页：下沉淡出并停止交互 */
  handoff?: boolean
}

/** 播放栏外层毛玻璃容器，固定在视口底部；播放时底部氛围辉光随低频能量呼吸。 */
export function PlayerGlass({ children, hidden, lyricsOpen, handoff }: PlayerGlassProps) {
  // --audio-energy 每帧改写:必须直接写在唯一消费它的 glow 元素上。
  // 之前写在 dock 上靠继承传给 glow,整个播放栏子树每帧全量样式重算,
  // Blink 堆垃圾以数十 MB/s 产生且 V8 GC 很少触发,内存随播放无限涨。
  // 辉光放在玻璃面板内部，能量变化不进入面板自身的 backdrop-filter 取样。
  const glowRequested = useSettingsStore((s) => s.performance.audioGlowEffect)
  const eco = useVisualStore((s) => s.performanceMode === 'eco')
  const glowEnabled = glowRequested && !eco && !hidden && !handoff
  const glowRef = useRef<HTMLDivElement>(null)
  useAudioEnergy(glowRef, glowEnabled)

  // 通栏玻璃在身后整页更换时要逐帧重算整条折射，是切页掉帧的主因；转场途中停用，停稳恢复。
  const dockRef = useRef<HTMLDivElement>(null)
  const page = useNavigationStore((s) => s.navigationRevision)
  useLayoutEffect(() => {
    const panel = dockRef.current?.querySelector<HTMLElement>('[data-lg]')
    if (panel) settleGlass(panel, PAGE_SETTLE_MS)
  }, [page])

  return (
    <div ref={dockRef} className={`${styles.dock}${lyricsOpen ? ` ${styles.lyrics}` : ''}${hidden ? ` ${styles.hidden}` : ''}${handoff ? ` ${styles.handoff}` : ''}`}>
      <GlassPanel className={styles.panel} refract>
        {glowEnabled && <div className={styles.glow} aria-hidden="true" ref={glowRef} />}
        {children}
      </GlassPanel>
    </div>
  )
}
