import type { SpringValues } from './spring-curve'

/** 圆钮与目标的差距按此时间常数（秒）收敛：点按约 0.13s 滑到位，拖动中不滞后。 */
const CATCH_UP = 0.045
/** 长帧（切后台、卡顿）按此上限推进，避免弹簧发散。 */
const MAX_STEP = 0.032

export interface GlideState {
  /** 目标比例（指针或最终值）。 */
  target: number
  /** 画面位置与目标的差距，逐帧衰减到 0。 */
  gap: number
  /** 透镜横向拉伸量及其变化速度；0 为原形。 */
  stretch: number
  stretchSpeed: number
}

/** 换目标但画面位置不变，差距由后续各帧补上。 */
export function retarget(state: GlideState, target: number): void {
  state.gap += state.target - target
  state.target = target
}

/**
 * 推进一帧，返回画面比例。拖动时目标直接改写、差距只减不增，因此按下后的追赶与跟手互不打断；
 * 拉伸由实际位移速度经弹簧得到，不随指针事件的疏密抖动。
 */
export function stepGlide(state: GlideState, previous: number, seconds: number, width: number, lens: { spring: SpringValues; max: number; speed: number }): number {
  const dt = Math.min(MAX_STEP, Math.max(0.001, seconds))
  state.gap *= Math.exp(-dt / CATCH_UP)
  if (Math.abs(state.gap) * Math.max(1, width) < 0.05) state.gap = 0
  const shown = state.target + state.gap
  const goal = Math.min(1, Math.abs(shown - previous) * width / dt / lens.speed) * lens.max
  const { stiffness, damping, mass } = lens.spring
  const steps = Math.ceil(dt / 0.004)
  for (let i = 0; i < steps; i++) {
    state.stretchSpeed += (stiffness * (goal - state.stretch) - damping * state.stretchSpeed) / mass * (dt / steps)
    state.stretch += state.stretchSpeed * (dt / steps)
  }
  return shown
}

/** 追赶与拉伸都已停稳。 */
export function glideSettled(state: GlideState): boolean {
  return state.gap === 0 && Math.abs(state.stretch) < 0.001 && Math.abs(state.stretchSpeed) < 0.02
}
