import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject, type WheelEvent } from 'react'
import { WheelStepper, releaseStep } from '../../lib/shuange-gesture'
import { shuangeTrackKey } from '../../lib/shuange-deck'
import { ShuangeCover } from './ShuangeCover'
import { ShuangeInfo } from './ShuangeInfo'
import type { ShuangeDeck } from './useShuangeDeck'
import styles from './ShuangeStage.module.css'

/** 按住移动超过这个距离才算拖动，否则是点按。 */
const DRAG_THRESHOLD = 6
/** 前后没有歌时的拖动阻力。 */
const EDGE_RESISTANCE = 0.22
/** 滚动未达切歌门槛时的预拉幅度（以一首的间距为 1）。 */
const WHEEL_PULL = 0.12

interface Drag { x: number; y: number; from: number; pitch: number; moved: boolean; trail: { y: number; at: number }[] }

/** 相邻两首封面中心的间距，须与 ShuangeStage.module.css 的 --pitch 一致。 */
function measurePitch(stage: HTMLElement): number {
  const cover = stage.querySelector<HTMLElement>('[data-film] > *')?.offsetWidth ?? 0
  return Math.max(120, stage.clientHeight / 2 - 46 + cover * 0.4)
}

/** 封面与歌词舞台：整屏随拖动和滚动上下移动，前后两首从边缘露出。 */
export function ShuangeStage({ deck, enabled }: { deck: ShuangeDeck; enabled: RefObject<boolean> }) {
  const { position, slides, view, step, settle, grab, hasPrevious, hasNext } = deck
  const stageRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const suppressClick = useRef(false)
  const wheel = useRef(new WheelStepper())
  const wheelTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(wheelTimer.current), [])

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false
    if (event.button !== 0 || !enabled.current) return
    drag.current = { x: event.clientX, y: event.clientY, from: 0, pitch: 1, moved: false, trail: [] }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current) return
    if (!current.moved) {
      const dy = event.clientY - current.y
      if (Math.abs(dy) < DRAG_THRESHOLD || Math.abs(dy) < Math.abs(event.clientX - current.x)) return
      current.moved = true
      current.y = event.clientY
      current.from = position.get()
      current.pitch = measurePitch(event.currentTarget)
      // 捕获后松手不会落成封面或歌词的点击。
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.dataset.dragging = ''
      grab()
    }
    let offset = current.from + (current.y - event.clientY) / current.pitch - view
    if ((offset < 0 && !hasPrevious) || (offset > 0 && !hasNext)) offset *= EDGE_RESISTANCE
    position.set(view + Math.max(-1.15, Math.min(1.15, offset)))
    current.trail = [...current.trail.filter(point => event.timeStamp - point.at < 90), { y: event.clientY, at: event.timeStamp }]
  }

  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    drag.current = null
    if (!current?.moved) return
    delete event.currentTarget.dataset.dragging
    suppressClick.current = true
    const first = current.trail.find(point => event.timeStamp - point.at < 90)
    const velocity = first && event.timeStamp > first.at
      ? (first.y - event.clientY) / current.pitch / ((event.timeStamp - first.at) / 1000) : 0
    const target = event.type === 'pointercancel' ? 0 : releaseStep(position.get() - view, velocity)
    if (target && enabled.current) step(target, velocity)
    else settle(velocity)
  }

  function onClickCapture(event: MouseEvent) {
    if (!suppressClick.current) return
    suppressClick.current = false
    event.stopPropagation()
    event.preventDefault()
  }

  function onWheel(event: WheelEvent) {
    if (!enabled.current || drag.current?.moved || event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
    const { step: direction, pull } = wheel.current.push(event.deltaY, event.timeStamp)
    clearTimeout(wheelTimer.current)
    if (direction) { step(direction); return }
    if (!pull) return
    grab()
    position.set(view + pull * WHEEL_PULL)
    wheelTimer.current = setTimeout(() => settle(), 160)
  }

  return (
    <div ref={stageRef} className={`${styles.stage} no-drag`} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onClickCapture={onClickCapture} onWheel={onWheel}>
      <div className={styles.film} data-film>
        {slides.map(({ track, ordinal }) => (
          <ShuangeCover key={`${ordinal}:${shuangeTrackKey(track)}`} track={track} ordinal={ordinal} position={position}
            offset={ordinal - view} onStep={step} />
        ))}
      </div>
      <div className={styles.infos}>
        {slides.filter(slide => Math.abs(slide.ordinal - view) <= 1).map(({ track, ordinal }) => (
          <ShuangeInfo key={`${ordinal}:${shuangeTrackKey(track)}`} track={track} ordinal={ordinal} position={position} current={ordinal === view} />
        ))}
      </div>
    </div>
  )
}
