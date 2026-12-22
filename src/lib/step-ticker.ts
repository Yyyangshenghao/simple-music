/**
 * 低频阶梯动效的共享节拍。CSS 的 steps() 只减少画面更新次数，合成器仍按显示刷新率逐帧推进动画：
 * 165Hz 屏上一个每秒只变一次的标题呼吸就会让整窗每秒空转 165 次。改由定时器在需要换档时写一次样式。
 * 同周期的订阅者共用一个定时器，换档落在同一帧。
 */
const tickers = new Map<number, { listeners: Set<() => void>; timer: ReturnType<typeof setInterval> }>()

export function subscribeStepTicker(intervalMs: number, listener: () => void): () => void {
  let ticker = tickers.get(intervalMs)
  if (!ticker) {
    const listeners = new Set<() => void>()
    ticker = {
      listeners,
      timer: setInterval(() => {
        // 窗口隐藏时画面不可见，保持当前档位。
        if (typeof document !== 'undefined' && document.hidden) return
        for (const run of [...listeners]) run()
      }, intervalMs),
    }
    tickers.set(intervalMs, ticker)
  }
  const { listeners, timer } = ticker
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size || tickers.get(intervalMs)?.timer !== timer) return
    clearInterval(timer)
    tickers.delete(intervalMs)
  }
}

export const BREATHE_STEP_MS = 1000
const BREATHE_STEPS = 8

/** 标题呼吸：8 档升到接近 1，再原路降回，与原 steps(8, end) alternate 逐档一致。 */
export function breatheOpacity(step: number): number {
  const index = step % (BREATHE_STEPS * 2)
  const level = index < BREATHE_STEPS ? index : BREATHE_STEPS * 2 - 1 - index
  return 0.78 + 0.22 * level / BREATHE_STEPS
}
