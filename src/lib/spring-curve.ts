/** 弹簧参数，与 Motion 的 spring 同义。 */
export interface SpringValues { stiffness: number; damping: number; mass: number }

/** 离终点不足此比例视为停稳。 */
const REST = 0.002
/** 采样间隔（毫秒）：linear() 在采样点之间直线插值，约一帧半一点已看不出折线。 */
const SAMPLE_MS = 10

/** 欠阻尼弹簧从 0 到 1 的位置，t 为秒。 */
export function springAt({ stiffness, damping, mass }: SpringValues, t: number): number {
  const omega = Math.sqrt(stiffness / mass)
  const zeta = Math.min(0.999, damping / (2 * Math.sqrt(stiffness * mass)))
  const damped = omega * Math.sqrt(1 - zeta * zeta)
  return 1 - Math.exp(-zeta * omega * t) * (Math.cos(damped * t) + (zeta * omega / damped) * Math.sin(damped * t))
}

/**
 * 把弹簧采样成 CSS 可用的时长与 linear() 曲线，供合成器播放。
 * 时长取到真正停稳为止：在过冲途中截断会让末尾一帧直接跳到终点。
 */
export function springCurve(spring: SpringValues): { duration: number; ease: string } {
  let duration = 0
  for (let ms = 0; ms < 2000; ms += 5) if (Math.abs(springAt(spring, ms / 1000) - 1) > REST) duration = ms + 5
  const count = Math.max(2, Math.round(duration / SAMPLE_MS))
  const samples = Array.from({ length: count }, (_, i) => Number(springAt(spring, duration * i / count / 1000).toFixed(4)))
  return { duration, ease: `linear(${[...samples, 1].join(', ')})` }
}

/**
 * 横移块随弹簧速度拉长、压扁的缩放关键帧（体积守恒），起止都回到 1；max 为最快时的拉长比例。
 * 关键帧密集等距，播放时用线性插值，不在每段两端停顿。
 */
export function stretchFrames(spring: SpringValues, duration: number, max: number): { x: number; y: number }[] {
  const count = Math.round(duration / SAMPLE_MS)
  const step = duration / count / 1000
  // 速度先平滑再归一，让拉长缓起，不在第一帧就到顶。
  let smooth = 0
  const speeds = Array.from({ length: count + 1 }, (_, i) => {
    const speed = i ? Math.max(0, springAt(spring, i * step) - springAt(spring, (i - 1) * step)) : 0
    return smooth += (speed - smooth) * 0.35
  })
  const peak = Math.max(...speeds)
  return speeds.map((speed, i) => {
    const x = i === count ? 1 : 1 + max * speed / peak
    return { x: Number(x.toFixed(4)), y: Number((1 / x).toFixed(4)) }
  })
}
