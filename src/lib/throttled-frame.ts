/** 提前这么久请求 rAF，落在目标时刻之后最近的那个 vsync 上。 */
const VSYNC_MARGIN_MS = 4

/**
 * 限帧的逐帧循环：画完一帧先用定时器睡到下一帧前，再请求 rAF 对齐 vsync。
 * 只在 rAF 里跳帧不睡的写法，渲染管线仍会每个 vsync 都跑一次主帧，
 * 120/144Hz 屏上空转开销按刷新率放大。
 *
 * step 返回 false 时停止循环；返回值为取消函数。
 */
export function startThrottledFrameLoop(fps: number, step: (now: number) => boolean | void): () => void {
  const interval = 1000 / fps
  let raf = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const run = (now: number) => {
    raf = 0
    if (stopped) return
    const started = performance.now()
    if (step(now) === false) return
    if (stopped) return
    const wait = interval - (performance.now() - started) - VSYNC_MARGIN_MS
    if (wait <= 0) raf = requestAnimationFrame(run)
    else timer = setTimeout(() => {
      timer = undefined
      if (!stopped) raf = requestAnimationFrame(run)
    }, wait)
  }
  raf = requestAnimationFrame(run)
  return () => {
    stopped = true
    if (raf) cancelAnimationFrame(raf)
    if (timer !== undefined) clearTimeout(timer)
  }
}
