import { useCallback, useLayoutEffect, useRef, type HTMLAttributes, type Ref } from 'react'
import { useIsPresent, usePresence } from 'motion/react'
import { glassPanelMotion } from '../../lib/motion-presets'
import { settleGlass } from '../../lib/background-hold'
import type { PopoverAnchor } from '../../stores/track-actions'

interface SproutPanelProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>
  /** 触发处的视口矩形；右键菜单传光标点（宽高 0）。取不到时不做长出动画。 */
  anchor(): PopoverAnchor | null
}

/** 流体玻璃风格且「浮层长出」开启时才长出；其余情况沿用各菜单自己的 CSS 入场，关闭即消失。 */
function sproutAllowed(): boolean {
  const root = document.documentElement
  return root.dataset.surfaceStyle === 'liquid' && !root.hasAttribute('data-popover-sprout-motion-off')
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** 面板缩成触发处外框时的关键帧；只动 transform，由合成器完成，不逐帧重绘。 */
function collapsedFrame(from: PopoverAnchor, panel: DOMRect): Keyframe {
  const width = Math.max(from.width, glassPanelMotion.seed)
  const height = Math.max(from.height, glassPanelMotion.seed)
  const x = from.x + (from.width - width) / 2 - panel.left
  const y = from.y + (from.height - height) / 2 - panel.top
  const sx = width / panel.width
  const sy = height / panel.height
  return { transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${sx}, ${sy})` }
}

/**
 * 玻璃菜单外壳：流体玻璃下从触发按钮的外框长成面板，关闭时原路缩回。
 * 放在 AnimatePresence 里才有收回动画；位置由调用方照常用样式决定。
 */
export function SproutPanel({ ref, anchor, children, ...rest }: SproutPanelProps) {
  const element = useRef<HTMLDivElement | null>(null)
  const latestAnchor = useRef(anchor)
  latestAnchor.current = anchor
  const [present, remove] = usePresence()

  useLayoutEffect(() => {
    const panel = element.current
    if (!present || !panel || !sproutAllowed()) return
    const animations: Animation[] = []
    // 等调用方在布局阶段写好最终位置再测量；同一帧内执行，不会先闪出完整面板。
    const frame = requestAnimationFrame(() => {
      const from = latestAnchor.current()
      panel.style.animation = 'none'
      const box = panel.getBoundingClientRect()
      if (!from || !box.width || !box.height) return
      const collapsed = collapsedFrame(from, box)
      settleGlass(panel, glassPanelMotion.open)
      animations.push(
        panel.animate([collapsed, { transformOrigin: '0 0', transform: 'translate(0px, 0px) scale(1, 1)' }], { duration: glassPanelMotion.open, easing: glassPanelMotion.grow }),
        panel.animate([{ opacity: 0, offset: 0 }], { duration: 80 }),
        ...Array.from(panel.children, child => child.animate([{ opacity: 0, offset: 0 }], { duration: 160, delay: 90, fill: 'backwards' })),
      )
    })
    return () => { cancelAnimationFrame(frame); animations.forEach(animation => animation.cancel()) }
  }, [present])

  useLayoutEffect(() => {
    const panel = element.current
    if (present || !remove) return
    // 子组件的布局副作用先于 AnimatePresence 登记退场执行，此时同步移除会被忽略，菜单会一直留着。
    const removeAfterCommit = () => {
      let cancelled = false
      queueMicrotask(() => { if (!cancelled) remove() })
      return () => { cancelled = true }
    }
    const from = latestAnchor.current()
    if (!panel || !from || !sproutAllowed()) return removeAfterCommit()
    // 收回途中不再响应指针与键盘。
    panel.inert = true
    panel.style.animation = 'none'
    const box = panel.getBoundingClientRect()
    if (!box.width || !box.height) return removeAfterCommit()
    settleGlass(panel, glassPanelMotion.close)
    const timing = { duration: glassPanelMotion.close, easing: glassPanelMotion.shrink, fill: 'forwards' } as const
    const shrink = panel.animate([{ transformOrigin: '0 0', transform: 'translate(0px, 0px) scale(1, 1)' }, collapsedFrame(from, box)], timing)
    // 淡出与收缩同时结束：晚于收缩会在半透明时被整块移除。
    const fades = [
      panel.animate([{ opacity: 0, offset: 1 }], { duration: 90, delay: glassPanelMotion.close - 90, fill: 'forwards' }),
      ...Array.from(panel.children, child => child.animate([{ opacity: 0, offset: 1 }], { duration: 80, fill: 'forwards' })),
    ]
    shrink.onfinish = () => remove()
    return () => { panel.inert = false; shrink.onfinish = null; [shrink, ...fades].forEach(animation => animation.cancel()) }
  }, [present, remove])

  const attach = useCallback((node: HTMLDivElement | null) => {
    element.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }, [ref])

  return <div {...rest} data-lg="" ref={attach}>{children}</div>
}

/** 菜单背后的点击拦截层：收回动画期间立即让出点击。 */
export function SproutBackdrop({ className, onClick }: { className: string; onClick(): void }) {
  return useIsPresent() ? <div className={className} onClick={onClick} /> : null
}
