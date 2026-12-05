import { useEffect, useRef } from 'react'
import { NotchSpectrumMotion } from '../../src/lib/notch-spectrum-motion'
import { NOTCH_SPECTRUM_BARS } from '../../src/lib/notch-spectrum-bars'
import { startThrottledFrameLoop } from '../../src/lib/throttled-frame'
import styles from './notch.module.css'

/** 超过这段时间没收到真实频谱，改用模拟律动。 */
const STALE_MS = 400
/** 频谱推送本身约 30fps；条按同样帧率插值，高刷屏不按刷新率重绘透明悬浮窗。 */
const SPECTRUM_FPS = 30
/** 条高变化小于此值时不写样式，静止段落不产生新帧。 */
const MIN_LEVEL_STEP = 0.004

/**
 * 灵动岛频谱：自己订阅频谱推送并逐帧驱动，不经 React 状态，避免每帧重渲染整个刘海。
 * 条从中线向上下对称伸缩，越响越亮；播放中按 30fps 限帧推进，暂停后回落到静止再停。
 */
export function NotchSpectrum({ playing }: { playing: boolean }) {
  const barsRef = useRef<HTMLSpanElement[]>([])
  const latest = useRef<{ bars: number[]; at: number }>({ bars: [], at: 0 })
  const motion = useRef(new NotchSpectrumMotion(NOTCH_SPECTRUM_BARS))

  useEffect(() => window.desktopOverlay?.onNotchSpectrum((bars) => {
    latest.current = { bars, at: bars.length ? performance.now() : 0 }
  }), [])

  useEffect(() => {
    let last = performance.now()
    const written = new Float32Array(NOTCH_SPECTRUM_BARS).fill(-1)
    return startThrottledFrameLoop(SPECTRUM_FPS, (now) => {
      const fresh = latest.current.at && now - latest.current.at < STALE_MS ? latest.current.bars : null
      const levels = motion.current.step(fresh, now - last, playing, now)
      last = now
      for (let i = 0; i < levels.length; i++) {
        const el = barsRef.current[i]
        if (!el || Math.abs(levels[i] - written[i]) < MIN_LEVEL_STEP) continue
        written[i] = levels[i]
        el.style.transform = `scaleY(${levels[i].toFixed(3)})`
        el.style.opacity = (0.5 + levels[i] * 0.5).toFixed(3)
      }
      return playing || !motion.current.isResting()
    })
  }, [playing])

  return (
    <div className={styles.bars} data-playing={playing || undefined} aria-hidden="true">
      {Array.from({ length: NOTCH_SPECTRUM_BARS }, (_, i) => (
        <span key={i} ref={(el) => { if (el) barsRef.current[i] = el }} />
      ))}
    </div>
  )
}
