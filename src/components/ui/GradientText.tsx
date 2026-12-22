import { useEffect, useRef, type ReactNode } from 'react'
import { useSettingsStore } from '../../stores/settings'
import { BREATHE_STEP_MS, breatheOpacity, subscribeStepTicker } from '../../lib/step-ticker'
import styles from './GradientText.module.css'

/** 氛围渐变文字：静态渐变叠加合成层呼吸，随 --ambient-* 切歌变色。 */
export function GradientText({ children }: { children: ReactNode }) {
  const motionOn = useSettingsStore((s) => s.performance.gradientTextMotion)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!motionOn || !element) return
    let step = 0
    const stop = subscribeStepTicker(BREATHE_STEP_MS, () => { element.style.opacity = String(breatheOpacity(++step)) })
    return () => {
      stop()
      element.style.opacity = ''
    }
  }, [motionOn])
  return <span ref={ref} className={`${styles.gradient}${motionOn ? '' : ` ${styles.static}`}`}>{children}</span>
}
