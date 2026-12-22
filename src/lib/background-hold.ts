/**
 * 背景短暂停帧：玻璃浮层伸缩的几百毫秒里，背景每画一帧都会让所有玻璃重新取样模糊，
 * 与动画抢同一份 GPU。动画开始前登记时长，流体背景到点自动续跑，画面停在原处不跳变。
 */
let heldUntil = -Infinity

export function holdBackground(ms: number): void {
  heldUntil = Math.max(heldUntil, performance.now() + ms)
}

/** 还需停帧的毫秒数，未登记时为 0。 */
export function backgroundHoldLeft(now = performance.now()): number {
  return Math.max(0, heldUntil - now)
}

const settling = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

/** 玻璃浮层伸缩期间：背景停帧，边缘折射停用（运动中看不出来，却要逐帧重算），停稳后自动恢复。 */
export function settleGlass(panel: HTMLElement, duration: number): void {
  if (document.documentElement.dataset.surfaceStyle !== 'liquid') return
  holdBackground(duration)
  panel.dataset.lgMoving = ''
  clearTimeout(settling.get(panel))
  settling.set(panel, setTimeout(() => { delete panel.dataset.lgMoving }, duration))
}
