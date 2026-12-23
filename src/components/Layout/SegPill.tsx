import { useLayoutEffect, useRef } from 'react'
import { glassSegmentMotion } from '../../lib/motion-presets'
import { useMotion } from '../../hooks/useMotion'

let settled = 0

/** 顶栏选中胶囊的外观层：流体玻璃下换项时，随外层横移拉长压扁再回弹；首次出现不动。 */
export function SegPill({ className }: { className: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const enabled = useMotion('indicatorMotion')
  useLayoutEffect(() => {
    // 选中块随选中项重新挂载：刚有另一块卸载才是换项，应用启动或选中页隐藏后重现不算。
    const moved = performance.now() - settled < 100
    const { duration, frames } = glassSegmentMotion
    const animation = moved && enabled && document.documentElement.dataset.surfaceStyle === 'liquid'
      ? ref.current?.animate(frames.map(({ x, y }) => ({ transform: `scale(${x}, ${y})` })), { duration })
      : undefined
    return () => { settled = performance.now(); animation?.cancel() }
  }, [])
  return <span ref={ref} className={className} />
}
