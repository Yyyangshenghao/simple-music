import { useEffect, useRef } from 'react'
import { NotchSpectrumMotion } from '../../src/lib/notch-spectrum-motion'
import { NOTCH_SPECTRUM_BARS } from '../../src/lib/notch-spectrum-bars'
import styles from './notch.module.css'

/** 超过这段时间没收到真实频谱，改用模拟律动。 */
const STALE_MS = 400

/**
 * 灵动岛频谱：自己订阅频谱推送并逐帧驱动，不经 React 状态，避免每帧重渲染整个刘海。
 * 条从中线向上下对称伸缩，越响越亮；播放中才跑 rAF，暂停后回落到静止再停。
 */
export function NotchSpectrum({ playing }: { playing: boolean }) {
  const barsRef = useRef<HTMLSpanElement[]>([])
  const latest = useRef<{ bars: number[]; at: number }>({ bars: [], at: 0 })
  const motion = useRef(new NotchSpectrumMotion(NOTCH_SPECTRUM_BARS))

  useEffect(() => window.desktopOverlay?.onNotchSpectrum((bars) => {
    latest.current = { bars, at: bars.length ? performance.now() : 0 }
  }), [])

  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const frame = (now: number) => {
      const fresh = latest.current.at && now - latest.current.at < STALE_MS ? latest.current.bars : null
      const levels = motion.current.step(fresh, now - last, playing, now)
      last = now
      for (let i = 0; i < levels.length; i++) {
        const el = barsRef.current[i]
        if (!el) continue
        el.style.transform = `scaleY(${levels[i].toFixed(3)})`
        el.style.opacity = (0.5 + levels[i] * 0.5).toFixed(3)
      }
      if (playing || !motion.current.isResting()) raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  return (
    <div className={styles.bars} data-playing={playing || undefined} aria-hidden="true">
      {Array.from({ length: NOTCH_SPECTRUM_BARS }, (_, i) => (
        <span key={i} ref={(el) => { if (el) barsRef.current[i] = el }} />
      ))}
    </div>
  )
}
