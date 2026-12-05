import { useEffect } from 'react'
import type { RefObject } from 'react'
import { usePlayerStore } from '../stores/player'
import { useVisualStore } from '../stores/visual'
import { bassEnergyFrom, smoothEnergy } from '../lib/audio-energy'
import { startThrottledFrameLoop } from '../lib/throttled-frame'

/** 辉光是低频模糊效果，30fps 足够。 */
const GLOW_FPS = 30
/** 能量变化小于此值时不写样式：持续长音时省掉重绘与玻璃面板的背景重取样。 */
const MIN_ENERGY_STEP = 0.015

/**
 * 播放中每帧读取频谱低频能量，平滑后写入目标元素的 --audio-energy（0–1）。
 * 暂停/eco 档时停表并归零，空闲零开销。
 */
export function useAudioEnergy(ref: RefObject<HTMLElement | null>, enabled = true): void {
  const playing = usePlayerStore((s) => s.status === 'playing')
  const eco = useVisualStore((s) => s.performanceMode === 'eco')

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (!playing || eco || !enabled) {
      // 渐熄:按帧衰减到 0(约 0.35s),替代 CSS transition——每帧改值的注册属性
      // 挂 transition 会每帧催生新过渡对象,导致播放期间内存持续增长
      let raf = 0
      let v = parseFloat(el.style.getPropertyValue('--audio-energy')) || 0
      const decay = () => {
        v *= 0.86
        if (v < 0.01) {
          el.style.setProperty('--audio-energy', '0')
          return
        }
        el.style.setProperty('--audio-energy', v.toFixed(3))
        raf = requestAnimationFrame(decay)
      }
      raf = requestAnimationFrame(decay)
      return () => cancelAnimationFrame(raf)
    }
    // 限帧循环：120/144Hz 屏上也只按 30fps 唤醒渲染管线，不逐 vsync 空转。
    // backgroundThrottling 全局关闭,窗口隐藏时循环照跑,故 document.hidden 时跳过工作。
    let energy = 0
    let written = -1
    const stop = startThrottledFrameLoop(GLOW_FPS, () => {
      if (document.hidden) return
      const data = usePlayerStore.getState()._frequencyData()
      energy = smoothEnergy(energy, bassEnergyFrom(data))
      if (Math.abs(energy - written) < MIN_ENERGY_STEP) return
      written = energy
      el.style.setProperty('--audio-energy', energy.toFixed(3))
    })
    return () => {
      stop()
      el.style.setProperty('--audio-energy', '0')
    }
  }, [ref, playing, eco, enabled])
}
