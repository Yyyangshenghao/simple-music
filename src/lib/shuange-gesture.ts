/** 一次滚动手势里，两次事件间隔超过这个时间就算新手势。 */
const GAP_MS = 150
/** 累计滚动达到这么多像素才切歌。 */
const STEP_PX = 60
/** 切歌后这段时间内的滚动都算同一次拨动的余势。 */
const COOLDOWN_MS = 320
const HOLD_MS = 480

/**
 * 把滚轮、触控板与平滑滚动工具的事件流变成「一次拨动切一首」。
 * 触控板松手后还有一长串惯性事件，只按时间上锁会连跳几首；这里要等速度衰减后重新变快，
 * 或以不减的速度持续滚动，才认作下一次。
 */
export class WheelStepper {
  private sum = 0
  private last = -Infinity
  private steppedAt: number | null = null
  private peak = 0
  private floor = 0

  /** 返回要切换的方向，以及切歌前的预拉比例（-1 到 1）。 */
  push(delta: number, now: number): { step: -1 | 0 | 1; pull: number } {
    if (now - this.last > GAP_MS) this.reset()
    this.last = now
    const speed = Math.abs(delta)
    if (this.steppedAt !== null) {
      if (speed > this.peak) this.peak = this.floor = speed
      else this.floor = Math.min(this.floor, speed)
      const elapsed = now - this.steppedAt
      const flicked = elapsed > COOLDOWN_MS && speed > this.floor * 2.5 + 12
      const held = elapsed > HOLD_MS && speed >= this.peak * 0.9
      if (!flicked && !held) return { step: 0, pull: 0 }
      this.steppedAt = null
      this.sum = 0
    }
    if (this.sum * delta < 0) this.sum = 0
    this.sum += delta
    if (Math.abs(this.sum) < STEP_PX) return { step: 0, pull: this.sum / STEP_PX }
    const step = this.sum > 0 ? 1 : -1
    this.steppedAt = now
    this.peak = this.floor = speed
    return { step, pull: 0 }
  }

  reset(): void {
    this.sum = 0
    this.steppedAt = null
    this.last = -Infinity
  }
}

/**
 * 松手时决定落到哪一首：按速度外推一小段，越过约四分之一就切。
 *
 * @param offset 相对当前这首的位移（以一首的间距为 1，正数为往后）
 * @param velocity 松手速度（首/秒）
 */
export function releaseStep(offset: number, velocity: number): -1 | 0 | 1 {
  const reach = offset + velocity * 0.14
  // 往回甩时不能因为位移还没归零而继续切。
  if (reach > 0.26 && velocity > -0.4) return 1
  if (reach < -0.26 && velocity < 0.4) return -1
  return 0
}
